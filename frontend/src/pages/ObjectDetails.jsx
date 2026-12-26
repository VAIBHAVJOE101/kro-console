import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api, resourcePath } from '../api/client.js';
import { rows, useAudit, useCluster, useList, useObject, useObjectMetrics, useUsage } from '../api/hooks.js';
import { Bars, LineChart, loadColor, Pips, ToneStack, Trend, Use } from '../components/charts.jsx';
import { toast } from '../components/overlay.jsx';
import { Avatar, Button, Chips, Code, copyText, download, Empty, Facts, Failed, Note, PageSkeleton, RangePicker, rowClick, Status, Table, Tabs, Tile } from '../components/ui.jsx';
import { useActions } from '../lib/actions.jsx';
import { age, DAY, mebibytes, plural, stamp, sum } from '../lib/format.js';
import { containersOf, describeKind, eventTime, kindIcon, kindTint, memoryLimit, objectPath, podsFor, readyOf, restartsOf, tally, uidOf } from '../lib/kinds.js';
import { revisionOf, revisions } from '../lib/kubectl.js';
import { createStore, view } from '../lib/store.js';
import { manifest, toYaml } from '../lib/yaml.js';
import { Traffic } from './Traffic.jsx';

const open = createStore({ tab: 'overview' }); // stays the same from one object to the next

export function ObjectDetails({ cluster, kindKey, ns, name, close }) {
  const detail = useCluster(cluster).data;
  const kind = detail?.kind(kindKey);
  const object = useObject(cluster, kindKey, ns, name);
  if (object.error && (!object.data || object.error.status === 404)) {
    const gone = object.error.status === 404;
    return <><div className="dh" style={{ paddingBottom: '1rem' }}><div className="row nw"><h2 className="sp">{name}</h2><CloseButton close={close} /></div></div><div className="db">{gone ? <Empty title="This object no longer exists" action={<Button onClick={close}>Back to the list</Button>}>It was deleted, or its owner replaced it.</Empty> : <Failed error={object.error} retry={object.refetch} />}</div></>;
  }
  if (!object.data || !kind) return <PageSkeleton />;
  return <Details cluster={cluster} kind={kind} o={object.data} detail={detail} close={close} />;
}
const CloseButton = ({ close }) => <Button className="ghost ic sm" icon="x" onClick={close} aria-label="Close details" />;

function Details({ cluster, kind, o, detail, close }) {
  const m = o.metadata;
  const tab = open.use(s => s.tab);
  const actions = useActions(cluster);
  const serves = key => detail.kinds.some(k => k.key === key);
  const hasPods = kind.workload || kind.node || ['Service', 'ReplicaSet', 'Job'].includes(kind.kind);
  const allPods = rows(useList(cluster, 'pods', hasPods && serves('pods')));
  const pods = hasPods ? podsFor(kind, o, allPods) : [];
  const events = rows(useList(cluster, 'events', serves('events')))
    .filter(e => e.involvedObject.name === m.name && e.involvedObject.kind === kind.kind || pods.some(p => p.metadata.name === e.involvedObject.name && p.metadata.namespace === e.involvedObject.namespace))
    .toSorted((a, b) => new Date(eventTime(b)) - new Date(eventTime(a))).slice(0, 40);
  const history = kind.kind === 'Deployment' && serves('replicasets');
  const measured = kind.kind === 'Pod' || kind.workload || kind.node;
  const tabs = [['overview', 'Overview'], hasPods && pods.length > 0 && ['pods', `Pods ${pods.length}`], measured && ['metrics', 'Metrics'], kind.workload && pods.length > 0 && ['traffic', 'Traffic'], history && ['history', 'Rollouts'], ['yaml', 'YAML'], ['events', `Events${events.length ? ` ${events.length}` : ''}`], ['activity', 'Activity']].filter(Boolean);
  const shown = tabs.some(t => t[0] === tab) ? tab : 'overview';
  const props = { cluster, kind, o, pods, events, actions, detail };
  const View = { overview: Overview, pods: Pods, metrics: Metrics, traffic: Traffic, history: History, yaml: Yaml, events: Events, activity: Activity }[shown];
  const button = (icon, label, run, verb, cls = '') => <Button key={label} icon={icon} className={`sm ${cls}`} onClick={run} deny={actions.deny(verb, kind, o)}>{label}</Button>;
  return (
    <>
      <div className="dh">
        <div className="row nw" style={{ gap: '.875rem' }}>
          <Tile icon={kindIcon(kind)} tint={kindTint(kind)} className="sq" />
          <div className="sp"><div className="dim3">{kind.kind}{m.namespace && ` in ${m.namespace}`}</div><div className="row"><h2>{m.name}</h2>{kind.status && <Status tone={kind.status(o)[0]} plate>{kind.status(o)[1]}</Status>}</div></div>
          <CloseButton close={close} />
        </div>
        <div className="row" style={{ marginTop: '.9375rem', gap: '.4375rem' }}>
          {kind.logs && button('logs', 'Logs', () => actions.logs(kind, o), 'logs')}
          {kind.exec && button('term', 'Shell', () => actions.shell(o), 'exec')}
          {kind.scale && button('scale', 'Scale', () => actions.scale(kind, o), 'scale')}
          {kind.restart && button('restart', 'Restart', () => actions.restart(kind, o), 'restart')}
          {kind.node && button('idle', o.spec.unschedulable ? 'Uncordon' : 'Cordon', () => actions.now(kind, o, o.spec.unschedulable ? 'uncordon' : 'cordon'), 'edit')}
          {kind.node && button('out', 'Drain', () => actions.drain(o), 'edit')}
          {kind.cron && button('play', 'Run now', () => actions.now(kind, o, 'trigger'), 'create')}
          {kind.cron && button('pause', o.spec.suspend ? 'Resume' : 'Suspend', () => actions.now(kind, o, o.spec.suspend ? 'resume' : 'suspend'), 'edit')}
          {kind.editable && button('edit', 'Edit', () => actions.edit(kind, o), 'edit')}
          {kind.editable && button('trash', 'Delete', () => actions.remove(kind, o, close), 'delete', 'bad')}
        </div>
        <Tabs value={shown} onChange={t => open.set({ tab: t })} tabs={tabs} />
      </div>
      <div className="db" key={shown}><View {...props} /></div>
    </>
  );
}

const Section = ({ title, children }) => <div className="sect"><h3>{title}</h3>{children}</div>;
const Box = ({ label, value, children }) => <div className="xc"><div className="dim">{label}</div><b className="num big">{value}</b>{children}</div>;

/** The most likely reason an object is unhealthy, in words. */
function diagnosis(kind, o, pods, events) {
  const failing = kind.kind === 'Pod' ? [o] : kind.workload && kind.status(o)[0] === 'bad' ? pods : [];
  for (const p of failing) {
    for (const s of p.status?.containerStatuses || []) {
      const spec = p.spec.containers.find(c => c.name === s.name);
      if (s.lastState?.terminated?.reason === 'OOMKilled') return ['The container runs out of memory', `${s.name} was killed ${s.restartCount} times at its ${spec?.resources?.limits?.memory || 'memory'} limit. Raise resources.limits.memory, or roll back the release.`];
      if (['ImagePullBackOff', 'ErrImagePull'].includes(s.state?.waiting?.reason)) return ['The image cannot be pulled', `${spec?.image} was not found, or the cluster may not read it.`];
      if (s.state?.waiting?.reason === 'CrashLoopBackOff') return ['The container keeps crashing', `${s.name} restarted ${s.restartCount} times. The previous container’s log usually says why.`];
    }
  }
  if (!failing.length) return null;
  if (kind.workload) return ['No replica is ready', events.find(e => e.type === 'Warning')?.message || 'Pods are still starting.'];
  const blocked = o.status?.conditions?.find(c => c.type === 'PodScheduled' && c.status === 'False');
  return blocked ? ['No node can run this pod', blocked.message] : null;
}

function Overview({ cluster, kind, o, pods, events, actions, detail }) {
  const navigate = useNavigate();
  const m = o.metadata;
  const problem = diagnosis(kind, o, pods, events);
  const containers = containersOf(o);
  const owner = m.ownerReferences?.[0];
  const ownerKind = owner && detail.kinds.find(k => k.kind === owner.kind);
  const data = Object.entries(o.data || {});
  return (
    <>
      <div className="dgrid">
        {problem && <div className="full"><Note tone="bad"><b>{problem[0]}</b><br />{problem[1]}{kind.logs && <div style={{ marginTop: '.5rem' }}><Button className="sm" onClick={() => actions.logs(kind, o)} deny={actions.deny('logs', kind, o)}>View logs</Button></div>}</Note></div>}
        {(kind.kind === 'Pod' || kind.node || (kind.workload && pods.length > 0)) && <Usage cluster={cluster} kind={kind} o={o} pods={pods} />}
      </div>
      <div className="dcol">
        <Section title="Details">
          <Facts items={[
            kind.status && ['Status', <Status key="s" tone={kind.status(o)[0]}>{kind.status(o)[1]}</Status>], m.namespace && ['Namespace', m.namespace],
            ...kind.columns.filter(c => !['CPU', 'Memory'].includes(c.label)).map(c => [c.label, c.value(o) === '' ? <span className="dim3">None</span> : c.value(o)]),
            ['Created', `${stamp(m.creationTimestamp)}, ${age(m.creationTimestamp)} ago`],
            owner && ['Controlled by', ownerKind ? <a key="o" href={`#${objectPath(cluster, ownerKind.key, { metadata: { name: owner.name, namespace: ownerKind.namespaced ? m.namespace : '' } })}`}>{owner.kind}/{owner.name}</a> : `${owner.kind}/${owner.name}`],
            kind.kind === 'Pod' && o.status?.podIP && ['Pod IP', <span key="ip" className="mono">{o.status.podIP}</span>],
          ]} />
        </Section>
        {m.labels && <Section title="Labels"><Chips map={m.labels} /></Section>}
        {containers.length > 0 && (
          <Section title="Containers">
            {containers.map(c => (
              <div className="card" style={{ padding: '.75rem .875rem', marginBottom: '.5rem' }} key={c.name}>
                <b>{c.name}</b>
                <div style={{ marginTop: '.4375rem' }}><Facts items={[['Image', <span key="i" className="mono">{c.image}</span>], c.ports && ['Ports', c.ports.map(p => p.containerPort).join(', ')], ['Requests', amounts(c.resources?.requests)], ['Limits', amounts(c.resources?.limits)]]} /></div>
              </div>
            ))}
          </Section>
        )}
        {kind.kind === 'Secret' && <Section title="Values"><p className="dim3" style={{ margin: '-.375rem 0 .5rem' }}>Revealing a value is recorded.</p>{data.map(([k]) => <SecretValue key={k} cluster={cluster} o={o} field={k} deny={actions.deny('view', kind, o)} />)}</Section>}
        {kind.kind === 'ConfigMap' && data.length > 0 && <Section title="Data">{data.map(([k, v]) => <div key={k} style={{ marginBottom: '.625rem' }}><div className="mono dim">{k}</div><pre className="diff" style={{ margin: '.25rem 0 0', padding: '.5rem .75rem', whiteSpace: 'pre-wrap' }}>{v}</pre></div>)}</Section>}
        {kind.kind === 'CustomResourceDefinition' && <div className="sect"><Button icon="puzzle" onClick={() => navigate(`/c/${cluster}/r/${m.name}`)}>Browse {o.spec.names.plural}</Button></div>}
        {kind.category === 'Custom resources' && o.spec && <Section title="Spec"><pre className="diff" style={{ margin: 0, padding: '.5rem .75rem' }}><Code text={toYaml(o.spec).trimEnd()} /></pre></Section>}
        {o.status?.conditions?.length > 0 && (
          <Section title="Conditions">
            {o.status.conditions.map(c => {
              const good = /Pressure|Unavailable|ReplicaFailure/.test(c.type) ? c.status === 'False' : c.status === 'True';
              return <div className="row" style={{ padding: '.25rem 0' }} key={c.type}><Status tone={good ? 'ok' : 'bad'}>{c.type}</Status><span className="dim3">{c.status}{c.reason && `, ${c.reason}`}</span></div>;
            })}
          </Section>
        )}
      </div>
    </>
  );
}
const amounts = map => (map && Object.keys(map).length ? Object.entries(map).map(x => x.join(' ')).join(', ') : 'None');

function Usage({ cluster, kind, o, pods }) {
  const isPod = kind.kind === 'Pod';
  const list = isPod ? [o] : pods;
  const usage = useUsage(cluster).data;
  const trend = useObjectMetrics(cluster, kind.node ? 'nodes' : 'pods', o.metadata.namespace, kind.node ? [o.metadata.name] : list.map(p => p.metadata.name).slice(0, 40), 3600, 32).data;
  const used = kind.node ? usage?.nodes[o.metadata.name] : usage && list.map(p => usage.pods[`${p.metadata.namespace}/${p.metadata.name}`]).filter(Boolean).reduce((a, u) => ({ cpu: a.cpu + u.cpu, mem: a.mem + u.mem }), { cpu: 0, mem: 0 });
  const limit = kind.node ? 0 : sum(list.map(memoryLimit));
  const percent = limit && used ? (used.mem / limit) * 100 : 0;
  const text = (v, format) => (used ? format(v) : 'No metrics');
  return (
    <div className="xs full">
      <Box label="CPU" value={text(used?.cpu, v => `${Math.round(v)}${kind.node ? '%' : 'm'}`)}><Trend data={trend?.cpu} /></Box>
      <Box label="Memory" value={text(used?.mem, v => (kind.node ? `${Math.round(v)}%` : mebibytes(v)))}><Trend data={trend?.mem} color="var(--vio)" /></Box>
      {kind.node ? <Box label="Pods" value={pods.length}><ToneStack counts={podTones(pods)} /></Box> : <Box label="Of memory limit" value={limit ? `${Math.round(percent)}%` : 'No limit'}>{limit > 0 && <Bars rows={[{ key: 'm', value: `of ${mebibytes(limit)}`, percent, color: loadColor(percent) }]} />}</Box>}
      {kind.workload && <Box label="Replicas ready" value={readyOf(o).join(' of ')}><Pips ready={readyOf(o)[0]} total={readyOf(o)[1]} /></Box>}
      {isPod && <Box label="Restarts" value={restartsOf(o)}><span className="dim3">Started {age(o.status?.startTime || o.metadata.creationTimestamp)} ago</span></Box>}
    </div>
  );
}
const POD = describeKind({ kind: 'Pod', verbs: [] });
const podTones = pods => tally(POD, pods);

function SecretValue({ cluster, o, field, deny }) {
  const [value, setValue] = useState(null);
  const toggle = async () => {
    if (value !== null) return setValue(null);
    try {
      setValue((await api.post(`${resourcePath(cluster, 'secrets', o.metadata.namespace, o.metadata.name)}/reveal`, { field })).value);
    } catch (e) {
      toast('bad', e.message);
    }
  };
  return (
    <div className="row nw" style={{ padding: '.375rem 0', borderBottom: '1px solid var(--line)' }}>
      <span className="mono" style={{ flex: '0 0 8.125rem', overflowWrap: 'anywhere' }}>{field}</span><span className="mono sp" style={{ overflowWrap: 'anywhere' }}>{value ?? '••••••••••'}</span>
      <Button icon="eye" className="sm" onClick={toggle} deny={deny}>{value === null ? 'Reveal' : 'Hide'}</Button>
    </div>
  );
}

function Pods({ cluster, pods }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const usage = useUsage(cluster).data;
  const go = p => navigate(objectPath(cluster, 'pods', p), { state: { back: pathname } });
  return (
    <Table columns={[{ head: 'Pod' }, { head: 'Status', width: 11 }, { head: 'Restarts', width: 6, right: true, priority: 2 }, { head: 'Memory', width: 10.5, priority: 2 }, { head: 'Age', width: 5, right: true, priority: 2 }]}
      rows={pods.map(p => {
        const mem = usage?.pods[`${p.metadata.namespace}/${p.metadata.name}`]?.mem;
        const limit = memoryLimit(p);
        return { key: p.metadata.uid, ...rowClick(() => go(p)), cells: [
          <button type="button" className="name" onClick={() => go(p)}>{p.metadata.name}</button>, <Status tone={POD.status(p)[0]}>{POD.status(p)[1]}</Status>, restartsOf(p),
          mem == null ? <span className="dim3">No metrics</span> : limit ? <Use text={mebibytes(mem)} percent={(mem / limit) * 100} title={`${mebibytes(mem)} of ${mebibytes(limit)} limit`} /> : mebibytes(mem), age(p.metadata.creationTimestamp),
        ] };
      })} />
  );
}

function Metrics({ cluster, kind, o, pods }) {
  const range = view.use(s => s.range);
  const list = kind.kind === 'Pod' ? [o] : pods;
  const names = kind.node ? [o.metadata.name] : list.map(p => p.metadata.name).slice(0, 40);
  const metrics = useObjectMetrics(cluster, kind.node ? 'nodes' : 'pods', o.metadata.namespace, names, range);
  const limit = kind.node ? 0 : sum(list.map(memoryLimit));
  const chart = { height: 190, loading: metrics.isLoading, max: kind.node ? 100 : undefined };
  return (
    <div className="stack">
      <RangePicker value={range} onChange={v => view.set({ range: v })} />
      <div><h3>CPU{!kind.node && ', millicores'}</h3><LineChart {...chart} title="CPU" floor={10} format={v => `${Math.round(v)}${kind.node ? '%' : 'm'}`} series={[{ name: 'CPU', color: 'var(--s1)', data: metrics.data?.cpu }]} /></div>
      <div><h3>Memory</h3><LineChart {...chart} title="Memory" floor={10} format={v => (kind.node ? `${Math.round(v)}%` : mebibytes(v))} threshold={limit ? { value: limit, label: `Limit ${mebibytes(limit)}` } : undefined} series={[{ name: 'Memory', color: 'var(--s1)', data: metrics.data?.mem }]} /></div>
    </div>
  );
}

/** Revisions come from the replica sets a deployment leaves behind, as in "kubectl rollout history". */
function History({ cluster, kind, o, actions }) {
  const list = revisions(o, rows(useList(cluster, 'replicasets')));
  if (!list.length) return <Empty title="No revisions">Each change to the pod template adds one.</Empty>;
  const current = revisionOf(o) || revisionOf(list[0]);
  return (
    <div className="revs">
      {list.map(r => {
        const n = revisionOf(r);
        const now = n === current;
        const [ready, wanted] = readyOf(r);
        return (
          <div key={r.metadata.uid} className={now ? 'now' : ''}>
            <Tile icon={now ? 'ok' : 'clock'} tint={now ? 'grn' : 'gry'} className="sm" />
            <div className="sp"><b>Revision {n}</b> {now && <span className="pill info">Current</span>}<div className="mono dim trunc" title={containersOf(r).map(c => c.image).join(', ')}>{containersOf(r).map(c => c.image.split('/').pop()).join(', ')}</div><div className="dim3">Created {age(r.metadata.creationTimestamp)} ago{wanted > 0 && `, ${ready} of ${wanted} ready`}</div></div>
            {!now && <Button icon="restart" className="sm" onClick={() => actions.rollback(kind, o, r.metadata.name, n)} deny={actions.deny('edit', kind, o)}>Roll back</Button>}
          </div>
        );
      })}
    </div>
  );
}

function Yaml({ kind, o, actions }) {
  const text = toYaml(manifest(o)).trimEnd();
  return (
    <>
      <div className="row" style={{ marginBottom: '.625rem' }}>
        {kind.editable && <Button icon="edit" className="sm" onClick={() => actions.edit(kind, o)} deny={actions.deny('edit', kind, o)}>Edit</Button>}
        <Button icon="copy" className="sm" onClick={() => copyText(text)}>Copy</Button><Button icon="dl" className="sm" onClick={() => download(`${o.metadata.name}.yaml`, text, 'text/yaml')}>Download</Button>
      </div>
      <pre className="diff" style={{ margin: 0, padding: '.625rem .75rem' }}><Code text={text} /></pre>
    </>
  );
}

const LINE = { padding: '.5625rem 0', borderBottom: '1px solid var(--line)' };
const Events = ({ events }) =>
  !events.length ? <Empty title="No events">Kubernetes keeps events for about an hour.</Empty> : events.map(e => (
    <div style={LINE} key={uidOf(e)}><div className="row nw">{e.type === 'Warning' ? <Status tone="warn">{e.reason}</Status> : <b>{e.reason}</b>}<span className="dim3">{e.count > 1 && `×${e.count}`}</span><span className="sp" /><span className="dim3">{age(eventTime(e))} ago</span></div><div className="dim">{e.message}</div></div>
  ));

function Activity({ cluster, o }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const entries = useAudit({ range: 30 * DAY, cluster, object: o.metadata.name, namespace: o.metadata.namespace }, 40);
  if (entries.error) return <Failed error={entries.error} />;
  if (entries.data && !entries.data.length) return <Empty title="No recorded activity">Every view and change to this object is listed here.</Empty>;
  return (
    <>
      <p className="dim3" style={{ marginBottom: '.5rem' }}>{plural(rows(entries).length, 'latest entry', 'latest entries')} from the last 30 days</p>
      {rows(entries).map(({ id, event: e }) => (
        <div className="row nw" style={{ ...LINE, alignItems: 'flex-start' }} key={id}>
          <Avatar person={{ id: e.userId, name: e.who }} /><div className="sp"><button type="button" className="link" onClick={() => navigate(`/audit/${id}`, { state: { back: pathname } })}>{e.action}</button> {e.result === 'Denied' && <span className="pill bad">Denied</span>}<div className="dim3">{e.who}{e.note && `. ${e.note}`}</div></div><span className="dim3 nowrap">{age(e.at)}</span>
        </div>
      ))}
    </>
  );
}
