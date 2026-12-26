import { Component, lazy, Suspense, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../api/client.js';
import { useFleet, useRefresh, useSession } from '../api/hooks.js';
import { Icon } from '../components/Icon.jsx';
import { closeMenu, closeModal, menuOpen, modalOpen, offerWith, toast } from '../components/overlay.jsx';
import { Button, Empty, Failed, PageSkeleton } from '../components/ui.jsx';
import { toggleSide, view } from '../lib/store.js';
import { offerRequest } from '../pages/requests.jsx';
import { stepAside, tools } from '../tools/tools.js';
import { ToolDock } from '../tools/ToolDock.jsx';
import { PAGES, parsePath } from './navigation.js';
import { openPalette } from './Palette.jsx';
import { Sidebar } from './Sidebar.jsx';
import { TopBar } from './TopBar.jsx';

const page = (load, name) => lazy(() => load().then(m => ({ default: m[name] })));
const Overview = page(() => import('../pages/Overview.jsx'), 'Overview');
const Subscriptions = page(() => import('../pages/Subscriptions.jsx'), 'Subscriptions');
const Onboard = page(() => import('../pages/Onboard.jsx'), 'Onboard');
const Monitoring = page(() => import('../pages/Monitoring.jsx'), 'Monitoring');
const Access = page(() => import('../pages/Access.jsx'), 'Access');
const Audit = page(() => import('../pages/Audit.jsx'), 'Audit');
const AuditDetails = page(() => import('../pages/Audit.jsx'), 'AuditDetails');
const Optimize = page(() => import('../pages/Optimize.jsx'), 'Optimize');
const Settings = page(() => import('../pages/Settings.jsx'), 'Settings');
const Cluster = page(() => import('../pages/Cluster.jsx'), 'Cluster');
const ServiceMap = page(() => import('../pages/ServiceMap.jsx'), 'ServiceMap');
const ApiResources = page(() => import('../pages/ApiResources.jsx'), 'ApiResources');
const Explorer = page(() => import('../pages/Explorer.jsx'), 'Explorer');
const ObjectDetails = page(() => import('../pages/ObjectDetails.jsx'), 'ObjectDetails');

/** One broken object must not take the whole console down. */
class Boundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    return this.state.error ? <Empty title="This page could not be drawn" action={<Button icon="restart" onClick={() => this.setState({ error: null })}>Try again</Button>}>{this.state.error.message}</Empty> : this.props.children;
  }
}

function ClusterArea({ at }) {
  const fleet = useFleet();
  const navigate = useNavigate();
  if (fleet.error && !fleet.data) return <Failed error={fleet.error} retry={fleet.refetch} />;
  if (!fleet.data) return <PageSkeleton />;
  if (!fleet.data.clusters.some(c => c.id === at.cluster)) {
    return <div className="page"><Empty title="You cannot open this cluster" action={<Button onClick={() => navigate('/overview')}>Go to overview</Button>}>It may have been disconnected, or no grant of yours covers {at.cluster}.</Empty></div>;
  }
  if (at.area === 'r') return <Explorer cluster={at.cluster} kindKey={at.key} selected={at.name && `${at.ns}/${at.name}`} />;
  if (at.area === 'map') return <ServiceMap cluster={at.cluster} />;
  if (at.area === 'api') return <ApiResources cluster={at.cluster} />;
  return <Cluster id={at.cluster} />;
}
const PLATFORM = { overview: Overview, clusters: Subscriptions, onboard: Onboard, monitoring: Monitoring, optimize: Optimize, access: Access, audit: Audit, settings: Settings };

function ViewingAs() {
  const session = useSession().data;
  const refresh = useRefresh();
  if (!session?.viewingAs) return null;
  const stop = () => api.delete('/session/view-as').then(refresh, e => toast('bad', e.message));
  return (
    <div className="row" style={{ background: 'var(--warn)', color: '#201500', padding: '.375rem 1rem' }}>
      <Icon name="eye" /><span>Viewing as <b>{session.person.name}</b>. Their permissions apply and your actions are recorded under both names.</span><span className="sp" /><Button className="sm" onClick={stop}>Stop viewing</Button>
    </div>
  );
}

export function Shell() {
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  const at = parsePath(pathname);
  const inCluster = at.page === 'cluster';
  const area = inCluster ? ['cluster', at.cluster, at.area, at.key].join('/') : `${at.page}/${at.page === 'audit' ? '' : at.tab || ''}`;
  const Page = PLATFORM[at.page] || Overview;
  const details = inCluster && at.area === 'r' && at.name ? pathname : at.page === 'audit' && at.tab ? pathname : '';
  const closeDetails = () => navigate(state?.back || (inCluster ? `/c/${at.cluster}/r/${at.key}` : '/audit'));

  const mayRequest = useSession().data?.mayRequest;
  useEffect(() => {
    offerWith(mayRequest ? offerRequest : () => undefined);
  }, [mayRequest]);

  useEffect(() => {
    closeMenu();
    stepAside();
    const p = parsePath(pathname);
    view.set(s => ({
      sideOpen: false,
      ...(p.page === 'cluster' ? { tabs: s.tabs.includes(p.cluster) ? s.tabs : [...s.tabs, p.cluster], last: { ...s.last, [p.cluster]: pathname } } : { fleet: pathname }),
    }));
    document.title = `${p.page === 'cluster' ? p.cluster : PAGES.find(x => x[0] === `/${p.page}`)?.[1] || 'Onboard'} · KRO Console`;
  }, [pathname]);

  useEffect(() => {
    const keys = e => {
      const command = e.ctrlKey || e.metaKey;
      if (command && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openPalette();
      } else if (command && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSide();
      } else if (e.key === 'Escape') {
        const { tabs, docked, minimized } = tools.get();
        if (menuOpen()) closeMenu(true);
        else if (modalOpen()) closeModal();
        else if (tabs.length && !docked && !minimized) {
          if (!document.activeElement?.closest('.xterm')) tools.set({ minimized: true }); // Escape belongs to the program in the shell
        } else if (view.get().sideOpen) view.set({ sideOpen: false });
        else if (details && !document.activeElement?.closest('#dock')) closeDetails();
      }
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  });
  return (
    <div id="app">
      <TopBar at={at} />
      <Sidebar at={at} />
      <div id="work">
        <div id="pane">
          <div id="as"><ViewingAs /></div>
          <main id="main" key={area} className="enter" tabIndex="-1">
            <Boundary><Suspense fallback={<PageSkeleton />}>{inCluster ? <ClusterArea at={at} /> : <Page tab={at.tab} />}</Suspense></Boundary>
          </main>
          <aside id="drawer" aria-label="Details">
            {details && <Boundary key={details}><Suspense fallback={<PageSkeleton />}>{inCluster ? <ObjectDetails cluster={at.cluster} kindKey={at.key} ns={at.ns} name={at.name} close={closeDetails} /> : <AuditDetails id={at.tab} close={closeDetails} />}</Suspense></Boundary>}
          </aside>
          <div className="dscrim" onClick={closeDetails} />
        </div>
        <ToolDock />
      </div>
    </div>
  );
}
