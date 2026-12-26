import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, query } from '../api/client.js';
import { rows, useAccess, useAudit, useAuditSummary, useFleet } from '../api/hooks.js';
import { Stack } from '../components/charts.jsx';
import { Icon } from '../components/Icon.jsx';
import { toast } from '../components/overlay.jsx';
import { Avatar, Button, Card, Diff, Empty, Facts, Failed, Kpi, PageSkeleton, rowClick, RowsSkeleton, Search, Segments, Select, Table, Tile } from '../components/ui.jsx';
import { clock, DAY, dayAndTime, HOUR, plural, stamp } from '../lib/format.js';
import { view } from '../lib/store.js';
import { notAllowed } from '../lib/access.js';

const TYPES = { change: ['Change', 'edit', 'ind'], read: ['Read', 'eye', 'gry'], session: ['Session', 'term', 'sky'], access: ['Access', 'key', 'vio'], auth: ['Sign-in', 'user', 'grn'] };
const CLEAR = { q: '', user: '', cluster: '', type: '', result: '' };
const PAGE = 60;
const Result = ({ value }) => <span className={`pill ${value === 'Success' ? 'ok' : 'bad'}`}>{value}</span>;

export function Audit() {
  const navigate = useNavigate();
  const access = useAccess();
  const clusters = useFleet().data?.clusters || [];
  const filter = { range: DAY, ...CLEAR, ...view.use(s => s.audit) };
  const set = change => view.set(s => ({ audit: { ...s.audit, ...change } }));
  const [text, setText] = useState(filter.q);
  const [limit, setLimit] = useState(PAGE);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    const wait = setTimeout(() => set({ q: text.trim() }), 250);
    return () => clearTimeout(wait);
  }, [text]);
  const list = useAudit(filter, limit);
  const summary = useAuditSummary(filter);
  if (!summary.data) return summary.error ? <Failed error={summary.error} retry={summary.refetch} /> : <PageSkeleton />;
  const { everyone, total, changes, denied, people, types, bars, names } = summary.data;
  const filtered = Object.keys(CLEAR).some(k => filter[k]);
  const top = Math.max(1, ...bars.map(b => b.succeeded + b.denied));
  const label = t => (filter.range > 2 * DAY ? dayAndTime(t) : clock(t));
  const height = n => `${(Math.max(4, (n / top) * 112) / 16).toFixed(2)}rem`;
  const entries = rows(list);
  const verify = async () => {
    setChecking(true);
    try {
      const r = await api.post('/audit/verify');
      if (r.broken.length) toast('bad', `Entry ${r.broken[0]} does not match its hash. The log was changed outside the console.`);
      else toast('ok', `${plural(r.entries, 'entry', 'entries')} checked. The chain is intact.`);
    } catch (e) {
      toast('bad', e.message);
    }
    setChecking(false);
  };
  return (
    <div className="page">
      <div className="head">
        <div><h1>Audit log</h1><p>{everyone ? 'Every sign-in, read, session and change, including attempts that were denied. Each entry is chained to the one before it.' : 'You can see your own activity. Reading everyone’s needs “Read the audit log”.'}</p></div><span className="sp" />
        <Button icon="shield" onClick={verify} disabled={checking} deny={!access.platform('audit') && notAllowed('audit')}>{checking ? 'Checking' : 'Verify integrity'}</Button>
        <a className="btn" href={`/api/audit/export${query(filter)}`} download><Icon name="dl" />Export CSV</a>
      </div>
      <div className="row" style={{ marginBottom: '.875rem' }}>
        <Search value={text} onChange={setText} placeholder="Search action, person or object" /><Segments value={filter.range} onChange={v => set({ range: v })} options={[[HOUR, '1 hour'], [DAY, '24 hours'], [7 * DAY, '7 days']]} label="Time range" />
        {everyone && <Select value={filter.user} onChange={v => set({ user: v })} label="Person" options={[['', 'Everyone'], ...names.map(n => [n.id, n.name])]} />}
        <Select value={filter.cluster} onChange={v => set({ cluster: v })} label="Cluster" options={[['', 'All clusters'], ...clusters.map(c => c.id)]} />
        <Select value={filter.type} onChange={v => set({ type: v })} label="Type" options={[['', 'All types'], ...Object.entries(TYPES).map(([k, t]) => [k, t[0]])]} />
        <Select value={filter.result} onChange={v => set({ result: v })} label="Result" options={[['', 'Any result'], 'Success', 'Denied']} />
        {filtered && <Button className="ghost" onClick={() => { setText(''); set(CLEAR); }}>Clear</Button>}
      </div>
      <div className="kpis" style={{ marginBottom: '1.125rem' }}>
        <Kpi label="Events" value={total.toLocaleString('en-US')} detail="In this view" icon="list"><Stack parts={Object.entries(TYPES).map(([k, t], i) => [types[k] || 0, `var(--s${i + 1})`, t[0].toLowerCase()])} /></Kpi>
        <Kpi label="Changes" value={changes} detail="To resources and access" icon="edit" tint="vio" /><Kpi label="Denied" value={denied} detail="Attempts without a grant" icon="shield" tint="red" /><Kpi label="People active" value={people} detail="Including services" icon="user" tint="grn" />
      </div>
      <div className="stack">
        <Card icon="chart" title="Activity" sub={plural(total, 'event')}>
          <div className="lg"><span><i style={{ background: 'var(--s1)' }} />Success</span><span><i style={{ background: 'var(--s2)' }} />Denied</span></div>
          <div role="img" aria-label="Events over time" className="hist-b">{bars.map(b => <div key={b.from} title={`${label(b.from)}: ${b.succeeded} succeeded, ${b.denied} denied`}>{b.denied > 0 && <i className="d" style={{ height: height(b.denied) }} />}{b.succeeded > 0 && <i className="s" style={{ height: height(b.succeeded) }} />}</div>)}</div>
          <div className="row nw dim3" style={{ marginTop: '.25rem' }}><span>{label(bars[0].from)}</span><span className="sp" /><span>Now</span></div>
        </Card>
        {list.isPending ? <RowsSkeleton /> : !entries.length ? <Empty title="No events match">Widen the time range or clear a filter.</Empty> : (
          <div className="card"><div className="cb">
            <Table columns={[{ head: 'Action' }, { head: 'Person', width: 13, priority: 2 }, { head: 'Where', width: 16.25, priority: 3 }, { head: 'Result', width: 7 }, { head: 'Time', width: 9.5, right: true, priority: 2 }]}
              rows={entries.map(({ id, event: e }) => {
                const [type, icon, tint] = TYPES[e.type] || ['Other', 'list', 'gry'];
                const go = () => navigate(`/audit/${id}`);
                return { key: id, ...rowClick(go), cells: [
                  <div className="row nw" style={{ gap: '.75rem' }}><Tile icon={icon} tint={tint} className="sm" /><div className="sp"><button type="button" className="name" title={e.action} onClick={go}>{e.action}</button><div className="dim3 trunc subl">{e.name || type}</div></div></div>,
                  <div className="row nw"><Avatar person={{ id: e.userId, name: e.who }} /><div className="sp"><span className="trunc blk">{e.who}</span>{e.actor && <div className="dim3 trunc">by {e.actor}</div>}</div></div>,
                  e.cluster ? <><span className="trunc blk">{e.cluster}</span>{e.namespace && <div className="dim3 trunc subl">{e.namespace}</div>}</> : <span className="dim3">Platform</span>, <Result value={e.result} />, <span className="dim nowrap">{stamp(e.at)}</span>,
                ] };
              })} />
            {entries.length >= limit && <div style={{ padding: '.75rem .875rem' }}><Button onClick={() => setLimit(limit + PAGE)}>Show more</Button></div>}
          </div></div>
        )}
      </div>
    </div>
  );
}

export function AuditDetails({ id, close }) {
  const entry = useQuery({ queryKey: ['audit-entry', id], queryFn: () => api.get(`/audit/${encodeURIComponent(id)}`), staleTime: Infinity });
  if (entry.error) return <div className="db"><Failed error={entry.error} /><div style={{ textAlign: 'center' }}><Button onClick={close}>Close</Button></div></div>;
  if (!entry.data) return <PageSkeleton />;
  const { event: e, hash, previousHash } = entry.data;
  const { before, after, ...raw } = e;
  return (
    <>
      <div className="dh" style={{ paddingBottom: '.875rem' }}><div className="row nw" style={{ alignItems: 'flex-start' }}><div className="sp"><div className="dim3">{TYPES[e.type]?.[0]}, entry {id}</div><h2>{e.action}</h2></div><Button className="ghost ic sm" icon="x" onClick={close} aria-label="Close details" /></div></div>
      <div className="db"><div className="dgrid">
        <div className="sect"><h3>Event</h3><Facts items={[
          ['Result', <Result key="r" value={e.result} />], ['Time', new Date(e.at).toLocaleString()], ['Person', [e.who, e.mail].filter(Boolean).join(', ')], e.actor && ['Acted by', `${e.actor}, viewing as ${e.who}`], ['Signed in with', e.via], ['From', [e.ip, e.client].filter(Boolean).join(', ')],
          e.cluster && ['Cluster', <a key="c" href={`#/c/${e.cluster}`}>{e.cluster}</a>], e.namespace && ['Namespace', e.namespace], e.name && ['Object', [e.kind, e.name].filter(Boolean).join('/')], e.request && ['Request', <span key="q" className="mono">{e.request}</span>], e.note && ['Detail', e.note],
        ]} /></div>
        <div className="sect"><h3>Integrity</h3><Facts items={[['Entry hash', <span key="h" className="mono">{hash}</span>], ['Previous entry', <span key="p" className="mono">{previousHash}</span>]]} /></div>
        {(before || after) && <div className="sect full"><h3>What changed</h3><Diff before={before} after={after} /></div>}
        <div className="sect full"><h3>Raw event</h3><pre className="diff" style={{ margin: 0, padding: '.625rem .75rem', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(raw, null, 2)}</pre></div>
      </div></div>
    </>
  );
}
