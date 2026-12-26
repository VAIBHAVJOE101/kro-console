import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { rows, useCluster, useFleet, useList, useUsage } from '../api/hooks.js';
import { Meter, Pips, Stack, ToneStack, Trend, Use } from '../components/charts.jsx';
import { Icon } from '../components/Icon.jsx';
import { Button, Empty, Failed, PageSkeleton, rowClick, RowsSkeleton, Search, Select, Status, Table, Tile } from '../components/ui.jsx';
import { useActions } from '../lib/actions.jsx';
import { age, mebibytes, plural, plurals, sum } from '../lib/format.js';
import { cpuRequest, eventTime, kindIcon, kindTint, memoryLimit, poolOf, readyOf, tally, TONES, uidOf } from '../lib/kinds.js';
import { view } from '../lib/store.js';

const PAGE = 100;
const START = { search: '', sort: 'Age', dir: 1, issues: false, shown: PAGE, selected: [] };
const WIDTHS = { Restarts: 6.5, CPU: 9.5, Memory: 10, Ready: 10.5, Images: 11.5, Type: 9.25, Version: 7.5, Count: 5.5, Keys: 5.5, Scope: 8.75, 'Expires in': 7.25, Sync: 9.25 };
const HEADS = { Images: 'Version', Ready: 'Replicas' };
const LEFT = ['CPU', 'Memory', 'Ready']; // drawn as bars, so not right aligned
const collator = new Intl.Collator('en', { numeric: true });
const idOf = o => `${o.metadata.namespace || ''}/${o.metadata.name}`;
const isIssue = kind => o => ['bad', 'warn'].includes(kind.status(o)[0]);

function sortValue(kind, column, o, usage) {
  if (column === 'Name') return kind.kind === 'Event' ? o.message : o.metadata.name;
  if (column === 'Status') return kind.status(o)[1];
  if (column === 'Age') return -new Date(kind.kind === 'Event' ? eventTime(o) : o.metadata.creationTimestamp);
  const found = kind.columns.find(c => c.label === column);
  if (!found) return '';
  const v = found.value(o, usage);
  return found.number ? parseFloat(v) || 0 : v;
}
/** Filters and sorts what is on screen. Exported for tests. */
export function select(kind, objects, { search, sort, dir, issues }, namespace, usageOf = () => undefined) {
  const q = search.trim().toLowerCase();
  const text = o => `${o.metadata.name} ${o.metadata.namespace || ''} ${Object.entries(o.metadata.labels || {}).map(l => l.join('=')).join(' ')} ${o.message || ''}`.toLowerCase();
  return objects
    .filter(o => (!namespace || !kind.namespaced || o.metadata.namespace === namespace) && (!q || text(o).includes(q)) && (!issues || !kind.status || isIssue(kind)(o)))
    .map(o => [sortValue(kind, sort, o, usageOf(o)), o])
    .toSorted(([a, x], [b, y]) => ((typeof a === 'number' ? a - b : collator.compare(a, b)) || collator.compare(x.metadata.name, y.metadata.name)) * dir)
    .map(p => p[1]);
}

export function Explorer({ cluster, kindKey, selected }) {
  const detail = useCluster(cluster);
  const kind = detail.data?.kind(kindKey);
  if (detail.error && !detail.data) return <Failed error={detail.error} retry={detail.refetch} />;
  if (!detail.data) return <PageSkeleton />;
  if (!kind) return <div className="page"><Empty title="This kind is not on this cluster" action={<a className="btn" href={`#/c/${cluster}/api`}>See API resources</a>}>Its definition may have been deleted, or your roles do not include it.</Empty></div>;
  return <Objects cluster={cluster} kind={kind} namespaces={detail.data.namespaces} selected={selected} />;
}

function Objects({ cluster, kind, namespaces, selected }) {
  const key = `${cluster}/${kind.key}`;
  const state = view.use(s => s.explorer[key]) || START;
  const set = change => view.set(s => ({ explorer: { ...s.explorer, [key]: { ...START, ...s.explorer[key], ...change } } }));
  const namespace = view.use(s => s.namespace[cluster]) || '';
  const setNamespace = ns => view.set(s => ({ namespace: { ...s.namespace, [cluster]: ns } }));
  const navigate = useNavigate();
  const list = useList(cluster, kind.key);
  const objects = rows(list);
  const measured = kind.kind === 'Pod' || kind.node;
  const usage = useUsage(measured ? cluster : '').data;
  const actions = useActions(cluster);
  const usageOf = useMemo(() => o => (kind.node ? usage?.nodes[o.metadata.name] : usage?.pods[idOf(o)]), [kind.node, usage]);
  const shown = useMemo(() => select(kind, objects, state, namespace, usageOf), [kind, objects, state, namespace, usageOf]);
  const page = shown.slice(0, state.shown);
  const picked = shown.filter(o => state.selected.includes(idOf(o)));
  const issues = kind.status ? objects.filter(isIssue(kind)).length : 0;
  const filtered = state.search || (namespace && kind.namespaced) || state.issues;
  const allPicked = page.length > 0 && page.every(o => state.selected.includes(idOf(o)));
  const clear = () => set({ selected: [] });
  const open = o => navigate(`/c/${cluster}/r/${kind.key}/${o.metadata.namespace || '-'}/${encodeURIComponent(o.metadata.name)}`);

  const sorter = (column, text = column) => (
    <button type="button" onClick={() => set(state.sort === column ? { dir: -state.dir } : { sort: column, dir: 1 })} aria-label={`Sort by ${text}`}>{text}{state.sort === column && <Icon name={state.dir > 0 ? 'down' : 'up'} />}</button>
  );
  const sorted = column => (state.sort === column ? (state.dir > 0 ? 'ascending' : 'descending') : undefined);
  const columns = [
    ...(kind.editable ? [{ width: 2.75, className: 'ck', priority: 2, raw: <input type="checkbox" aria-label="Select all" checked={allPicked} onChange={() => set({ selected: allPicked ? [] : page.map(idOf) })} /> }] : []),
    { raw: sorter('Name', kind.kind === 'Event' ? 'Message' : 'Name'), sort: sorted('Name') },
    ...(kind.status ? [{ width: 11, raw: sorter('Status'), sort: sorted('Status') }] : []),
    ...kind.list.map((c, i) => ({ width: WIDTHS[c.label] || (c.number ? 7.5 : 12.5), right: c.number && !LEFT.includes(c.label), priority: i ? 3 : 2, raw: sorter(c.label, HEADS[c.label]), sort: sorted(c.label) })),
    { width: 4.75, right: true, priority: 2, raw: sorter('Age'), sort: sorted('Age') },
    { width: 3, className: 'act' },
  ];
  const quick = o => {
    const buttons = [
      kind.logs && ['logs', 'Logs', () => actions.logs(kind, o), 'logs'], kind.exec && ['term', 'Shell', () => actions.shell(o), 'exec'], kind.editable && ['edit', 'Edit YAML', () => actions.edit(kind, o), 'edit'],
    ].filter(b => b && !actions.deny(b[3], kind, o));
    return buttons.length > 0 && <span className="qa">{buttons.map(([icon, label, run]) => <button type="button" className="btn ic sm" key={label} onClick={run} title={label} aria-label={`${label}: ${o.metadata.name}`}><Icon name={icon} /></button>)}</span>;
  };
  const row = o => {
    const name = kind.kind === 'Event' ? o.message : o.metadata.name;
    const sub = kind.kind === 'Event' ? `${o.involvedObject.kind}/${o.involvedObject.name}` : kind.node ? `${poolOf(o)} pool` : o.metadata.namespace;
    return {
      key: uidOf(o),
      className: selected === idOf(o) ? 'on' : undefined,
      ...rowClick(() => open(o)),
      cells: [
        ...(kind.editable ? [<input type="checkbox" checked={state.selected.includes(idOf(o))} aria-label={`Select ${o.metadata.name}`} onChange={e => set({ selected: e.target.checked ? [...state.selected, idOf(o)] : state.selected.filter(s => s !== idOf(o)) })} />] : []),
        <div className="row nw" style={{ gap: '.75rem' }}><Tile icon={kindIcon(kind)} tint={kindTint(kind)} className="sm" /><div className="sp"><button type="button" className="name" onClick={() => open(o)} title={name}>{name}</button>{sub && <div className="dim3 trunc subl">{sub}</div>}</div></div>,
        ...(kind.status ? [<Status tone={kind.status(o)[0]}>{kind.status(o)[1]}</Status>] : []),
        ...kind.list.map(c => <Cell kind={kind} column={c} o={o} usage={usageOf(o)} />),
        <span className="dim">{age(kind.kind === 'Event' ? eventTime(o) : o.metadata.creationTimestamp)}</span>,
        <>{quick(o)}<button type="button" className="btn ghost ic sm" aria-haspopup="menu" aria-label={`Actions for ${o.metadata.name}`} onClick={e => actions.menu(e.currentTarget, kind, o)}><Icon name="dots" /></button></>,
      ],
    };
  };
  return (
    <div className="ex">
      <div className="exh">
        <div>
          <div className="crumb"><a href={`#/c/${cluster}`}>{cluster}</a><span>/</span><span>{kind.category === 'Definitions' ? 'Custom resources' : kind.category}</span></div>
          <div className="row"><h1>{plurals(kind.kind)}</h1><span className="pill num">{shown.length === objects.length ? objects.length : `${shown.length} of ${objects.length}`}</span>{kind.key.includes('.') && <span className="mono dim3">{kind.group}/{kind.version}</span>}</div>
        </div>
        {issues > 0 && <button type="button" className={`btn ${state.issues ? 'on' : ''}`} aria-pressed={state.issues} onClick={() => set({ issues: !state.issues })}><Icon name="warn" />{plural(issues, 'issue')}</button>}
        {kind.namespaced && <Select value={namespaces.includes(namespace) ? namespace : ''} onChange={setNamespace} label="Namespace" options={[['', 'All namespaces'], ...namespaces]} />}
        <Search value={state.search} onChange={v => set({ search: v, shown: PAGE })} placeholder="Filter by name or label" />
        {kind.editable && !kind.node && <Button icon="plus" className="pri" onClick={() => actions.create(kind)} deny={actions.denyCreate(kind, namespaces)}>Create</Button>}
      </div>
      <div>
        {kind.status && objects.length > 0 && <Strip cluster={cluster} kind={kind} objects={objects} usage={usage} />}
        {picked.length > 0 && <div className="bulk"><b>{picked.length} selected</b><span className="sp" />{kind.restart && <Button icon="restart" className="sm" onClick={() => actions.restartMany(kind, picked, clear)}>Restart</Button>}<Button icon="trash" className="sm bad" onClick={() => actions.removeMany(kind, picked, clear)}>Delete</Button><Button className="sm ghost" onClick={clear}>Clear</Button></div>}
      </div>
      <div className="xt">
        {list.isLoading ? <RowsSkeleton /> : list.error && !list.data ? <Failed error={list.error} retry={list.refetch} /> : !shown.length ? (
          <Empty title={filtered ? 'Nothing matches these filters' : `No ${plurals(kind.kind).toLowerCase()} here`} action={filtered && <Button onClick={() => { set(START); setNamespace(''); }}>Clear filters</Button>}>{filtered ? 'Clear the filter or choose another namespace.' : 'Objects you may see appear here as soon as they are created.'}</Empty>
        ) : (
          <><Table columns={columns} rows={page.map(row)} />{shown.length > page.length && <div style={{ padding: '.875rem 1.5rem' }}><Button onClick={() => set({ shown: state.shown + PAGE })}>Show {Math.min(PAGE, shown.length - page.length)} more</Button></div>}</>
        )}
      </div>
    </div>
  );
}

function Cell({ kind, column, o, usage }) {
  const { label } = column;
  if (label === 'CPU' || label === 'Memory') {
    if (!usage) return <span className="dim3">No metrics</span>;
    if (kind.node) return <Meter value={label === 'CPU' ? usage.cpu : usage.mem} />;
    const limit = label === 'CPU' ? cpuRequest(o) : memoryLimit(o);
    const text = label === 'CPU' ? `${Math.round(usage.cpu)}m` : mebibytes(usage.mem);
    if (!limit) return <span className="num">{text}</span>;
    // Going over a CPU request is normal, so its bar never turns red. Reaching a memory limit kills the container.
    const percent = label === 'CPU' ? Math.min(74, (usage.cpu / limit) * 50) : (usage.mem / limit) * 100;
    return <Use text={text} percent={percent} title={label === 'CPU' ? `${text} used, ${Math.round(limit)}m requested` : `${text} of ${mebibytes(limit)} limit`} />;
  }
  if (label === 'Ready') return <Pips ready={readyOf(o)[0]} total={readyOf(o)[1]} />;
  const value = column.value(o);
  if (label === 'Images') {
    const first = String(value).split(', ')[0];
    return <span className="chip trunc" title={value}>{first.split(':').slice(1).join(':') || first}</span>;
  }
  if (label === 'Restarts') return value > 5 ? <span className="pill bad num">{value}</span> : <span className="dim">{value}</span>;
  if (label === 'Sync') return <Status tone={value === 'OutOfSync' ? 'warn' : value === 'Synced' ? 'ok' : 'idle'}>{value}</Status>;
  if (label === 'Type' || label === 'Scope') return <span className="pill">{value}</span>;
  return <span className="trunc blk" title={value}>{value}</span>;
}

const Box = ({ label, value, children }) => <div className="xc"><div className="row nw"><span className="dim">{label}</span><span className="sp" /><b className="num">{value}</b></div>{children}</div>;
function Strip({ cluster, kind, objects, usage }) {
  const fleet = useFleet().data?.clusters.find(c => c.id === cluster);
  const tones = tally(kind, objects);
  const names = kind.kind === 'Event' ? { warn: 'Warning', idle: 'Normal' } : {};
  const boxes = [];
  if (kind.kind === 'Pod' && usage) {
    const used = Object.values(usage.pods);
    const limit = sum(objects.map(memoryLimit));
    const mem = sum(used.map(u => u.mem));
    const request = sum(objects.map(cpuRequest));
    const cpu = sum(used.map(u => u.cpu));
    boxes.push(<Box key="c" label="CPU in use" value={`${(cpu / 1000).toFixed(1)} cores`}><Stack parts={[[Math.round(cpu), 'var(--s1)', 'millicores used'], [Math.max(0, Math.round(request - cpu)), 'var(--zone2)', 'more requested']]} /></Box>);
    boxes.push(<Box key="m" label="Memory in use" value={mebibytes(mem)}><Stack parts={[[Math.round(mem), 'var(--vio)', 'MiB used'], [Math.max(0, Math.round(limit - mem)), 'var(--zone2)', 'MiB left to the limits']]} /></Box>);
  } else if (kind.node && fleet?.now.cpu != null) {
    boxes.push(<Box key="c" label="Average CPU" value={`${Math.round(fleet.now.cpu)}%`}><Trend data={fleet.trend.cpu} /></Box>, <Box key="m" label="Average memory" value={`${Math.round(fleet.now.mem ?? 0)}%`}><Trend data={fleet.trend.mem} color="var(--vio)" /></Box>);
  } else if (kind.workload) {
    const [a, b] = [0, 1].map(i => sum(objects.map(o => readyOf(o)[i])));
    const spaces = Object.entries(Object.groupBy(objects, o => o.metadata.namespace)).map(([n, l]) => [n, l.length]).toSorted((x, y) => y[1] - x[1]);
    const rest = sum(spaces.slice(7).map(s => s[1]));
    boxes.push(<Box key="r" label="Replicas ready" value={`${a} of ${b}`}><Stack parts={[[a, 'var(--ok)', 'ready'], [Math.max(0, b - a), 'var(--bad)', 'not ready']]} /></Box>);
    boxes.push(<Box key="n" label="Namespaces" value={spaces.length}><Stack parts={[...spaces.slice(0, 7).map(([n, v], i) => [v, `var(--s${i + 1})`, `in ${n}`]), [rest, 'var(--idle)', 'in other namespaces']]} /></Box>);
  }
  return (
    <div className="xs">
      <div className="xc w"><div className="row nw"><b>Status</b><span className="sp" /><span className="num dim3">{objects.length}</span></div><ToneStack counts={tones} /><div className="lg">{Object.keys(tones).filter(t => tones[t]).map(t => { const n = names[t] || TONES[t].name; return <span key={t}><i style={{ background: TONES[t].color }} />{n[0].toUpperCase() + n.slice(1)} <b className="num">{tones[t]}</b></span>; })}</div></div>
      {boxes}
    </div>
  );
}
