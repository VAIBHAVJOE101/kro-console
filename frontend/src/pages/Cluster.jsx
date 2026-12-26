import { useNavigate } from 'react-router';
import { rows, useAlerts, useCluster, useFleet, useList, useMetrics, useSession, useUsage } from '../api/hooks.js';
import { Donut, Gauge, heat, HeatKey, LineChart, ToneStack, Trend } from '../components/charts.jsx';
import { Icon } from '../components/Icon.jsx';
import { Button, Card, Empty, Facts, Kpi, PageSkeleton, RangePicker, Status, Tile } from '../components/ui.jsx';
import { scopeText } from '../lib/access.js';
import { useActions } from '../lib/actions.jsx';
import { age, count, ENVIRONMENTS, METRICS, plural, plurals } from '../lib/format.js';
import { condition, eventTime, objectPath, poolOf, tally, TONES, uidOf } from '../lib/kinds.js';
import { prefs, view } from '../lib/store.js';
import { NoGateway } from './Traffic.jsx';
import { openAlert } from './alerts.jsx';
import { day } from './connection.jsx';
import { NamespaceBars, namespaceUse, RequestsToday, total } from './clusters.jsx';
import { PodMap } from './PodMap.jsx';

const WORKLOADS = ['deployments', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs'];
const POD_NAMES = { ok: 'Running', info: 'Starting', warn: 'Pending', bad: 'Failing', idle: 'Completed' };
export const remaining = expires => {
  const minutes = Math.max(1, Math.round((new Date(expires) - Date.now()) / 60_000));
  return minutes >= 60 ? `${Math.round(minutes / 60)}h` : `${minutes}m`;
};

export function Cluster({ id }) {
  const navigate = useNavigate();
  const fleet = useFleet().data;
  const c = fleet.clusters.find(x => x.id === id);
  const subscription = fleet.subscriptions.find(s => s.id === c.subscription);
  const detail = useCluster(id);
  const kinds = detail.data?.kinds || [];
  const serves = key => kinds.some(k => k.key === key);
  const podList = useList(id, 'pods', serves('pods'));
  const pods = rows(podList);
  const nodes = rows(useList(id, 'nodes', serves('nodes')));
  const events = rows(useList(id, 'events', serves('events'))).toSorted((a, b) => new Date(eventTime(b)) - new Date(eventTime(a))).slice(0, 7);
  const usage = useUsage(id).data;
  const range = view.use(s => s.range);
  const metrics = useMetrics(['cpu', 'mem', 'err'], [id], range);
  const session = useSession().data;
  const { kubectl, create, denyCreate } = useActions(id);
  const alerts = (useAlerts().data || []).map(a => a.alert).filter(a => a.cluster === id && a.state === 'firing' && a.severity !== 'info');
  if (c.problem || detail.error) {
    return <div className="page"><Empty title={`${id} does not answer`} action={<Button icon="restart" onClick={() => detail.refetch()}>Try again</Button>}>{c.problem || detail.error.message}</Empty></div>;
  }
  if (!detail.data) return <PageSkeleton />;
  const podKind = detail.data.kind('pods');
  const podTones = podKind ? tally(podKind, pods) : {};
  const denied = kinds.filter(k => k.editable).every(k => denyCreate(k, detail.data.namespaces)) && 'Your roles do not allow creating resources on this cluster';
  const errors = c.now.err;
  const series = m => metrics.data?.[m]?.[id];
  const chart = { loading: metrics.isPending };
  const noGateway = errors == null && metrics.data && !series('err')?.length;
  return (
    <div className="page">
      <div className="head">
        <Tile icon="cluster" className="xl" />
        <div><div className="row"><h1>{id}</h1><span className={`pill ${c.environment === 'prod' ? 'info' : ''}`}>{ENVIRONMENTS[c.environment]}</span><Status tone={c.health} plate>{c.healthText}</Status></div><p>{subscription?.name}{c.region && `, ${c.region}`}, Kubernetes {c.version}</p></div>
        <span className="sp" />
        <Button icon="map" onClick={() => navigate(`/c/${id}/map`)}>Service map</Button><Button icon="term" onClick={kubectl}>Terminal</Button><Button icon="plus" className="pri" onClick={() => create()} deny={denied}>Create resource</Button>
      </div>
      <div className="stack">
        <div className={`hero ${alerts.some(a => a.severity === 'critical') ? 'bad' : alerts.length ? 'warn' : ''}`}>
          {alerts.map(a => <div className={`hb ${a.severity === 'critical' ? '' : 'w'}`} key={a.id}><Icon name={a.severity === 'critical' ? 'bad' : 'warn'} /><div className="sp"><b>{a.title}</b> <span className="dim">{a.summary}</span></div><button type="button" className="link nowrap" onClick={() => openAlert(a)}>Investigate</button></div>)}
          <div className="kpis">
            <Kpi label="Nodes ready" icon="node" tint="sky" value={<>{c.nodes.ready} <small>of {c.nodes.total}</small></>} detail={plural(Object.keys(c.nodes.pools).length, 'node pool')}><ToneStack counts={{ ok: c.nodes.ready, bad: c.nodes.total - c.nodes.ready }} /></Kpi>
            <Kpi label="Pods running" icon="work" tint="vio" value={<>{c.workloads.pods?.ok || 0} <small>of {total(c.workloads.pods)}</small></>} detail={plural(detail.data.namespaces.length, 'namespace')}><ToneStack counts={c.workloads.pods} /></Kpi>
            {c.now.rps != null && <Kpi label="Requests" icon="net" tint="grn" value={<>{count(c.now.rps)} <small>/s</small></>} detail="At the gateway"><Trend data={c.trend.rps} color="var(--ok)" /></Kpi>}
            {errors != null && <Kpi label="Error rate" icon="pulse" tint={errors > 1 ? 'red' : 'grn'} value={<>{errors.toFixed(2)}<small>%</small></>} detail={errors > 1 ? <span className="up">Target is under 1%</span> : <span className="good">Within the 1% target</span>}><Trend data={c.trend.err} color={errors > 1 ? 'var(--bad)' : 'var(--ok)'} /></Kpi>}
          </div>
        </div>
        <div className="grid g21">
          <Card icon="chart" title="CPU and memory" right={<RangePicker value={range} onChange={v => view.set({ range: v })} />}><LineChart {...chart} title="CPU and memory use" height={268} max={100} format={METRICS.cpu.format} series={[{ name: 'CPU', color: 'var(--s1)', data: series('cpu') }, { name: 'Memory', color: 'var(--s2)', data: series('mem') }]} /></Card>
          <Card icon="pie" title="Capacity" sub="in use now">{c.now.cpu == null ? <Empty title="No metrics">Install metrics-server or connect Prometheus.</Empty> : <div className="gauges"><Gauge value={c.now.cpu} label="CPU" /><Gauge value={c.now.mem ?? 0} label="Memory" /></div>}<p className="dim3" style={{ marginTop: '.5rem' }}>Share of what the nodes can allocate.</p></Card>
        </div>
        <div className="grid g2">
          <Card icon="pulse" title={noGateway ? 'Requests' : 'Error rate'} sub="at the gateway">{noGateway ? <NoGateway cluster={id} /> : <LineChart {...chart} title="Error rate" height={330} format={METRICS.err.format} threshold={METRICS.err.threshold} series={[{ name: 'Error rate', color: 'var(--s1)', data: series('err') }]} />}</Card>
          <Card icon="work" title="Workloads">
            <div className="wh big2">
              {WORKLOADS.map(key => detail.data.kind(key)).filter(Boolean).map(k => {
                const t = c.workloads[k.key] || {};
                return <a href={`#/c/${id}/r/${k.key}`} key={k.key}><div className="row nw"><Tile icon="work" className="sm" /><b>{plurals(k.kind)}</b><span className="num dim3">{total(t)}</span><span className="sp" />{t.bad ? <Status tone="bad">{t.bad} failing</Status> : t.warn ? <Status tone="warn">{t.warn} degraded</Status> : total(t) ? <Status tone="ok">All healthy</Status> : <span className="dim3">None</span>}</div><ToneStack counts={t} /></a>;
              })}
            </div>
          </Card>
        </div>
        {podKind && <PodMap cluster={id} kind={podKind} pods={pods} nodes={nodes} usage={usage} />}
        <div className="grid g3">
          <Card icon="net" title="Requests today" sub="per second"><RequestsToday clusters={[c]} /></Card>
          <Card icon="pie" title="Pod status"><Donut label="Pods" parts={Object.entries(podTones).filter(x => x[1]).map(([t, v]) => [POD_NAMES[t], v, TONES[t].color])} /></Card>
          <Card icon="disk" title="Memory by namespace" sub="largest"><NamespaceBars uses={namespaceUse([c]).slice(0, 6)} inCluster /></Card>
        </div>
        <div className="grid g21">
          <Card icon="bell" title="Latest events" right={serves('events') && <a href={`#/c/${id}/r/events`}>All events</a>}>
            {!events.length && <Empty title="No recent events">Kubernetes keeps events for about an hour.</Empty>}
            <div className="evs">{events.map(e => <div className="row nw" key={uidOf(e)}><Tile icon={e.type === 'Warning' ? 'warn' : 'ok'} tint={e.type === 'Warning' ? 'amb' : 'grn'} className="sm" /><div className="sp"><div className="trunc" title={e.message}>{e.message}</div><div className="meta"><span>{e.reason}</span><span>{e.involvedObject.kind}/{e.involvedObject.name}</span></div></div><span className="num nowrap dim3">{age(eventTime(e))}</span></div>)}</div>
          </Card>
          <div className="stack">
            {nodes.length > 0 ? <NodeHeat cluster={id} nodes={nodes} usage={usage} /> : (
              <Card icon="key" title="Your access here">
                {session.grants.filter(g => !g.scope.cluster || g.scope.cluster === id).map(g => <div key={g.id} style={{ padding: '.4375rem 0' }}><b>{session.roles.find(r => r.id === g.role)?.name}</b><div className="dim">{scopeText(g.scope, fleet.subscriptions)}</div>{g.expires && <div className="dim3">Expires in {remaining(g.expires)}</div>}</div>)}
              </Card>
            )}
            <Card icon="link" title="Connection">
              <Facts items={[
                ['Data source', c.source === 'sample' ? 'Built-in sample data' : 'Kubernetes API'], c.apiServer && ['API server', c.apiServer], c.apiServer && ['Token ends', c.tokenExpiresAt ? day(c.tokenExpiresAt) : 'No end date'], ['API groups', <a key="a" href={`#/c/${id}/api`}>{new Set(kinds.map(k => `${k.group}/${k.version}`)).size} group versions, {kinds.length} kinds</a>],
                ['Subscription', subscription?.name], ['Onboarded', `${age(c.addedAt)} ago`],
              ]} />
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function NodeHeat({ cluster, nodes, usage }) {
  const navigate = useNavigate();
  const theme = prefs.use(p => p.theme);
  return (
    <Card icon="node" title="Nodes by CPU" right={<HeatKey />}>
      {Object.entries(Object.groupBy(nodes, poolOf)).map(([pool, list]) => (
        <div key={pool} style={{ marginBottom: '.5625rem' }}>
          <div className="dim3" style={{ marginBottom: '.25rem' }}>{pool} pool</div>
          <div className="nodes">
            {list.map(n => {
              const ready = condition(n, 'Ready')?.status === 'True';
              const v = usage?.nodes[n.metadata.name]?.cpu;
              const text = `${n.metadata.name}: ${!ready ? 'not ready' : v == null ? 'no metrics' : `${Math.round(v)}% CPU`}`;
              const style = !ready ? { background: 'var(--bad)', color: '#fff' } : v == null ? undefined : heat(v, theme);
              return <button type="button" key={n.metadata.uid} style={style} title={text} aria-label={text} onClick={() => navigate(objectPath(cluster, 'nodes', n), { state: { back: `/c/${cluster}` } })}>{!ready ? '!' : v == null ? '–' : Math.round(v)}</button>;
            })}
          </div>
        </div>
      ))}
    </Card>
  );
}
