import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useAccess, useAlerts, useAudit, useFleet, useMetrics, useSession } from '../api/hooks.js';
import { Bars, clusterColor, Donut, LineChart, loadColor, Ring, Stack, ToneStack, Trend } from '../components/charts.jsx';
import { Avatar, Button, Card, Empty, Failed, Kpi, PageSkeleton, RangePicker, Segments, Tile } from '../components/ui.jsx';
import { age, count, DAY, mean, METRICS, money, plural, sum } from '../lib/format.js';
import { view } from '../lib/store.js';
import { notAllowed } from '../lib/access.js';
import { objectLine } from '../layout/Notifications.jsx';
import { openRequest } from './requests.jsx';
import { bySeverity, openAlert, SeverityName, SeverityTile } from './alerts.jsx';
import { ClusterCard, ClusterTable, errorRate, NamespaceBars, namespaceUse, now, RequestsToday, total, trendOf } from './clusters.jsx';

const KINDS = [['deployments', 'Deployments'], ['statefulsets', 'Stateful sets'], ['daemonsets', 'Daemon sets'], ['jobs', 'Jobs'], ['cronjobs', 'Cron jobs']];
const add = maps => maps.reduce((all, m) => Object.entries(m || {}).reduce((a, [k, v]) => ({ ...a, [k]: (a[k] || 0) + v }), all), {});
const share = (part, whole) => (whole ? (part / whole) * 100 : 0);

export function Overview() {
  const navigate = useNavigate();
  const fleet = useFleet();
  const alerts = (useAlerts().data || []).filter(a => a.alert.state !== 'resolved').toSorted(bySeverity);
  const access = useAccess();
  const range = view.use(s => s.range);
  const session = useSession().data;
  const [layout, setLayout] = useState('cards');
  const clusters = fleet.data?.clusters || [];
  const production = clusters.filter(c => c.environment === 'prod');
  const shown = (production.length ? production : clusters).slice(0, 8);
  const errors = useMetrics(['err', 'cpu'], shown.map(c => c.id), range);
  const main = errors.data && !shown.some(c => errors.data.err?.[c.id]?.length) ? 'cpu' : 'err'; // without a gateway nobody counts errors
  if (fleet.error && !fleet.data) return <Failed error={fleet.error} retry={fleet.refetch} />;
  if (!fleet.data) return <PageSkeleton />;
  const onboard = access.platform('onboard');
  const denyOnboard = !onboard && notAllowed('onboard');
  if (!clusters.length) {
    return <div className="page"><Empty title="No clusters yet" action={!onboard && session?.mayRequest ? <Button icon="key" className="pri" onClick={() => openRequest()}>Request access</Button> : <Button icon="plus" className="pri" deny={denyOnboard} onClick={() => navigate('/onboard')}>Onboard clusters</Button>}>{onboard ? 'Connect your first cluster to see it here.' : 'Ask a platform admin for access to a cluster.'}</Empty></div>;
  }
  const critical = alerts.filter(a => a.alert.severity === 'critical').map(a => a.alert);
  const healthy = clusters.filter(c => c.health === 'ok').length;
  const failing = clusters.filter(c => c.health === 'bad').length;
  const nodes = { ready: sum(clusters.map(c => c.nodes.ready)), total: sum(clusters.map(c => c.nodes.total)) };
  const pods = add(clusters.map(c => c.workloads.pods));
  const allPods = total(pods);
  const requests = now(clusters, 'rps');
  const rate = errorRate(clusters);
  const subscriptions = fleet.data.subscriptions.filter(s => clusters.some(c => c.subscription === s.id));
  const budgets = subscriptions.filter(s => s.budget);
  const clear = `${healthy} of ${clusters.length} clusters have no open alerts.`;
  return (
    <div className="page">
      <div className={`ban ${critical.length ? 'hot' : ''}`}>
        <div className="sp">
          <span className={`pill ${critical.length ? 'bad' : 'ok'}`}>{critical.length ? 'Needs action' : 'All clear'}</span>
          <h1>{critical.length === 1 ? critical[0].title : critical.length ? `${critical.length} critical alerts are firing` : production.length ? 'Production is healthy' : 'Your clusters'}</h1>
          <p>{critical.length ? `${plural(critical.length, 'critical alert')} on ${plural(new Set(critical.map(a => a.cluster)).size, 'cluster')}. ${clear}` : `No critical alerts. ${clear}`}</p>
          <div className="row" style={{ marginTop: '1rem' }}>
            {critical[0] && <Button icon="search" className="pri" onClick={() => openAlert(critical[0])}>Investigate</Button>}
            <Button icon="plus" className={critical[0] ? '' : 'pri'} onClick={() => navigate('/onboard')} deny={denyOnboard}>Onboard clusters</Button>
          </div>
        </div>
        <div className="rings"><Ring value={share(healthy, clusters.length)} label="Clusters" color="var(--s1)" /><Ring value={share(nodes.ready, nodes.total)} label="Nodes" color="var(--sky)" /><Ring value={share(pods.ok || 0, allPods)} label="Pods" color="var(--vio)" /></div>
      </div>
      <div className="stack">
        <div className="kpis">
          <Kpi label="Clusters healthy" icon="cluster" value={<>{healthy} <small>of {clusters.length}</small></>} detail={plural(subscriptions.length, 'subscription')}><Stack parts={[[healthy, 'var(--ok)', 'healthy'], [clusters.length - healthy - failing, 'var(--warn)', 'with warnings'], [failing, 'var(--bad)', 'critical']]} /></Kpi>
          <Kpi label="Nodes ready" icon="node" tint="sky" value={<>{nodes.ready} <small>of {nodes.total}</small></>} detail={nodes.total - nodes.ready ? <span className="up">{nodes.total - nodes.ready} not reporting</span> : 'All reporting'}><Stack parts={[[nodes.ready, 'var(--sky)', 'ready'], [nodes.total - nodes.ready, 'var(--bad)', 'not reporting']]} /></Kpi>
          <Kpi label="Pods running" icon="work" tint="vio" value={<>{pods.ok || 0} <small>of {allPods}</small></>} detail={pods.bad ? <span className="up">{pods.bad} failing</span> : 'None failing'}><Stack parts={[[pods.ok || 0, 'var(--vio)', 'running'], [pods.bad || 0, 'var(--bad)', 'failing'], [allPods - (pods.ok || 0) - (pods.bad || 0), 'var(--idle)', 'other']]} /></Kpi>
          {requests.length > 0 && <Kpi label="Requests" icon="net" tint="grn" value={<>{count(sum(requests))} <small>/s</small></>} detail="Across all gateways"><Trend data={trendOf(clusters, 'rps', sum)} color="var(--ok)" /></Kpi>}
          {rate != null && <Kpi label="Error rate" icon="pulse" tint={rate > 1 ? 'red' : 'grn'} value={<>{rate.toFixed(2)}<small>%</small></>} detail={rate > 1 ? <span className="up">Target is under 1%</span> : <span className="good">Within the 1% target</span>}><Trend data={trendOf(shown, 'err', mean)} color={rate > 1 ? 'var(--bad)' : 'var(--ok)'} /></Kpi>}
        </div>
        <div className="grid g21">
          <Card icon={main === 'err' ? 'pulse' : 'chart'} title={`${METRICS[main].title}${production.length ? ' in production' : ''}`} right={<RangePicker value={range} onChange={v => view.set({ range: v })} />}>
            <LineChart title={`${METRICS[main].title} by cluster`} height={330} max={METRICS[main].max} format={METRICS[main].format} threshold={METRICS[main].threshold} loading={errors.isPending} series={shown.map(c => ({ name: c.id, color: clusterColor(clusters, c.id), data: errors.data?.[main]?.[c.id] }))} />
          </Card>
          <Card icon="bell" title="Needs attention" right={<a href="#/monitoring/alerts">All alerts</a>}>
            {!alerts.length && <Empty title="Nothing is firing">Alerts from every cluster you can see appear here.</Empty>}
            {alerts.slice(0, 5).map(({ alert: a }) => <div className="li" key={`${a.cluster}/${a.id}`}><SeverityTile severity={a.severity} /><div className="sp"><button type="button" className="link k" onClick={() => openAlert(a)}>{a.title}</button><div className="meta"><SeverityName severity={a.severity} /><span>{a.cluster}</span><span>{age(a.since)}</span></div></div></div>)}
          </Card>
        </div>
        <div className="row sech"><h2>Clusters</h2><span className="pill num">{clusters.length}</span><span className="sp" /><Segments value={layout} onChange={setLayout} options={[['cards', 'Cards'], ['table', 'Table']]} label="Cluster layout" /></div>
        {layout === 'cards' ? (
          <div className="ccs">{clusters.map(c => <ClusterCard key={c.id} cluster={c} />)}{onboard && <button type="button" className="card cc add" onClick={() => navigate('/onboard')}><Tile icon="plus" />Onboard clusters</button>}</div>
        ) : <div className="card"><div className="cb"><ClusterTable clusters={clusters} /></div></div>}
        <Availability clusters={clusters.filter(c => c.availability?.length)} />
        <div className="grid g3">
          {requests.length > 0 && <Card icon="net" title="Requests today" sub="per second"><RequestsToday clusters={clusters} /></Card>}
          <Card icon="work" title="Workload health">
            <div className="wh">{KINDS.map(([key, name]) => {
              const t = add(clusters.map(c => c.workloads[key]));
              return <div key={key}><div className="row nw"><b>{name}</b><span className="sp" />{t.bad > 0 && <span className="up">{t.bad} failing</span>}<span className="num dim3">{total(t)}</span></div><ToneStack counts={t} /></div>;
            })}</div>
          </Card>
          <Card icon="disk" title="Memory by namespace" sub="largest"><NamespaceBars uses={namespaceUse(clusters).slice(0, 5)} /></Card>
        </div>
        <div className="grid g3">
          <Card icon="pie" title="Pods by cluster"><Donut label="Total pods" parts={clusters.map(c => [c.id, total(c.workloads.pods), clusterColor(clusters, c.id)]).toSorted((a, b) => b[1] - a[1])} /></Card>
          <Card icon="wallet" title="Spend against budget" sub="this month" right={<a href="#/clusters">Details</a>}>
            {budgets.length ? (
              <>
                <Bars rows={budgets.map(s => ({ key: s.id, label: s.name, value: `${Math.round(share(s.spend, s.budget))}%`, percent: share(s.spend, s.budget), color: loadColor(share(s.spend, s.budget)) }))} />
                <div className="tot"><div><span>Spent</span><b className="num">{money(sum(budgets.map(s => s.spend)))}</b></div><div><span>Budget</span><b className="num">{money(sum(budgets.map(s => s.budget)))}</b></div></div>
              </>
            ) : <Empty title="No budgets set">Subscriptions with a budget are compared here.</Empty>}
          </Card>
          <RecentChanges />
        </div>
      </div>
    </div>
  );
}

function RecentChanges() {
  const navigate = useNavigate();
  const recent = useAudit({ range: 7 * DAY, type: 'change' }, 6).data || [];
  return (
    <Card icon="clock" title="Recent changes" right={<a href="#/audit">Audit log</a>}>
      {!recent.length && <Empty title="No changes yet">Changes to resources are listed here.</Empty>}
      <div className="tl">
        {recent.map(({ id, event: e }) => (
          <div className="row nw" key={id}>
            <Avatar person={{ id: e.userId, name: e.who }} />
            <div className="sp"><button type="button" className="link k" onClick={() => navigate(`/audit/${id}`, { state: { back: '/overview' } })}>{e.action}</button> {e.result === 'Denied' && <span className="pill bad">Denied</span>}<div className="dim3 trunc">{e.who} on {objectLine(e) || 'the platform'}</div></div>
            <span className="dim3 nowrap">{age(e.at)}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Availability({ clusters }) {
  if (!clusters.length) return null;
  const legend = <div className="lg" style={{ margin: 0 }}><span><i style={{ background: 'var(--ok)' }} />No downtime</span><span><i style={{ background: 'var(--warn)' }} />Brief</span><span><i style={{ background: 'var(--bad)' }} />Outage</span></div>;
  return (
    <Card icon="pulse" title="Availability" sub="last 30 days" right={legend}>
      <div className="ups">
        {clusters.map(c => {
          const average = mean(c.availability);
          return (
            <div className="up1" key={c.id}>
              <a className="cn trunc" href={`#/c/${c.id}`}>{c.id}</a>
              <div className="upb" role="img" aria-label={`${c.id}: ${average.toFixed(2)} percent available over 30 days`}>{c.availability.map((v, i) => <i key={i} className={v < 99.5 ? 'bad' : v < 100 ? 'warn' : ''} title={`${i === c.availability.length - 1 ? 'Today' : `${plural(c.availability.length - 1 - i, 'day')} ago`}: ${v}%`} />)}</div>
              <b className={`num ${average < 99.9 ? 'up' : ''}`}>{average.toFixed(2)}%</b>
            </div>
          );
        })}
        <div className="up1 dim3"><span /><div className="row nw"><span>30 days ago</span><span className="sp" /><span>Today</span></div><span /></div>
      </div>
    </Card>
  );
}
