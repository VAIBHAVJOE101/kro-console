import { useNavigate } from 'react-router';
import { useAccess, useAlerts, useCluster, useFleet } from '../api/hooks.js';
import { Icon, Logo } from '../components/Icon.jsx';
import { openMenu } from '../components/overlay.jsx';
import { Skeleton, Tile } from '../components/ui.jsx';
import { ENVIRONMENTS, plurals, words } from '../lib/format.js';
import { CATEGORIES } from '../lib/kinds.js';
import { prefs, toggleTheme, view } from '../lib/store.js';
import { toAnswer, useRequests } from '../pages/requests.jsx';
import { openClusterPicker } from './ClusterPicker.jsx';
import { estate, pagesFor, worst } from './navigation.js';

const short = kind => plurals(kind.kind.replace('HorizontalPodAutoscaler', 'PodAutoscaler').replace('WebhookConfiguration', 'Webhook').replace('CustomResourceDefinition', 'Definition'));
const inCategory = (kinds, category) => kinds.filter(k => k.category === category || (category === 'Custom resources' && k.category === 'Definitions'));

export function Sidebar({ at }) {
  const mini = prefs.use(p => p.side) === 'mini' && innerWidth > 820;
  const open = view.use(s => s.sideOpen);
  const known = useFleet().data?.clusters.some(c => c.id === at.cluster);
  const cluster = at.page === 'cluster' && known ? at.cluster : '';
  return (
    <nav id="side" className={open ? 'open' : ''} aria-label="Main">
      {(cluster || mini) && <Rail at={at} cluster={cluster} mini={mini} />}
      {!mini && <div className="sbody">{cluster ? <ClusterMenu at={at} cluster={cluster} /> : <PlatformMenu at={at} />}<Foot wide={!cluster} /></div>}
    </nav>
  );
}

const useFiring = () => (useAlerts().data || []).filter(a => a.alert.state === 'firing').length;
const useWaiting = () => toAnswer(useRequests().data).length;
const activePage = at => (at.page === 'cluster' || at.page === 'onboard' ? '/clusters' : `/${at.page}`);

function Rail({ at, cluster, mini }) {
  const navigate = useNavigate();
  const firing = useFiring();
  const waiting = useWaiting();
  const access = useAccess();
  const dark = prefs.use(p => p.theme) === 'dark';
  const kinds = useCluster(cluster).data?.kinds || [];
  const small = (icon, label, on, run, menu) => <button type="button" key={label} className={`rbtn sm ${on ? 'cur' : ''}`} onClick={run} title={label} aria-label={label} aria-haspopup={menu ? 'menu' : undefined}><Icon name={icon} /></button>;
  return (
    <div className="rail">
      <button type="button" className="brand" onClick={() => navigate('/overview')} aria-label="KRO Console, overview"><Logo /></button>
      {pagesFor(access).map(([to, label, icon]) => <button type="button" key={to} className={`rbtn ${to === activePage(at) ? 'on' : ''}`} onClick={() => navigate(to)} title={label} aria-label={label}><Icon name={icon} />{((to === '/monitoring' && firing > 0) || (to === '/access' && waiting > 0)) && <em />}</button>)}
      {mini && <hr />}
      {mini && !cluster && small('org', 'Find a cluster', false, openClusterPicker)}
      {mini && cluster && (
        <>
          {small('grid', 'Cluster overview', !at.area, () => navigate(`/c/${cluster}`))}
          {small('map', 'Service map', at.area === 'map', () => navigate(`/c/${cluster}/map`))}
          {CATEGORIES.map(([name, icon]) => small(icon, name, at.area === 'r' && inCategory(kinds, name).some(k => k.key === at.key), e => openMenu(e.currentTarget, [name, ...inCategory(kinds, name).map(k => ({ label: words(k.kind), run: () => navigate(`/c/${cluster}/r/${k.key}`) }))]), true))}
        </>
      )}
      <span className="sp" />
      <button type="button" className="rbtn" onClick={toggleTheme} title="Light or dark" aria-label="Switch between light and dark"><Icon name={dark ? 'sun' : 'moon'} /></button>
    </div>
  );
}

function PlatformMenu({ at }) {
  const navigate = useNavigate();
  const firing = useFiring();
  const waiting = useWaiting();
  const access = useAccess();
  return (
    <>
      <button type="button" className="brand" onClick={() => navigate('/overview')}><Logo /><span>KRO Console</span></button>
      <div className="navh">Platform</div>
      {pagesFor(access).map(([to, label, icon]) => {
        const on = to === activePage(at);
        return <button type="button" key={to} className={`nav ${on ? 'on' : ''}`} onClick={() => navigate(to)} aria-current={on ? 'page' : undefined}><Icon name={icon} />{label}{to === '/monitoring' && firing > 0 && <span className="n hot">{firing}</span>}{to === '/access' && waiting > 0 && <span className="n hot" title="Requests to answer">{waiting}</span>}</button>;
      })}
      <div className="navh row nw">Tenants and clusters<span className="sp" /><button type="button" className="plus" onClick={openClusterPicker} title="Find a cluster" aria-label="Find a cluster"><Icon name="search" /></button></div>
      <Tree />
    </>
  );
}

function Branch({ id, cls, icon, name, clusters, children }) {
  const open = !view.use(s => s.closedBranches).includes(id);
  const toggle = () => view.set(s => ({ closedBranches: open ? [...s.closedBranches, id] : s.closedBranches.filter(x => x !== id) }));
  return (
    <>
      <button type="button" className={`nav ${cls}`} onClick={toggle} aria-expanded={open} title={name}><Icon name="chev" className="chev" /><Icon name={icon} /><span className="trunc">{name}</span>{open ? <span className="n">{clusters.length}</span> : <i className={`dot ${worst(clusters)}`} style={{ marginLeft: 'auto' }} />}</button>
      {open && <div className="kids">{children}</div>}
    </>
  );
}
/** Tenant, then subscription, then cluster. Closed branches show the worst state inside them. */
function Tree() {
  const navigate = useNavigate();
  const fleet = useFleet().data;
  const last = view.use(s => s.last);
  if (!fleet) return <div style={{ padding: '.5rem' }}>{[1, 2, 3, 4].map(i => <Skeleton key={i} height="1.5rem" className="line" />)}</div>;
  return (
    <div className="etree">
      {estate(fleet, true).map(({ tenant, subscriptions }) => (
        <Branch key={tenant.id} id={`t-${tenant.id}`} cls="tn" icon="org" name={tenant.name} clusters={subscriptions.flatMap(s => s.clusters)}>
          {subscriptions.map(s => (
            <Branch key={s.id} id={`s-${s.id}`} cls="sn" icon="wallet" name={s.name} clusters={s.clusters}>
              {s.clusters.map(c => <button type="button" className="nav sub" key={c.id} onClick={() => navigate(last[c.id] || `/c/${c.id}`)} title={`${c.id}, ${c.healthText}`}><i className={`dot ${c.health}`} /><span className="trunc">{c.id}</span></button>)}
            </Branch>
          ))}
        </Branch>
      ))}
    </div>
  );
}

function ClusterMenu({ at, cluster }) {
  const navigate = useNavigate();
  const c = useFleet().data.clusters.find(x => x.id === cluster);
  const kinds = useCluster(cluster).data?.kinds;
  const openGroups = view.use(s => s.openGroups[cluster]) || ['Workloads'];
  const current = kinds?.find(k => k.key === at.key);
  const link = (to, on, children, cls = '') => <button type="button" key={to} className={`nav ${cls} ${on ? 'on' : ''}`} onClick={() => navigate(to)} aria-current={on ? 'page' : undefined}>{children}</button>;
  const item = k => link(`/c/${cluster}/r/${k.key}`, at.area === 'r' && at.key === k.key, <><span className="trunc" title={k.kind}>{short(k)}</span><span className="n">{k.count || ''}</span></>, 'sub');
  const groups = l => [...new Set(l.map(k => k.group))].sort();
  return (
    <>
      <button type="button" className="swc" onClick={openClusterPicker} aria-label={`${cluster}. Open another cluster`}><Tile icon="cluster" className="sm" /><span className="sp"><b className="trunc">{cluster}</b><small>{ENVIRONMENTS[c.environment]}, {c.version}</small></span><Icon name="updown" /></button>
      {link(`/c/${cluster}`, !at.area, <><Icon name="chart" />Overview</>)}
      {link(`/c/${cluster}/map`, at.area === 'map', <><Icon name="map" />Service map</>)}
      {link(`/c/${cluster}/api`, at.area === 'api', <><Icon name="list" />API resources<span className="n">{kinds?.length}</span></>)}
      {!kinds && <div style={{ padding: '.75rem .5rem' }}>{[1, 2, 3, 4, 5, 6].map(i => <Skeleton key={i} height="1.5rem" className="line" />)}</div>}
      {kinds && CATEGORIES.map(([name, icon]) => {
        const inside = inCategory(kinds, name);
        if (!inside.length) return null;
        // The group of the page on screen is open unless the person closed it.
        const open = openGroups.includes(name) || (current && inside.includes(current) && !openGroups.includes(`-${name}`));
        const toggle = () => view.set(s => ({ openGroups: { ...s.openGroups, [cluster]: [...openGroups.filter(g => g !== name && g !== `-${name}`), open ? `-${name}` : name] } }));
        return (
          <div key={name} style={{ flex: 'none' }}>
            <button type="button" className="nav cat" onClick={toggle} aria-expanded={!!open}><Icon name={icon} />{name}<Icon name="chev" className="chev" /></button>
            {open && <div className="kids">{name !== 'Custom resources' ? inside.map(item) : <>{inside.filter(k => k.category === 'Definitions').map(item)}{groups(inside.filter(k => k.category !== 'Definitions')).map(g => <div key={g}><div className="navgrp">{g}</div>{inside.filter(k => k.group === g && k.category !== 'Definitions').map(item)}</div>)}</>}</div>}
          </div>
        );
      })}
    </>
  );
}

/** Says where the numbers on screen come from. */
function Foot({ wide }) {
  const fleet = useFleet();
  const dark = prefs.use(p => p.theme) === 'dark';
  const clusters = fleet.data?.clusters || [];
  const real = clusters.filter(c => c.source !== 'sample').length;
  const [cls, text] = fleet.error ? ['off', 'The backend does not answer'] : !clusters.length ? ['', 'No clusters connected'] : !real ? ['sample', 'Live updates, sample data'] : real === clusters.length ? ['', 'Live cluster data'] : ['', `${real} live, ${clusters.length - real} sample clusters`];
  return (
    <div className="sidefoot">
      {wide && <button type="button" className="nav" role="switch" aria-checked={dark} onClick={toggleTheme}><Icon name="moon" />Dark mode<span className="sw" /></button>}
      <p className="live-row"><span className={`live ${cls}`}><i />{text}</span></p>
    </div>
  );
}
