import { useState } from 'react';
import { useNavigate } from 'react-router';
import { rows, useCluster, useFleet, useList } from '../api/hooks.js';
import { Stack, Trend } from '../components/charts.jsx';
import { Icon } from '../components/Icon.jsx';
import { Empty, Failed, Kpi, PageSkeleton, Select, Tile } from '../components/ui.jsx';
import { count, plural, sum } from '../lib/format.js';
import { objectPath, readyOf } from '../lib/kinds.js';
import { GATEWAYS, lanes, ROUTES } from '../lib/serviceMap.js';
import { KEDA } from '../lib/traffic.js';

const STEP = 4.3; // rem between nodes
const GAP = 1.5;
const TALL = 3.4;
const MOST = 10; // namespaces at once
const WAYS = { route: ['net', 'pnk', 'Route'], balancer: ['link', 'sky', 'Own load balancer'], queue: ['list', 'amb', 'Queue'], internal: ['net', 'gry', 'Service in the cluster'] };
const OUTSIDE = ['route', 'balancer'];
const COLUMNS = { gateway: [0, 13], route: [17.5, 17], front: [39.5, 17], behind: [61, 17], data: [82.5, 17] }; // left and width in percent

export function ServiceMap({ cluster }) {
  const navigate = useNavigate();
  const [namespace, setNamespace] = useState('');
  const [problems, setProblems] = useState(false);
  const detail = useCluster(cluster);
  const now = useFleet().data.clusters.find(c => c.id === cluster);
  const serves = key => detail.data?.kinds.some(k => k.key === key);
  const list = key => useList(cluster, key, !!serves(key)); // eslint-disable-line react-hooks/rules-of-hooks -- always the same calls in the same order
  const [routes, ingresses, services, deployments, statefulsets, gateways, scalers] = [ROUTES, 'ingresses', 'services', 'deployments', 'statefulsets', GATEWAYS, KEDA].map(list);
  if (detail.error && !detail.data) return <Failed error={detail.error} retry={detail.refetch} />;
  if (!detail.data || deployments.isLoading || services.isLoading || routes.isLoading || ingresses.isLoading) return <PageSkeleton />;

  const kindOf = o => detail.data.kind(o.kind === 'StatefulSet' ? 'statefulsets' : 'deployments');
  const tone = o => kindOf(o).status(o)[0];
  const broken = o => ['bad', 'warn'].includes(tone(o));
  const all = lanes({ routes: [...rows(routes), ...rows(ingresses)], services: rows(services), deployments: rows(deployments), statefulsets: rows(statefulsets), scalers: rows(scalers) });
  const everything = l => [...l.fronts, ...l.behind, ...l.data];
  const chosen = all.some(l => l.ns === namespace) ? namespace : '';
  const found = all.filter(l => (!chosen || l.ns === chosen) && (!problems || everything(l).some(broken)));
  // What people outside can reach comes first when there are too many.
  const outside = l => l.links.some(w => OUTSIDE.includes(w.type));
  const shown = found.length <= MOST ? found : [...found.filter(outside), ...found.filter(l => !outside(l))].slice(0, MOST);
  const workloads = all.flatMap(everything);
  const failing = workloads.filter(broken).length;

  const nodes = [];
  const edges = [];
  const zones = [];
  const node = (column, y, icon, tint, name, sub, to, state) => {
    const [left, width] = COLUMNS[column];
    nodes.push(
      <button type="button" key={`${column}/${name}/${y}`} className={`mn ${state || ''}`} style={{ left: `${left}%`, width: `${width}%`, top: `${y}rem` }} title={name} onClick={() => navigate(to, { state: { back: `/c/${cluster}/map` } })}>
        <Tile icon={icon} tint={tint} className="sm" /><span className="sp"><b className="trunc">{name}</b><small className="trunc">{sub}</small></span>{['bad', 'warn'].includes(state) && <Icon name={state} />}
      </button>,
    );
  };
  const edge = (from, y1, to, y2, bad) => {
    const x1 = (COLUMNS[from][0] + COLUMNS[from][1]) * 10;
    const x2 = COLUMNS[to][0] * 10;
    const middle = (x1 + x2) / 2;
    const [a, b] = [(y1 + TALL / 2) * 10, (y2 + TALL / 2) * 10];
    const d = `M${x1} ${a}C${middle} ${a} ${middle} ${b} ${x2} ${b}`;
    edges.push(<g key={edges.length}><path d={d} className={bad ? 'bad' : ''} style={{ strokeWidth: 2 }} /><path d={d} className={`fl ${bad ? 'bad' : ''}`} /></g>);
  };
  const workload = (column, o, y, icon, tint) => node(column, y, icon, tint, o.metadata.name, `${readyOf(o).join('/')} ready`, objectPath(cluster, kindOf(o).key, o), tone(o));

  let y = 0;
  const plan = shown.map(l => {
    const tall = Math.max(l.links.length, l.fronts.length, l.behind.length, l.data.length);
    zones.push(<div className="ml" key={l.ns} style={{ top: `${y}rem`, height: `${tall * STEP + 0.9}rem` }} title={l.ns} />);
    const top = y + 0.9;
    y += tall * STEP + 0.9 + GAP;
    return { ...l, at: (i, length) => top + ((tall - length) * STEP) / 2 + i * STEP };
  });
  const height = Math.max(y - GAP, 5);
  const gatewayAt = height / 2 - TALL / 2;
  const gateway = rows(gateways)[0];
  const routed = shown.some(l => l.links.some(w => w.type === 'route'));
  if (routed) node('gateway', gatewayAt, 'net', 'sky', gateway?.metadata.name || 'Ingress', gateway ? 'Gateway' : 'Controller', gateway ? objectPath(cluster, GATEWAYS, gateway) : `/c/${cluster}/r/ingresses`);
  plan.forEach(l => {
    const frontAt = o => l.at(l.fronts.indexOf(o), l.fronts.length);
    l.links.forEach(({ type, object, name, detail: system, fronts }, i) => {
      const at = l.at(i, l.links.length);
      const down = fronts.length > 0 && fronts.every(f => tone(f) === 'bad');
      const [icon, tint, label] = WAYS[type];
      node('route', at, icon, tint, name, system || (object.kind === 'Ingress' ? 'Ingress' : label), objectPath(cluster, type === 'queue' ? 'deployments' : type !== 'route' ? 'services' : object.kind === 'Ingress' ? 'ingresses' : ROUTES, object));
      if (type === 'route') edge('gateway', gatewayAt, 'route', at, down);
      fronts.forEach(f => edge('route', at, 'front', frontAt(f), tone(f) === 'bad'));
    });
    l.fronts.forEach(f => workload('front', f, frontAt(f), 'work', 'ind'));
    l.behind.forEach((o, i) => {
      const at = l.at(i, l.behind.length);
      workload('behind', o, at, 'work', 'vio');
      edge('front', frontAt(l.fronts[0]), 'behind', at, tone(o) === 'bad');
    });
    l.data.forEach((o, i) => {
      const at = l.at(i, l.data.length);
      workload('data', o, at, 'disk', 'grn');
      if (l.behind.length) edge('behind', l.at(Math.min(i, l.behind.length - 1), l.behind.length), 'data', at, tone(o) === 'bad');
      else edge('front', frontAt(l.fronts[0]), 'data', at, tone(o) === 'bad');
    });
  });
  const ways = Object.fromEntries(Object.keys(WAYS).map(type => [type, sum(all.map(l => l.links.filter(w => w.type === type).length))]));
  return (
    <div className="page">
      <div className="head">
        <div><div className="crumb"><a href={`#/c/${cluster}`}>{cluster}</a><span>/</span><span>Service map</span></div><h1>Service map</h1><p>How work reaches each namespace, and which workloads take it. The others in the same namespace are shown behind those.</p></div>
        <span className="sp" />
        {failing > 0 && <button type="button" className={`btn ${problems ? 'on' : ''}`} aria-pressed={problems} onClick={() => setProblems(!problems)}><Icon name="warn" />Only problems</button>}
        <Select value={chosen} onChange={setNamespace} label="Namespace" options={[['', 'All namespaces'], ...all.map(l => l.ns)]} />
      </div>
      <div className="stack">
        <div className="kpis">
          {now.now.rps != null && <Kpi label="Requests" icon="net" tint="sky" value={<>{count(now.now.rps)} <small>/s</small></>} detail="Through the gateway"><Trend data={now.trend.rps} color="var(--sky)" /></Kpi>}
          <Kpi label="Ways in from outside" icon="net" tint="pnk" value={ways.route + ways.balancer} detail={[ways.route && plural(ways.route, 'route'), ways.balancer && plural(ways.balancer, 'load balancer')].filter(Boolean).join(', ') || 'Only used inside the cluster'} />
          {ways.queue > 0 && <Kpi label="Queue consumers" icon="list" tint="amb" value={ways.queue} detail="Read messages instead of requests" />}
          <Kpi label="Workloads" icon="work" value={workloads.length} detail={failing ? <span className="up">{failing} with problems</span> : 'All healthy'}><Stack parts={[[workloads.length - failing, 'var(--ok)', 'healthy'], [failing, 'var(--bad)', 'with problems']]} /></Kpi>
          <Kpi label="Data stores" icon="disk" tint="grn" value={sum(all.map(l => l.data.length))} detail="Stateful sets" />
        </div>
        <section className="card mapc">
          <div className="mh5"><span>{routed && 'Gateway'}</span><span>Comes in through</span><span>Taken by</span><span>Same namespace</span><span>Data</span></div>
          {shown.length ? <div className="map" style={{ height: `${height}rem` }}>{zones}<svg viewBox={`0 0 1000 ${height * 10}`} preserveAspectRatio="none" aria-hidden="true">{edges}</svg>{nodes}</div> : <Empty title="Nothing to show">{all.length ? 'Clear the filters to see every service.' : 'You cannot see any workload with a service or a queue on this cluster.'}</Empty>}
          {found.length > shown.length && <p className="dim3" style={{ marginTop: '1rem' }}>Showing {shown.length} of {found.length} namespaces. Choose a namespace above to see another one.</p>}
          <div className="lg mapk"><span><i style={{ background: 'var(--acc)' }} />Working</span><span><i style={{ background: 'var(--bad)' }} />Failing</span></div>
        </section>
      </div>
    </div>
  );
}
