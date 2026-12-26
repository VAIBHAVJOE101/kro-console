import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useAlerts, useFleet, useMetrics } from '../api/hooks.js';
import { clusterColor, heat, HeatKey, LineChart, Meter, Trend } from '../components/charts.jsx';
import { Button, Card, Empty, Failed, Kpi, PageSkeleton, RangePicker, Segments, Status, Table, Tabs } from '../components/ui.jsx';
import { age, clock, combine, count, DAY, mean, mebibytes, METRICS, plural, sum } from '../lib/format.js';
import { prefs, view } from '../lib/store.js';
import { bySeverity, NO_ALERT_ACCESS, openAlert, SEVERITIES, SeverityName, SeverityTile, useAlertActions } from './alerts.jsx';
import { NamespaceLink, namespaceUse, now, trendOf } from './clusters.jsx';
import { NoGateway } from './Traffic.jsx';

const TITLES = { err: 'pulse', p95: 'clock', cpu: 'chart', mem: 'disk', rps: 'net', net: 'out' };
const ALL_METRICS = Object.keys(TITLES);
const GATEWAY = ['rps', 'err', 'p95'];

export function Monitoring({ tab = 'metrics' }) {
  const navigate = useNavigate();
  const fleet = useFleet();
  const firing = (useAlerts().data || []).filter(a => a.alert.state === 'firing').length;
  if (fleet.error && !fleet.data) return <Failed error={fleet.error} retry={fleet.refetch} />;
  if (!fleet.data) return <PageSkeleton />;
  const { clusters } = fleet.data;
  return (
    <div className="page">
      <div className="head" style={{ marginBottom: '.5rem' }}><div><h1>Monitoring</h1><p>Metrics and alerts from every connected cluster.</p></div></div>
      <Tabs value={tab} onChange={v => navigate(`/monitoring/${v}`)} tabs={[['metrics', 'Metrics', 'chart'], ['alerts', <>Alerts {firing > 0 && <span className="pill bad">{firing}</span>}</>, 'bell'], ['usage', 'Usage', 'table']]} />
      {tab === 'alerts' ? <Alerts /> : tab === 'usage' ? <Usage clusters={clusters} /> : <Metrics clusters={clusters} healthy={!fleet.error} />}
    </div>
  );
}

function Metrics({ clusters, healthy }) {
  const range = view.use(s => s.range);
  const [environment, setEnvironment] = useState(clusters.some(c => c.environment === 'prod') ? 'prod' : 'all');
  const [off, setOff] = useState([]);
  const listed = clusters.filter(c => environment === 'all' || (c.environment === 'prod') === (environment === 'prod'));
  const on = listed.filter(c => !off.includes(c.id)).slice(0, 8);
  const metrics = useMetrics(ALL_METRICS, on.map(c => c.id), range);
  const highest = metric => on.filter(c => c.now[metric] != null).reduce((a, c) => (!a || c.now[metric] > a.now[metric] ? c : a), null);
  const figure = (label, value, unit, detail, icon, tint, metric, reduce, color) => <Kpi key={label} label={label} value={<>{value}<small>{unit}</small></>} detail={detail} icon={icon} tint={tint}><Trend data={trendOf(on, metric, reduce)} color={color} /></Kpi>;
  const noGateway = metrics.data && !GATEWAY.some(m => on.some(c => metrics.data[m]?.[c.id]?.length));
  const worstError = highest('err');
  const slowest = highest('p95');
  const cpu = now(on, 'cpu');
  const requests = now(on, 'rps');
  const most = v => Math.max(...v);
  return (
    <>
      <div className="row" style={{ marginBottom: '.75rem' }}>
        <RangePicker value={range} onChange={v => view.set({ range: v })} />
        <Segments value={environment} onChange={v => { setEnvironment(v); setOff([]); }} options={[['prod', 'Production'], ['other', 'Non-production'], ['all', 'All']]} label="Environment" />
        <span className="sp" />{healthy ? <Status tone="ok" plate>Updated every 5 seconds</Status> : <Status tone="bad" plate>Not updating</Status>}
      </div>
      <div className="row" style={{ marginBottom: '.875rem' }}>
        {listed.map(c => {
          const hidden = off.includes(c.id);
          return <button type="button" key={c.id} className="btn sm" aria-pressed={!hidden} style={hidden ? { opacity: 0.62 } : undefined} onClick={() => setOff(hidden ? off.filter(x => x !== c.id) : [...off, c.id])}><i style={{ width: '.5625rem', height: '.5625rem', borderRadius: '50%', background: hidden ? 'var(--line2)' : clusterColor(clusters, c.id) }} />{c.id}</button>;
        })}
      </div>
      {!on.length ? <Empty title="No clusters selected">Choose at least one cluster above.</Empty> : (
        <>
          <div className="kpis" style={{ marginBottom: '1.125rem' }}>
            {requests.length > 0 && figure('Requests', count(sum(requests)), ' /s', 'Sum of selected', 'net', 'grn', 'rps', sum, 'var(--ok)')}
            {worstError && figure('Worst error rate', worstError.now.err.toFixed(2), '%', worstError.id, 'pulse', 'red', 'err', most, 'var(--bad)')}
            {slowest && figure('Slowest p95', Math.round(slowest.now.p95), ' ms', slowest.id, 'clock', 'amb', 'p95', most, 'var(--warn)')}
            {cpu.length > 0 && figure('Average CPU', Math.round(mean(cpu)), '%', plural(on.length, 'cluster'), 'chart', 'ind', 'cpu', mean, 'var(--s1)')}
          </div>
          {metrics.error && <Failed error={metrics.error} retry={metrics.refetch} />}
          <div className="grid g2">
            {noGateway && <Card icon="net" title="Requests, errors and latency"><NoGateway /></Card>}
            {ALL_METRICS.filter(m => !noGateway || !GATEWAY.includes(m)).map(m => {
              const { title, format, max, threshold } = METRICS[m];
              return <Card key={m} icon={TITLES[m]} title={title} sub={on.length === 1 ? on[0].id : ''}><LineChart title={`${title} by cluster`} height={200} format={format} max={max} threshold={threshold} loading={metrics.isPending} series={on.map(c => ({ name: c.id, color: clusterColor(clusters, c.id), data: metrics.data?.[m]?.[c.id] }))} /></Card>;
            })}
          </div>
        </>
      )}
    </>
  );
}

function Alerts() {
  const { change } = useAlertActions();
  const query = useAlerts();
  const [filter, setFilter] = useState('open');
  if (query.error && !query.data) return <Failed error={query.error} retry={query.refetch} />;
  const all = (query.data || []).toSorted(bySeverity);
  const open = all.filter(a => a.alert.state !== 'resolved');
  const shown = filter === 'open' ? open : filter === 'resolved' ? all.filter(a => a.alert.state === 'resolved') : open.filter(a => a.alert.severity === filter);
  const of = s => open.filter(a => a.alert.severity === s).length;
  const note = a => ({ acknowledged: `Acknowledged by ${a.changedBy}`, silenced: `Silenced for 2 hours by ${a.changedBy}`, resolved: 'Resolved' })[a.state];
  return (
    <>
      <div className="kpis" style={{ marginBottom: '1.125rem' }}>
        <Kpi label="Critical" value={of('critical')} detail="Page the on-call person" icon="bad" tint="red" /><Kpi label="Warning" value={of('warning')} detail="Look at these today" icon="warn" tint="amb" />
        <Kpi label="Info" value={of('info')} detail="No action needed yet" icon="bell" tint="sky" /><Kpi label="Resolved" value={all.length - open.length} detail="Recently" icon="ok" tint="grn" />
      </div>
      <div className="row" style={{ marginBottom: '.75rem' }}><Segments value={filter} onChange={setFilter} options={[['open', 'Open'], ...SEVERITIES.map(s => [s, s[0].toUpperCase() + s.slice(1)]), ['resolved', 'Resolved']]} label="Alert filter" /></div>
      {!shown.length ? <Empty title="No alerts here">Change the filter to see others.</Empty> : (
        <div className="card">
          {shown.map(({ alert: a, mayChange }) => (
            <div className="alert" key={`${a.cluster}/${a.id}`}>
              <SeverityTile severity={a.severity} />
              <div>
                <div className="meta"><SeverityName severity={a.severity} /><span>{a.cluster}{a.namespace && ` › ${a.namespace}`}</span><span>{a.endedAt ? `Resolved ${age(a.endedAt)} ago` : `For ${age(a.since)}`}</span></div>
                <button type="button" className="link k" style={{ fontSize: '.9375rem', margin: '.1875rem 0' }} onClick={() => openAlert(a)}>{a.title}</button><div className="dim">{a.summary}</div>
              </div>
              <div className="row">
                {note(a) && <span className={`pill ${a.state === 'resolved' ? 'ok' : 'info'}`}>{note(a)}</span>}
                {a.state === 'firing' && <Button className="sm" onClick={() => change(a, 'acknowledge')} deny={!mayChange && NO_ALERT_ACCESS}>Acknowledge</Button>}
                {['firing', 'acknowledged'].includes(a.state) && <Button className="sm" onClick={() => change(a, 'silence')} deny={!mayChange && NO_ALERT_ACCESS}>Silence</Button>}
                <Button className="sm" onClick={() => openAlert(a)}>View details</Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

const STEPS = 12;
function Usage({ clusters }) {
  const theme = prefs.use(p => p.theme);
  const data = useMetrics(['cpu'], clusters.map(c => c.id), DAY, STEPS).data?.cpu;
  const times = combine(Object.values(data || {}), sum).map(p => p[0]);
  const uses = namespaceUse(clusters).slice(0, 14);
  return (
    <div className="stack">
      <Card icon="table" title="CPU by cluster, last 24 hours" sub="sampled every two hours" right={<HeatKey />}>
        {!times.length ? <Empty title="No measurements yet">CPU history appears here once clusters report metrics.</Empty> : (
          <div className="tw"><div className="heat" style={{ '--n': times.length, gridTemplateColumns: `minmax(0,max-content) repeat(${times.length},minmax(0,1fr))` }}>
            {clusters.filter(c => data[c.id]?.length).map(c => [<div className="hl" key={c.id}>{c.id}</div>, ...data[c.id].slice(0, times.length).map(([t, v]) => <div className="hc" key={`${c.id}${t}`} style={heat(v, theme)} title={`${c.id}, ${clock(t)}: ${Math.round(v)}% CPU`}>{Math.round(v)}</div>)])}
            <div />{times.map((t, i) => <div className="hh" key={t}>{innerWidth > 820 || i % 4 === 0 ? clock(t) : ''}</div>)}
          </div></div>
        )}
      </Card>
      <Card icon="disk" title="Namespaces using the most memory" sub="across all clusters">
        {!uses.length ? <Empty title="No measurements yet">Usage appears here once clusters report metrics.</Empty> : (
          <Table columns={[{ head: 'Namespace' }, { head: 'Cluster', width: 13.75, priority: 2 }, { head: 'Pods', width: 5, right: true, priority: 3 }, { head: 'CPU cores', width: 7, right: true, priority: 3 }, { head: 'Memory', width: 7.5, right: true }, { head: 'Of memory limit', width: 14.5, priority: 2 }]}
            rows={uses.map(n => ({ key: `${n.cluster}/${n.name}`, cells: [<NamespaceLink use={n} />, n.cluster, n.pods, (n.cpu / 1000).toFixed(2), mebibytes(n.mem), n.limit ? <Meter value={(n.mem / n.limit) * 100} /> : <span className="dim3">No limit</span>] }))} />
        )}
      </Card>
    </div>
  );
}
