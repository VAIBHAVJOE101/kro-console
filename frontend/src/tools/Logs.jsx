import { useEffect, useMemo, useRef, useState } from 'react';
import { query } from '../api/client.js';
import { rows, useList } from '../api/hooks.js';
import { Button, download, Search, Select } from '../components/ui.jsx';
import { clock, plural } from '../lib/format.js';
import { containersOf, podsFor } from '../lib/kinds.js';
import { filterLines, parseLine } from '../lib/logs.js';

const KEEP = 5000;
const SHOW = 800;
const MOST_PODS = 20;
const LEVELS = [['', 'Any level'], ['INFO', 'INFO and above'], ['WARN', 'WARN and above'], ['ERROR', 'ERROR and above']];

function Marked({ text, find }) {
  const i = find ? text.toLowerCase().indexOf(find.toLowerCase()) : -1;
  return i < 0 ? text : <>{text.slice(0, i)}<mark>{text.slice(i, i + find.length)}</mark>{text.slice(i + find.length)}</>;
}

/** Follows the log of one pod, or of every pod of a workload in one stream. */
export default function Logs({ tab }) {
  const { cluster, kind, object } = tab;
  const isPod = kind.kind === 'Pod';
  const pods = rows(useList(cluster, 'pods', !isPod));
  const names = isPod ? object.metadata.name : podsFor(kind, object, pods).filter(p => !p.metadata.deletionTimestamp).map(p => p.metadata.name).sort().join();
  const containers = containersOf(object).map(c => c.name);
  const [pod, setPod] = useState('');
  const [container, setContainer] = useState(containers[0] || '');
  const [level, setLevel] = useState('');
  const [search, setSearch] = useState('');
  const [previous, setPrevious] = useState(false);
  const [follow, setFollow] = useState(true);
  const [lines, setLines] = useState([]);
  const [state, setState] = useState('Connecting');
  const out = useRef(null);
  const all = names ? names.split(',') : [];
  const chosen = all.includes(pod) ? pod : '';
  const reading = chosen || all.slice(0, MOST_PODS).join();

  useEffect(() => {
    if (!reading) return;
    let waiting = [];
    let first = true;
    setLines([]);
    setState('Connecting');
    const source = new EventSource(`/api/clusters/${encodeURIComponent(cluster)}/logs/${encodeURIComponent(object.metadata.namespace)}/stream${query({ pod: reading.split(','), container, tail: reading.includes(',') ? 60 : 300, previous })}`);
    const show = setInterval(() => {
      if (!waiting.length) return;
      const batch = waiting;
      waiting = [];
      setLines(old => {
        const next = old.concat(batch);
        if (first) next.sort((a, b) => (a.time || 0) - (b.time || 0)); // pods answer one after another at first
        first = false;
        return next.slice(-KEEP);
      });
    }, 200);
    source.onopen = () => setState('');
    source.onmessage = e => {
      const { pod: from, text } = JSON.parse(e.data);
      waiting.push(parseLine(from, text));
    };
    source.addEventListener('end', () => {
      setState('ended');
      source.close();
    });
    source.onerror = () => {
      // The browser would reconnect and send every line again, so stop and say so instead.
      setState('lost');
      source.close();
    };
    return () => {
      clearInterval(show);
      source.close();
    };
  }, [cluster, object.metadata.namespace, reading, container, previous]);

  const visible = useMemo(() => filterLines(lines, level, search), [lines, level, search]);
  useEffect(() => {
    if (follow && out.current) out.current.scrollTop = out.current.scrollHeight;
  }, [visible, follow]);
  const atEnd = () => out.current.scrollHeight - out.current.scrollTop - out.current.clientHeight < 40;
  const many = reading.includes(',');
  const hint = !all.length ? 'There are no pods to read logs from.' : lines.length ? 'No lines match.' : state === 'lost' ? 'The log could not be opened. The container may not have started, or your access may have changed.' : state === 'ended' ? 'This container has written no logs.' : 'Waiting for the first line.';
  return (
    <>
      <div className="dbar">
        {!isPod && all.length > 1 && <Select value={chosen} onChange={setPod} label="Pod" options={[['', all.length > MOST_PODS ? `First ${MOST_PODS} of ${all.length} pods` : `All ${all.length} pods`], ...all]} />}
        {containers.length > 1 && <Select value={container} onChange={setContainer} label="Container" options={containers} />}
        <Select value={level} onChange={setLevel} label="Level" options={LEVELS} />
        <Search value={search} onChange={setSearch} placeholder="Search logs" />
        <span className="dim3 num">{plural(visible.length, 'line')}</span>
        <span className="sp" />
        {lines.length > 0 && (state === 'ended' || state === 'lost') && <span className="dim3">{state === 'ended' ? 'The log has ended' : 'Disconnected'}</span>}
        <label className="c"><input type="checkbox" checked={previous} onChange={e => setPrevious(e.target.checked)} />Previous container</label>
        <Button className="sm" icon={follow ? 'pause' : 'play'} onClick={() => setFollow(!follow)}>{follow ? 'Pause' : 'Follow'}</Button>
        <Button className="sm" icon="dl" onClick={() => download(`${object.metadata.name}.log`, visible.map(l => (many ? `${l.pod} ${l.raw}` : l.raw)).join('\n'), 'text/plain')}>Download</Button>
      </div>
      <div className="out" ref={out} tabIndex="0" role="log" aria-live="off" aria-label="Log output" onScroll={() => follow && !atEnd() && setFollow(false)}>
        {!visible.length && <span className="t">{hint}</span>}
        {visible.length > SHOW && <div className="t">{plural(visible.length - SHOW, 'earlier line')} not shown. Search or download to see them.</div>}
        {visible.slice(-SHOW).map((l, i) => (
          <div key={i}>{l.time && <span className="t">{clock(l.time, true)} </span>}{l.level && <span className={`lv-${l.level}`}>{l.level.padEnd(5)} </span>}{many && <span className="t">{l.pod.slice(-5)} </span>}<Marked text={l.text} find={search} /></div>
        ))}
      </div>
    </>
  );
}
