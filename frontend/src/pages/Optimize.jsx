import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, query } from '../api/client.js';
import { useAccess, useFleet, useRefresh } from '../api/hooks.js';
import { Bars, LineChart, Stack } from '../components/charts.jsx';
import { closeModal, confirm, ModalHead, openModal, toast } from '../components/overlay.jsx';
import { Button, Card, Empty, Facts, Failed, Kpi, Note, PageSkeleton, rowClick, Select, Status, Table, Tabs } from '../components/ui.jsx';
import { notAllowed, whyNot } from '../lib/access.js';
import { age, mebibytes, plural, stamp, sum } from '../lib/format.js';
import { objectPath } from '../lib/kinds.js';
import { denyPolicy, MODES, openPolicy, rulesText, scopeOf, START, usePolicies, WORK_HOURS } from './policy.jsx';

const TABS = [['savings', 'Savings', 'wallet'], ['cost', 'Costs', 'chart'], ['policies', 'Policies', 'shield'], ['changes', 'Changes', 'list']];
const LAYERS = [['Used', 'var(--s1)'], ['Reserved, not used', 'var(--s2)'], ['Free on nodes', 'var(--idle)']];
const SHOWN = 25;

/** Whole amounts from ten up, cents below, so that a small workload does not read as free. */
export const cost = n => {
  const a = Math.abs(n);
  const text = a >= 10 || a < 0.005 ? Math.round(a).toLocaleString('en-US') : a.toFixed(2);
  return `${n < 0 && text !== '0' ? '-' : ''}$${text}`;
};
export const cpu = m => (m >= 1000 ? plural(+(m / 1000).toFixed(2), 'core') : `${Math.round(m)}m`);
const idOf = w => `${w.cluster}/${w.key}/${w.ns}/${w.name}`;
const item = w => ({ cluster: w.cluster, key: w.key, ns: w.ns, name: w.name });
const pathOf = w => objectPath(w.cluster, w.key, { metadata: { namespace: w.ns, name: w.name } });
const denyApply = (access, w) => {
  const verb = w.advice === 'idle' ? 'scale' : 'edit';
  return access.can(verb, 'workloads', { cluster: w.cluster, ns: w.ns, kind: w.kind, name: w.name }) ? undefined : whyNot(verb, { kind: w.kind, permissionGroup: 'workloads' });
};

/** The four numbers behind the page. Only what leaves the bill counts as possible savings. */
export function totals(d) {
  const known = d.clusters.filter(c => c.bill != null);
  return {
    bill: known.length ? sum(known.map(c => c.bill + c.storage)) : null,
    nodes: sum(d.clusters.map(c => c.nodesSaved)),
    unused: sum(d.unused.map(u => u.cost)),
    freed: sum(d.clusters.map(c => c.freed)),
  };
}

export function Optimize({ tab }) {
  const navigate = useNavigate();
  const [cluster, setCluster] = useState('');
  const fleet = useFleet().data;
  const shown = TABS.some(t => t[0] === tab) ? tab : 'savings';
  const priced = shown === 'savings' || shown === 'cost';
  const data = useQuery({ queryKey: ['optimize', 'overview', cluster], queryFn: () => api.get(`/optimize${query({ cluster })}`), refetchInterval: 30_000, enabled: priced });
  const View = { savings: Savings, cost: Costs, policies: Policies, changes: Changes }[shown];
  return (
    <div className="page">
      <div className="head" style={{ marginBottom: '.5rem' }}>
        <div><h1>Optimize</h1><p>What your clusters cost, what could be smaller, and the policies that make it so.</p></div><span className="sp" />
        <div className="row">
          {fleet && fleet.clusters.length > 1 && <Select label="Cluster" value={cluster} onChange={setCluster} options={[['', 'All clusters'], ...fleet.clusters.map(c => c.id)]} />}
        </div>
      </div>
      <Tabs value={shown} onChange={v => navigate(`/optimize/${v}`)} tabs={TABS} />
      {!priced ? <View cluster={cluster} /> : data.error && !data.data ? <Failed error={data.error} retry={data.refetch} /> : !data.data ? <PageSkeleton /> : (
        <>
          {data.data.clusters.filter(c => c.problem).map(c => <div key={c.id} style={{ marginBottom: '1rem' }}><Note tone="warn"><b>{c.id}</b> is missing from these numbers. {c.problem}</Note></div>)}
          <View d={data.data} />
        </>
      )}
    </div>
  );
}

/* ---------- savings ---------- */

function Savings({ d }) {
  const t = totals(d);
  const possible = t.nodes + t.unused;
  return (
    <>
      <div className="kpis" style={{ marginBottom: '1.125rem' }}>
        <Kpi label="Cost per month" value={t.bill == null ? 'Not visible' : cost(t.bill)} detail={t.bill == null ? 'Needs access to nodes' : 'Nodes and disks at today’s size'} icon="wallet" />
        <Kpi label="Possible savings" value={cost(possible)} detail={t.bill ? `${Math.round((possible / t.bill) * 100)}% of the cost per month` : 'Per month'} icon="down" tint="grn" />
        <Kpi label="Freed by right-sizing" value={cost(t.freed)} detail="Room that fewer nodes turn into savings" icon="scale" tint="amb" />
        <Kpi label="Freed so far" value={cost(d.saved)} detail="Per month, changes of the last 90 days" icon="ok" tint="sky" />
      </div>
      <Ideas d={d} />
      <Recommendations d={d} />
      {d.unused.length > 0 && <Unused list={d.unused} />}
    </>
  );
}

function Ideas({ d }) {
  const access = useAccess();
  const pools = d.clusters.flatMap(c => c.pools.filter(p => p.enoughAfter < p.nodes).map(p => ({ ...p, cluster: c.id, saves: (p.nodes - p.enoughAfter) * p.nodeCost }))).toSorted((a, b) => b.saves - a.saves);
  const sleepers = d.clusters.filter(c => c.couldSleep >= 1).toSorted((a, b) => b.couldSleep - a.couldSleep);
  if (!pools.length && !sleepers.length) return null;
  return (
    <div className="grid g2" style={{ marginBottom: '1.125rem' }}>
      {pools.length > 0 && (
        <Card icon="node" title="Node pools that could be smaller" sub="Saves money directly">
          <Table columns={[{ head: 'Pool' }, { head: 'Nodes', width: 8 }, { head: 'Saves', width: 6, right: true }]} rows={pools.slice(0, 6).map(p => ({
            key: `${p.cluster}/${p.name}`, cells: [<><b className="blk trunc">{p.name}</b><span className="dim3 trunc blk">{p.cluster}{p.type && `, ${p.type}`}</span></>, <span key="n" className="num nowrap">{p.nodes} to {p.enoughAfter}</span>, <b key="s" className="num">{cost(p.saves)}</b>],
          }))} />
          <p className="dim3" style={{ marginTop: '.75rem' }}>An estimate after right-sizing, with nodes 85% full. Lower the minimum of the pool’s autoscaler in your cloud, and keep enough nodes for each zone.</p>
        </Card>
      )}
      {sleepers.length > 0 && (
        <Card icon="moon" title="Clusters that could sleep" sub="Outside production">
          <Table columns={[{ head: 'Cluster' }, { head: 'Frees', width: 6, right: true, priority: 2 }, { width: 7.5, right: true }]} rows={sleepers.slice(0, 6).map(c => ({
            key: c.id, cells: [<><b className="blk trunc">{c.id}</b><span className="dim3 blk trunc">Awake 12 hours, Mon to Fri</span></>, <b key="s" className="num">{cost(c.couldSleep)}</b>,
              <Button key="b" className="sm" deny={denyPolicy(access, { cluster: c.id })} onClick={() => openPolicy({ cluster: c.id }, { mode: 'automatic', sleep: WORK_HOURS() })}>Set hours</Button>],
          }))} />
          <p className="dim3" style={{ marginTop: '.75rem' }}>Turns into savings when the node pool may shrink overnight.</p>
        </Card>
      )}
    </div>
  );
}

const sizeText = s => `${s.cpu ? cpu(s.cpu) : 'no CPU'}, ${s.memory ? mebibytes(s.memory) : 'no memory'}`;
const changedParts = w => w.parts.filter(p => JSON.stringify(p.now) !== JSON.stringify(p.next));
/** What a recommendation says in the table. */
export function adviceText(w) {
  if (w.advice === 'idle') return [`No work for ${Math.floor(w.hours / 24)} days`, 'Scale to zero'];
  const parts = changedParts(w);
  const p = parts[0] || w.parts[0];
  return [sizeText(p.now), `${sizeText(p.next)}${parts.length > 1 ? `, and ${parts.length - 1} more` : ''}`];
}

function useApply() {
  const refresh = useRefresh();
  return async list => {
    const { done, failed } = await api.post('/optimize/apply', { items: list.map(item) });
    refresh();
    const text = `Changed ${plural(done, 'workload')}`;
    toast(failed.length ? 'bad' : 'ok', failed.length ? `${text}. ${failed.length} failed: ${failed[0]}` : text, !failed.length);
  };
}

function Recommendations({ d }) {
  const access = useAccess();
  const apply = useApply();
  const [picked, setPicked] = useState([]);
  const [all, setAll] = useState(false);
  const rows = d.rows.filter(r => r.workload.advice);
  const page = all ? rows : rows.slice(0, SHOWN);
  const usable = page.map(r => r.workload).filter(w => !denyApply(access, w));
  const chosen = usable.filter(w => picked.includes(idOf(w)));
  const every = usable.length > 0 && chosen.length === usable.length;
  const measured = Math.max(0, ...d.clusters.map(c => c.hours));
  const run = () => confirm({
    title: `Apply ${plural(chosen.length, 'recommendation')}?`, action: 'Apply',
    body: <><div>{chosen.slice(0, 8).map(w => <span className="chip" key={idOf(w)}>{w.name}</span>)}{chosen.length > 8 && `and ${chosen.length - 8} more`}</div><p>Pods are replaced in turn. Unused deployments go to zero replicas. You can undo each one under Changes.</p></>,
    run: async () => {
      await apply(chosen);
      setPicked([]);
    },
  });
  return (
    <Card icon="scale" title="Recommendations" sub={rows.length ? plural(rows.length, 'workload') : undefined} className="opt"
      right={chosen.length > 0 && <Button className="pri sm" onClick={run}>Apply {chosen.length}</Button>}>
      {!rows.length ? (
        <Empty title={measured < 24 ? 'Still measuring' : 'Everything fits'}>{measured < 24 ? `Recommendations need 24 hours of measurements. There are ${measured} so far.` : 'No workload reserves much more than it uses.'}</Empty>
      ) : (
        <>
          {measured < 24 && <div style={{ marginBottom: '1rem' }}><Note>Still measuring. Most recommendations need 24 hours of measurements, and there are {measured} so far.</Note></div>}
          <Table
            columns={[{ width: 2.75, className: 'ck', raw: <input type="checkbox" aria-label="Select all" checked={every} onChange={() => setPicked(every ? [] : usable.map(idOf))} /> }, { head: 'Workload' }, { head: 'Now', width: 13, priority: 3 }, { head: 'Proposed', width: 15, priority: 2 }, { head: 'Frees', width: 6, right: true }]}
            rows={page.map(({ workload: w, waiting }) => {
              const [now, next] = adviceText(w);
              const deny = denyApply(access, w);
              return {
                key: idOf(w), ...rowClick(() => openRecommendation(w, waiting)), cells: [
                  <input key="c" type="checkbox" disabled={!!deny} title={deny} aria-label={`Select ${w.name}`} checked={picked.includes(idOf(w)) && !deny} onChange={e => setPicked(e.target.checked ? [...picked, idOf(w)] : picked.filter(x => x !== idOf(w)))} />,
                  <><button type="button" className="link k trunc blk" onClick={() => openRecommendation(w, waiting)}>{w.name}</button><span className="dim3 trunc blk">{w.ns}, {w.cluster}</span></>,
                  <span key="n" className="num dim">{now}</span>,
                  <><span className="num blk">{next}</span>{w.advice === 'raise' ? <Status tone="bad">Runs out of memory</Status> : w.mode === 'automatic' && <span className="dim3 trunc blk" title={waiting || undefined}>{waiting ? 'Automatic, waiting' : 'Automatic, next round'}</span>}</>,
                  <b key="s" className="num">{w.saving > 0 ? cost(w.saving) : <span className="dim3">Costs {cost(-w.saving)}</span>}</b>,
                ],
              };
            })}
          />
          {rows.length > page.length && <div style={{ padding: '.75rem 0 0' }}><Button className="sm" onClick={() => setAll(true)}>Show all {rows.length}</Button></div>}
          {d.more > 0 && <p className="dim3" style={{ marginTop: '.75rem' }}>{d.more} smaller workloads are left out. Choose one cluster to see them.</p>}
        </>
      )}
    </Card>
  );
}

const openRecommendation = (w, waiting) => openModal(<Recommendation w={w} waiting={waiting} />, { size: 'w', label: w.name });
function Recommendation({ w, waiting }) {
  const access = useAccess();
  const apply = useApply();
  const navigate = useNavigate();
  const [state, setState] = useState({});
  const run = async () => {
    setState({ busy: true });
    try {
      await apply([w]);
      closeModal();
    } catch (e) {
      setState({ error: e.message });
    }
  };
  const go = f => () => {
    closeModal();
    f();
  };
  const limits = p => p.now.cpuLimit !== p.next.cpuLimit || p.now.memoryLimit !== p.next.memoryLimit;
  return (
    <>
      <ModalHead title={w.name} sub={`${w.kind} in ${w.ns}, ${w.cluster}`} />
      <div className="mb stack">
        {w.advice === 'idle' ? <Note>It used almost no CPU for {Math.floor(w.hours / 24)} days. Scaling to zero keeps its settings, so you can bring it back at any time. Check that it does not only wait for rare requests.</Note> : (
          <Table columns={[{ head: 'Container' }, { head: 'Highest use', width: 11, priority: 2 }, { head: 'Requests now', width: 12 }, { head: 'Proposed', width: 12 }]} rows={w.parts.map(p => ({
            key: p.name, cells: [<><b className="blk trunc">{p.name}</b>{p.killed && <Status tone="bad">Killed, out of memory</Status>}</>, <span key="u" className="num">{w.hours ? `${cpu(p.cpuPeak)}, ${mebibytes(p.memoryPeak)}` : 'Not measured yet'}</span>, <span key="n" className="num">{sizeText(p.now)}</span>,
              <span key="x" className="num"><b>{sizeText(p.next)}</b>{limits(p) && <span className="dim3 blk">Memory limit {mebibytes(p.next.memoryLimit)}</span>}</span>],
          }))} />
        )}
        <Facts items={[
          ['Cost', `${cost(w.cost)} a month for ${plural(w.replicas, 'replica')}`], [w.saving >= 0 ? 'Frees' : 'Costs more', `${cost(Math.abs(w.saving))} a month`], ['Measured', `${w.hours} hours, up to 7 days`],
          ['Policy', `${MODES[w.mode][0]}${w.policy ? '' : ', because no policy covers it'}`], waiting && ['Not automatic yet', waiting],
        ]} />
        {w.blocked && !waiting && <Note tone="warn">{w.blocked}</Note>}
        {w.notes.map(n => <Note key={n}>{n}</Note>)}
        {state.error && <div role="alert"><Note tone="bad">{state.error}</Note></div>}
      </div>
      <div className="mf">
        <Button onClick={go(() => navigate(pathOf(w)))}>Open workload</Button>
        <Button onClick={go(() => openPolicy({ cluster: w.cluster, ns: w.ns, kind: w.kind, name: w.name }))}>Policy</Button>
        <Button className="pri" onClick={run} disabled={state.busy} deny={denyApply(access, w)}>{state.busy ? 'Applying' : w.advice === 'idle' ? 'Scale to zero' : 'Apply'}</Button>
      </div>
    </>
  );
}

function Unused({ list }) {
  const navigate = useNavigate();
  return (
    <div style={{ marginTop: '1.125rem' }}>
      <Card icon="disk" title="Paid for, but not used" sub={plural(list.length, 'object')}>
        <Table columns={[{ head: 'Object' }, { head: 'Why', width: 20, priority: 2 }, { head: 'Per month', width: 7, right: true }]} rows={list.slice(0, 50).map(u => ({
          key: `${u.cluster}/${u.key}/${u.ns}/${u.name}`, ...rowClick(() => navigate(pathOf(u))), cells: [<><button type="button" className="link k blk trunc" onClick={() => navigate(pathOf(u))}>{u.name}</button><span className="dim3 blk trunc">{[u.kind, u.ns, u.cluster].filter(Boolean).join(', ')}</span></>, <span key="w" className="dim">{u.why}</span>, <b key="c" className="num">{cost(u.cost)}</b>],
        }))} />
        <p className="dim3" style={{ marginTop: '.75rem' }}>Nothing here is deleted automatically. Open an object to check its data before you delete it.</p>
      </Card>
    </div>
  );
}

/* ---------- costs ---------- */

/** Adds the clusters up per day. Days on which a cluster is missing are left out, because they would look like a drop. */
export function trend(days) {
  const byDay = Map.groupBy(days, d => d.day);
  const most = Math.max(0, ...[...byDay.values()].map(v => v.length));
  return [...byDay].filter(([, v]) => v.length === most).toSorted((a, b) => a[0].localeCompare(b[0])).map(([day, v]) => [Date.parse(`${day}T12:00:00`), sum(v.map(x => x.nodes)), sum(v.map(x => x.reserved)), sum(v.map(x => x.used))]);
}

function Costs({ d }) {
  const access = useAccess();
  const t = totals(d);
  const points = trend(d.days);
  const known = d.clusters.filter(c => c.bill != null).toSorted((a, b) => b.bill - a.bill);
  const top = Math.max(1, ...d.namespaces.map(n => n.cost));
  const prices = <Button className="sm" icon="edit" deny={access.platform('settings') ? undefined : notAllowed('settings')} onClick={() => openModal(<PricesDialog prices={d.prices} types={d.instanceTypes} />, { size: 'w', label: 'Prices' })}>Prices</Button>;
  return (
    <>
      <div className="grid g21" style={{ marginBottom: '1.125rem' }}>
        <Card icon="chart" title="Cost of nodes per day" sub="Last 30 days" right={prices}>
          {points.length > 1 ? <LineChart title="Cost of nodes per day" format={cost} height={230} series={['All nodes', 'Reserved', 'Used'].map((name, i) => ({ name, color: `var(--s${[3, 2, 1][i]})`, data: points.map(p => [p[0], p[i + 1]]) }))} />
            : <Empty title="No history yet">{known.length ? 'One point is added per day.' : 'This needs access to all nodes of a cluster.'}</Empty>}
        </Card>
        <Card icon="wallet" title="Budgets" sub="Per subscription">
          {d.budgets.length ? <Bars rows={d.budgets.map(b => ({ key: b.subscription, label: b.name, value: `${cost(b.forecast)} of ${cost(b.budget)}`, percent: (b.forecast / b.budget) * 100, color: b.forecast > b.budget ? 'var(--bad)' : undefined, sub: b.forecast > b.budget ? 'over budget' : '' }))} />
            : <Empty title="No budget to compare">Set a monthly budget under Subscriptions.</Empty>}
        </Card>
      </div>
      <Card icon="cluster" title="Where the money goes" sub={t.bill == null ? undefined : `${cost(t.bill)} a month`}>
        {known.length ? (
          <>
            <div className="leg3">{LAYERS.map(([name, color]) => <span key={name}><i style={{ background: color }} />{name}</span>)}</div>
            <Table columns={[{ head: 'Cluster', width: 14 }, { head: 'Share of node cost' }, { head: 'Disks', width: 6, right: true, priority: 3 }, { head: 'Per month', width: 7, right: true }]} rows={known.map(c => {
              const unused = Math.max(0, c.reserved - c.used);
              return { key: c.id, cells: [<b key="n" className="trunc blk">{c.id}</b>, <><Stack parts={[c.used, unused, Math.max(0, c.bill - c.reserved)].map((v, i) => [Math.round(v), LAYERS[i][1], LAYERS[i][0]])} /><span className="dim3 num blk" style={{ marginTop: '.375rem' }}>{cost(c.used)} used, {cost(unused)} reserved but not used</span></>, <span key="d" className="num">{cost(c.storage)}</span>, <b key="b" className="num">{cost(c.bill + c.storage)}</b>] };
            })} />
          </>
        ) : <Empty title="The bill is not visible to you">It needs access to all nodes of a cluster. The cost of your own namespaces is below.</Empty>}
      </Card>
      <div style={{ marginTop: '1.125rem' }}>
        <Card icon="grid" title="Cost by namespace" sub="Requests of its workloads, per month">
          {d.namespaces.length ? <div className="nsb"><Bars rows={d.namespaces.slice(0, 16).map(n => ({ key: `${n.cluster}/${n.ns}`, label: n.ns, sub: n.cluster, value: cost(n.cost), percent: (n.cost / top) * 100 }))} /></div> : <Empty title="Nothing to show">No workloads you may see.</Empty>}
        </Card>
      </div>
      <p className="dim3" style={{ marginTop: '1rem' }}>Estimated from prices, not from an invoice. Discounts, network traffic and other cloud services are not included.</p>
    </>
  );
}

const RATES = [['cpu', 'CPU core, per hour'], ['memory', 'Memory GiB, per hour'], ['gpu', 'GPU, per hour'], ['storage', 'Disk GiB, per month'], ['balancer', 'Load balancer, per month']];
function PricesDialog({ prices, types }) {
  const refresh = useRefresh();
  const names = [...new Set([...types, ...Object.keys(prices.nodes)])].toSorted();
  const [v, setV] = useState(() => Object.fromEntries([...RATES.map(([k]) => [k, prices[k]]), ...names.map(n => [`node:${n}`, prices.nodes[n] ?? ''])]));
  const [state, setState] = useState({});
  const field = (key, label, required) => <label className="f" key={key}>{label}<input className="in" type="number" min="0" max="1000000" step="any" required={required} value={v[key]} onChange={e => setV({ ...v, [key]: e.target.value })} placeholder={required ? undefined : 'From its size'} /></label>;
  const save = async e => {
    e.preventDefault();
    setState({ busy: true });
    try {
      await api.put('/optimize/prices', { ...Object.fromEntries(RATES.map(([k]) => [k, Number(v[k])])), nodes: Object.fromEntries(names.filter(n => v[`node:${n}`] !== '').map(n => [n, Number(v[`node:${n}`])])) });
      closeModal();
      toast('ok', 'Prices saved', true);
      refresh();
    } catch (x) {
      setState({ error: x.message });
    }
  };
  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <ModalHead title="Prices" sub="They start as public list prices. Enter what you pay, in the currency of your budgets." />
      <div className="mb">
        {names.length > 0 && <><h3 className="ph3">Nodes, per hour</h3><div className="grid g3" style={{ gap: '0 1rem' }}>{names.map(n => field(`node:${n}`, n))}</div></>}
        <h3 className="ph3">Everything else</h3>
        <div className="grid g3" style={{ gap: '0 1rem' }}>{RATES.map(([k, label]) => field(k, label, true))}</div>
        {state.error && <div role="alert"><Note tone="bad">{state.error}</Note></div>}
      </div>
      <div className="mf"><Button onClick={closeModal}>Cancel</Button><button type="submit" className="btn pri" disabled={state.busy}>Save</button></div>
    </form>
  );
}

/* ---------- policies ---------- */

function Policies({ cluster }) {
  const access = useAccess();
  const refresh = useRefresh();
  const policies = usePolicies();
  if (policies.error && !policies.data) return <Failed error={policies.error} retry={policies.refetch} />;
  if (!policies.data) return <PageSkeleton />;
  const list = policies.data.filter(r => !cluster || r.policy.cluster === cluster).toSorted((a, b) => scopeOf(a.policy).localeCompare(scopeOf(b.policy)));
  const add = <Button icon="plus" className="pri sm" onClick={() => openPolicy({ cluster })}>New policy</Button>;
  const remove = p => confirm({
    title: 'Remove this policy?', danger: true, action: 'Remove', body: <><p>{scopeOf(p)}</p><p>The next wider policy applies instead. Workloads it put to sleep wake up. Sizes it changed stay.</p></>,
    run: async () => {
      await api.delete(`/optimize/policies/${p.id}`);
      toast('ok', 'Policy removed', true);
      refresh();
    },
  });
  return (
    <Card icon="shield" title="Policies" sub="The closest one wins: deployment, then namespace, then cluster" right={add}>
      {!list.length ? <Empty title="No policies yet">Without one, every workload gets recommendations with {START.cpuHeadroom}% CPU and {START.memoryHeadroom}% memory headroom, and nothing changes by itself.</Empty> : (
        <Table columns={[{ head: 'Applies to' }, { head: 'Mode', width: 8.5 }, { head: 'What it does', width: 24, priority: 3 }, { head: 'Changed by', width: 9, priority: 2 }, { width: 8.5, right: true }]} rows={list.map(({ policy: p, mayChange, active }) => {
          const deny = mayChange ? undefined : denyPolicy(access, p) || whyNot('edit', { kind: 'workloads', permissionGroup: 'workloads' });
          return { key: p.id, cells: [
            <><b className="blk trunc">{p.name || p.ns || p.cluster}</b><span className="dim3 blk trunc">{p.name ? `${p.kind} in ${p.ns}, ${p.cluster}` : p.ns ? `Namespace in ${p.cluster}` : 'Whole cluster'}</span></>,
            active ? <Status key="m" tone={MODES[p.rules.mode][1]}>{MODES[p.rules.mode][0]}</Status> : <span key="m" title={`${p.ownerName} no longer has the access this policy needs. Save it again to take it over.`}><Status tone="warn">Stopped</Status></span>,
            <span key="w" className="dim">{rulesText(p.rules)}</span>, <><span className="blk trunc">{p.ownerName}</span><span className="dim3">{age(p.changedAt)} ago</span></>,
            <span key="b" className="row nw" style={{ justifyContent: 'flex-end' }}><Button className="sm ghost ic" icon="edit" title="Edit policy" aria-label={`Edit policy for ${scopeOf(p)}`} deny={deny} onClick={() => openPolicy(p)} /><Button className="sm ghost ic" icon="trash" title="Remove policy" aria-label={`Remove policy for ${scopeOf(p)}`} deny={deny} onClick={() => remove(p)} /></span>,
          ] };
        })} />
      )}
    </Card>
  );
}

/* ---------- changes ---------- */

const STATES = { checking: ['info', 'Watching'], kept: ['ok', 'Kept'], undone: ['warn', 'Taken back'], failed: ['bad', 'Failed'], asleep: ['idle', 'Asleep'], awake: ['ok', 'Awake'] };
export function changeText(r) {
  if (r.type === 'sleep') return r.state === 'awake' ? 'Slept and woke up' : `Asleep, ${plural(r.before.replicas, 'replica')} before`;
  if (r.type === 'idle') return `${plural(r.before.replicas, 'replica')} to 0`;
  const names = Object.keys(r.after);
  return names.length ? `${sizeText(r.before[names[0]])} to ${sizeText(r.after[names[0]])}${names.length > 1 ? `, and ${names.length - 1} more` : ''}` : 'Nothing';
}

function Changes({ cluster }) {
  const access = useAccess();
  const refresh = useRefresh();
  const data = useQuery({ queryKey: ['optimize', 'changes'], queryFn: () => api.get('/optimize/changes'), refetchInterval: 10_000 });
  if (data.error && !data.data) return <Failed error={data.error} retry={data.refetch} />;
  if (!data.data) return <PageSkeleton />;
  const list = data.data.filter(r => !cluster || r.cluster === cluster);
  const undo = r => confirm({
    title: `Undo the change to ${r.name}?`, action: 'Undo', body: <p>{r.type === 'requests' ? 'The old requests and limits come back and pods are replaced in turn.' : `It goes back to ${plural(r.before.replicas, 'replica')}.`} Policies leave it alone for 7 days.</p>,
    run: async () => {
      await api.post(`/optimize/changes/${r.id}/undo`);
      toast('ok', `${r.name} is back to its old size`, true);
      refresh();
    },
  });
  return (
    <Card icon="list" title="Changes" sub="Last 90 days, by people and policies">
      {!list.length ? <Empty title="No changes yet">Applied recommendations and automatic changes appear here.</Empty> : (
        <Table columns={[{ head: 'Workload' }, { head: 'Change', width: 21, priority: 3 }, { head: 'Result', width: 8 }, { head: 'By', width: 10, priority: 2 }, { width: 5.5, right: true }]} rows={list.map(r => {
          const deny = denyApply(access, { ...r, advice: r.type });
          return { key: r.id, cells: [
            <><a className="k blk trunc" href={`#${pathOf(r)}`}>{r.name}</a><span className="dim3 blk trunc">{r.ns}, {r.cluster}</span></>, <><span className="num blk">{changeText(r)}</span>{r.note && <span className="dim3 blk">{r.note}</span>}</>,
            <Status key="s" tone={STATES[r.state][0]}>{STATES[r.state][1]}</Status>, <><span className="blk trunc">{r.automatic ? 'Policy' : r.by}</span><span className="dim3" title={stamp(r.at)}>{age(r.at)} ago</span></>,
            r.type !== 'sleep' && ['checking', 'kept'].includes(r.state) ? <Button key="u" className="sm" deny={deny} onClick={() => undo(r)}>Undo</Button> : null,
          ] };
        })} />
      )}
    </Card>
  );
}
