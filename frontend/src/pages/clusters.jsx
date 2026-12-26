import { useNavigate } from 'react-router';
import { api } from '../api/client.js';
import { useAccess, useMetrics, useRefresh } from '../api/hooks.js';
import { Bars, Columns, Meter, Ring, ToneStack, Trend } from '../components/charts.jsx';
import { Icon } from '../components/Icon.jsx';
import { confirm, openMenu, toast } from '../components/overlay.jsx';
import { Status, Table, Tile } from '../components/ui.jsx';
import { clock, combine, count, DAY, ENVIRONMENTS, mebibytes, METRICS, plural, sum } from '../lib/format.js';
import { view } from '../lib/store.js';
import { notAllowed } from '../lib/access.js';
import { openKubectl } from '../tools/tools.js';
import { replaceToken } from './connection.jsx';

/** Pieces that describe clusters, used by several pages. */
export const total = tones => sum(Object.values(tones || {}));
const NO_NUMBERS = <span className="dim3">No metrics</span>;
/** A metric may be missing when a cluster has no Prometheus. */
export const measured = (metric, value) => (value == null ? NO_NUMBERS : METRICS[metric].format(value));
export const now = (clusters, metric) => clusters.map(c => c.now?.[metric]).filter(v => v != null);
export const trendOf = (clusters, metric, reduce) => combine(clusters.map(c => c.trend?.[metric]), reduce);
/** Error rate over all clusters, weighted by their traffic. */
export function errorRate(clusters) {
  const known = clusters.filter(c => c.now?.err != null);
  const requests = sum(known.map(c => c.now.rps || 0));
  return known.length ? sum(known.map(c => c.now.err * (c.now.rps || 0))) / (requests || 1) : null;
}

function ClusterMenu({ cluster: c }) {
  const navigate = useNavigate();
  const access = useAccess();
  const refresh = useRefresh();
  const disconnect = () =>
    confirm({
      title: `Disconnect ${c.id}?`, danger: true, action: 'Disconnect', type: c.id,
      body: <p>The console stops reading this cluster and grants on it are removed. The cluster and its workloads keep running, and past audit entries are kept.</p>,
      run: async () => {
        await api.delete(`/clusters/${c.id}`);
        view.set(s => ({ tabs: s.tabs.filter(t => t !== c.id) }));
        toast('ok', `${c.id} disconnected`, true);
        refresh();
      },
    });
  const show = e =>
    openMenu(e.currentTarget, [
      { icon: 'chart', label: 'Open overview', run: () => navigate(`/c/${c.id}`) },
      { icon: 'work', label: 'Browse workloads', run: () => navigate(`/c/${c.id}/r/deployments`) },
      { icon: 'term', label: 'Terminal', run: () => openKubectl(c.id) },
      { icon: 'key', label: 'Manage access', deny: !access.platform('iam') && notAllowed('iam'), run: () => { view.set({ scope: { sub: c.subscription, cluster: c.id } }); navigate('/access'); } },
      ...(c.apiServer ? [{ icon: 'key', label: 'Replace token', deny: !access.platform('onboard') && notAllowed('onboard'), run: () => replaceToken(c) }] : []),
      '-', { icon: 'out', label: 'Disconnect', danger: true, deny: !access.platform('onboard') && notAllowed('onboard'), run: disconnect },
    ]);
  return <button type="button" className="btn ghost ic sm" onClick={show} aria-haspopup="menu" aria-label={`Actions for ${c.id}`}><Icon name="dots" /></button>;
}

export function ClusterCard({ cluster: c }) {
  const pods = c.workloads.pods;
  return (
    <section className={`card cc ${c.health}`}>
      <div className="row nw"><Tile icon="cluster" tint={{ ok: 'ind', warn: 'amb', bad: 'red' }[c.health]} className="sq" /><div className="sp"><a className="cn trunc" href={`#/c/${c.id}`}>{c.id}</a><div className="dim3 trunc">{ENVIRONMENTS[c.environment]}{c.region && `, ${c.region}`}</div></div><ClusterMenu cluster={c} /></div>
      {c.problem ? <div className="note bad" style={{ margin: '1.125rem 0' }}><div>{c.problem}</div></div> : (
        <div className="row nw ccm">
          <Ring value={c.now.cpu ?? 0} label="CPU" /><Ring value={c.now.mem ?? 0} label="Memory" />
          <div className="sp"><div className="dim3">Requests</div><b className="num">{measured('rps', c.now.rps)}</b><Trend data={c.trend.rps} /></div>
        </div>
      )}
      <div className="row nw" style={{ marginBottom: '.4375rem' }}><span className="dim3">{plural(total(pods), 'pod')} on {plural(c.nodes.total, 'node')}</span><span className="sp" /><Status tone={c.health} plate>{c.healthText}</Status></div>
      <ToneStack counts={pods} />
    </section>
  );
}

const COLUMNS = [{ head: 'Cluster' }, { head: 'Health', width: 8.5 }, { head: 'Nodes', width: 5, right: true, priority: 3 }, { head: 'Pods', width: 5, right: true, priority: 2 }, { head: 'CPU', width: 9.5, priority: 2 }, { head: 'Memory', width: 9.5, priority: 3 }, { head: 'Requests', width: 7, right: true, priority: 3 }, { width: 3, className: 'act' }];
export const ClusterTable = ({ clusters }) => (
  <Table
    columns={COLUMNS}
    rows={clusters.map(c => ({
      key: c.id,
      cells: [
        <div className="row nw" style={{ gap: '.6875rem' }}><Tile icon="cluster" className="sm" /><div><a className="trunc blk" style={{ color: 'var(--ink)', fontWeight: 600 }} href={`#/c/${c.id}`}>{c.id}</a><div className="dim3 trunc">{ENVIRONMENTS[c.environment]}{c.region && `, ${c.region}`}, {c.version}</div></div></div>,
        <Status tone={c.health}>{c.healthText}</Status>, c.nodes.total, total(c.workloads.pods),
        c.now.cpu == null ? NO_NUMBERS : <Meter value={c.now.cpu} />, c.now.mem == null ? NO_NUMBERS : <Meter value={c.now.mem} />, measured('rps', c.now.rps), <ClusterMenu cluster={c} />,
      ],
    }))}
  />
);

/** Namespaces with the most memory in use, largest first. */
export const namespaceUse = clusters => clusters.flatMap(c => c.namespaces.map(n => ({ ...n, cluster: c.id }))).filter(n => n.pods).toSorted((a, b) => b.mem - a.mem);
export function NamespaceLink({ use: n }) {
  const navigate = useNavigate();
  const open = () => {
    view.set(s => ({ namespace: { ...s.namespace, [n.cluster]: n.name } }));
    navigate(`/c/${n.cluster}/r/pods`);
  };
  return <button type="button" className="link k" onClick={open}>{n.name}</button>;
}
export const NamespaceBars = ({ uses, inCluster }) => (
  <Bars rows={uses.map(n => ({ key: `${n.cluster}/${n.name}`, label: <NamespaceLink use={n} />, sub: inCluster ? plural(n.pods, 'pod') : n.cluster, value: mebibytes(n.mem), percent: (n.mem / uses[0].mem) * 100 }))} />
);

/** Requests over the last day, one column an hour. */
export function RequestsToday({ clusters }) {
  const data = useMetrics(['rps'], clusters.map(c => c.id), DAY, 24).data?.rps;
  const hours = combine(clusters.map(c => data?.[c.id]), sum);
  const current = now(clusters, 'rps');
  if (!current.length) return <div className="empty">No request metrics. Connect Prometheus to see traffic.</div>;
  return (
    <>
      <div className="big num">{count(sum(current))}<small> /s now</small></div>
      <Columns label="Requests per second over the last 24 hours" bars={hours.map(([t, v], i) => [i === hours.length - 1 ? 'Now' : clock(t), v, `${clock(t)}: ${count(v)} requests per second`])} />
    </>
  );
}
