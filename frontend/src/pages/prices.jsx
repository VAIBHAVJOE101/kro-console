import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api/client.js';
import { useRefresh } from '../api/hooks.js';
import { toast } from '../components/overlay.jsx';
import { Card, Empty, Failed, Note, PageSkeleton, Select, Table } from '../components/ui.jsx';
import { cost, plural, symbol } from '../lib/format.js';
import { Toggle } from './policy.jsx';

const HOURS = 730;
const COMMON = ['USD', 'EUR', 'GBP', 'INR', 'AED', 'AUD', 'CAD', 'CHF', 'JPY', 'SGD'];
const names = new Intl.DisplayNames(['en'], { type: 'currency' });
const currencies = () => {
  const all = Intl.supportedValuesOf('currency');
  return [...COMMON, ...all.filter(c => !COMMON.includes(c))].map(c => [c, `${c}, ${names.of(c)}`]);
};
const RATES = [['cpu', 'CPU core, per hour'], ['memory', 'Memory GiB, per hour'], ['gpu', 'GPU, per hour'], ['storage', 'Disk GiB, per month'], ['balancer', 'Load balancer, per month']];
const SOURCES = { pool: 'Its own price', type: 'Price of its type', size: 'Estimated from its size' };
const short = n => String(+n.toPrecision(4));

export function Costs() {
  const data = useQuery({ queryKey: ['optimize', 'prices'], queryFn: () => api.get('/optimize/prices') });
  if (data.error && !data.data) return <Failed error={data.error} retry={data.refetch} />;
  if (!data.data) return <PageSkeleton />;
  const { prices } = data.data;
  return (
    <div className="stack" style={{ gap: '1.125rem' }}>
      <Currency key={prices.currency} now={prices.currency} />
      <Prices key={JSON.stringify(prices)} {...data.data} />
    </div>
  );
}

function Currency({ now }) {
  const refresh = useRefresh();
  const [next, setNext] = useState(now);
  const [rate, setRate] = useState('');
  const [budgets, setBudgets] = useState(true);
  const [state, setState] = useState({});
  const save = async e => {
    e.preventDefault();
    setState({ busy: true });
    try {
      await api.post('/optimize/currency', { currency: next, rate: Number(rate), budgets });
      toast('ok', `Amounts are now in ${next}`, true);
      refresh();
    } catch (x) {
      setState({ error: x.message });
    }
  };
  return (
    <Card icon="wallet" title="Currency" sub="For prices, costs and budgets">
      <form onSubmit={save}>
        <div className="grid g2" style={{ gap: '0 1rem', maxWidth: '44rem' }}>
          <label className="f">Currency<Select label="Currency" value={next} onChange={setNext} options={currencies()} /></label>
          {next !== now && <label className="f">1 {now} in {next}<input className="in" type="number" min="0.000001" max="1000000" step="any" required value={rate} onChange={e => setRate(e.target.value)} /><small>Enter 1 if your numbers are already in {next}.</small></label>}
        </div>
        {next !== now && (
          <>
            <div style={{ maxWidth: '44rem' }}><Toggle on={budgets} onChange={setBudgets} label="Convert budgets too" detail="Turn this off if you entered them in the new currency" /></div>
            <p className="dim3" style={{ margin: '0 0 1rem' }}>Prices, cost history and savings are converted once with this rate. It is not updated later.</p>
            <button type="submit" className="btn pri" disabled={state.busy}>{state.busy ? 'Converting' : `Change to ${next}`}</button>
          </>
        )}
        {state.error && <div role="alert" style={{ marginTop: '1rem' }}><Note tone="bad">{state.error}</Note></div>}
      </form>
    </Card>
  );
}

const text = map => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, String(v)]));
const numbers = map => Object.fromEntries(Object.entries(map).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)]));

function Prices({ prices, pools, silent }) {
  const refresh = useRefresh();
  const [start] = useState(() => ({ rates: text(Object.fromEntries([...RATES.map(r => r[0]), 'discount', 'spotDiscount'].map(k => [k, prices[k]]))), nodes: text(prices.nodes), pools: text(prices.pools) }));
  const [v, setV] = useState(start);
  const [state, setState] = useState({});
  const unit = symbol(prices.currency);
  const set = (group, key) => e => setV({ ...v, [group]: { ...v[group], [key]: e.target.value } });
  const field = (group, key, props) => <input className="in" type="number" min="0" max="1000000000" step="any" value={v[group][key] ?? ''} onChange={set(group, key)} {...props} />;
  const types = Map.groupBy(pools.flatMap(p => p.type.split(', ').filter(Boolean).map(type => ({ type, nodes: p.nodes }))), t => t.type);
  Object.keys(prices.nodes).forEach(t => types.has(t) || types.set(t, []));
  const save = async e => {
    e.preventDefault();
    setState({ busy: true });
    try {
      await api.post('/optimize/prices', { ...numbers(v.rates), nodes: numbers(v.nodes), pools: numbers(v.pools), currency: prices.currency });
      toast('ok', 'Prices saved', true);
      setState({});
      refresh();
    } catch (x) {
      setState({ error: x.message });
    }
  };
  return (
    <form onSubmit={save} className="stack" style={{ gap: '1.125rem' }}>
      <Card icon="node" title="Node pools" sub={`${unit} per node and hour`}>
        {silent.length > 0 && <div style={{ marginBottom: '1rem' }}><Note tone="warn">{silent.join(', ')} did not answer, so {silent.length === 1 ? 'its' : 'their'} pools are missing here. Saved prices are kept.</Note></div>}
        {pools.length ? (
          <Table columns={[{ head: 'Pool' }, { head: 'Type', width: 13, priority: 3 }, { head: 'Now', width: 15, priority: 2 }, { head: 'Your price', width: 9 }]} rows={pools.map(p => {
            const key = `${p.cluster}/${p.name}`;
            return { key, cells: [
              <><b className="blk trunc">{p.name}</b><span className="dim3 blk trunc">{p.cluster}, {plural(p.nodes, 'node')}</span></>,
              <><span className="blk trunc">{p.type || 'Unknown'}</span><span className="dim3">{p.spot ? 'Spot' : 'Regular'}</span></>,
              <><span className="num blk">{unit}{short(p.hourly)}, {cost(p.hourly * p.nodes * HOURS)} a month</span><span className="dim3">{SOURCES[p.priced]}</span></>,
              field('pools', key, { placeholder: 'Not set', 'aria-label': `Price for ${p.name} on ${p.cluster}` }),
            ] };
          })} />
        ) : <Empty title="No node pools yet">They appear once a cluster is connected.</Empty>}
        <p className="dim3" style={{ marginTop: '.75rem' }}>A pool’s own price wins, and no discount is taken off it. Empty pools use the price of their node type, then an estimate from CPU and memory.</p>
      </Card>
      <div className="grid g2">
        <Card icon="cluster" title="Node types" sub={`${unit} per node and hour`}>
          {types.size ? <Table columns={[{ head: 'Type' }, { head: 'Your price', width: 9 }]} rows={[...types].toSorted((a, b) => a[0].localeCompare(b[0])).map(([type, list]) => ({
            key: type, cells: [<><b className="blk trunc">{type}</b><span className="dim3">{plural(list.reduce((n, t) => n + t.nodes, 0), 'node')}</span></>, field('nodes', type, { placeholder: 'Not set', 'aria-label': `Price for ${type}` })],
          }))} /> : <Empty title="No node types yet">They are read from the nodes.</Empty>}
        </Card>
        <Card icon="conf" title="Everything else" sub={prices.currency}>
          <div className="grid g2" style={{ gap: '0 1rem' }}>
            {RATES.map(([k, label]) => <label className="f" key={k}>{label}{field('rates', k, { required: true })}</label>)}
          </div>
          <h3 className="ph3">Discounts on nodes</h3>
          <div className="grid g2" style={{ gap: '0 1rem' }}>
            <label className="f">Regular nodes, percent{field('rates', 'discount', { required: true, max: 100 })}<small>From reservations or savings plans.</small></label>
            <label className="f">Spot nodes, percent{field('rates', 'spotDiscount', { required: true, max: 100 })}<small>Taken off the type’s price for spot pools.</small></label>
          </div>
        </Card>
      </div>
      {state.error && <div role="alert"><Note tone="bad">{state.error}</Note></div>}
      <div className="row"><button type="submit" className="btn pri" disabled={state.busy || JSON.stringify(v) === JSON.stringify(start)}>{state.busy ? 'Saving' : 'Save prices'}</button></div>
    </form>
  );
}
