import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api, query } from '../api/client.js';
import { useAccess, useAlerts, useCluster, useFleet, useObject } from '../api/hooks.js';
import { Ring } from '../components/charts.jsx';
import { closeModal, openModal } from '../components/overlay.jsx';
import { Empty, Facts, Status, Tile } from '../components/ui.jsx';
import { useActions } from '../lib/actions.jsx';
import { age, ENVIRONMENTS } from '../lib/format.js';
import { describeKind, kindIcon, kindTint } from '../lib/kinds.js';
import { toggleTheme } from '../lib/store.js';
import { openAppearance } from './Appearance.jsx';
import { pagesFor, parsePath } from './navigation.js';

export const openPalette = () => openModal(<Palette />, { size: 'w pal', label: 'Search' });
const WITH_TEXT = ['Resources', 'Clusters', 'Go to', 'Actions', 'Resource kinds'];
const WITHOUT = ['Actions', 'Go to', 'Clusters', 'Resource kinds', 'Resources'];

function useResults(text) {
  const navigate = useNavigate();
  const at = parsePath(useLocation().pathname);
  const clusters = useFleet().data?.clusters || [];
  const here = at.page === 'cluster' && clusters.some(c => c.id === at.cluster) ? at.cluster : '';
  const kinds = useCluster(here).data?.kinds;
  const access = useAccess();
  const { kubectl, create } = useActions(here);
  const [settled, setSettled] = useState('');
  useEffect(() => {
    const wait = setTimeout(() => setSettled(text), 180);
    return () => clearTimeout(wait);
  }, [text]);
  const found = useQuery({ queryKey: ['search', settled], queryFn: () => api.get(`/search${query({ q: settled })}`), enabled: settled.length > 1, placeholderData: old => old });
  const all = [
    ...(here ? [
      { icon: 'term', label: 'Open kubectl terminal', sub: here, group: 'Actions', run: kubectl },
      { icon: 'plus', label: 'Create resource', sub: here, group: 'Actions', run: () => create() },
      { icon: 'map', label: 'Open service map', sub: here, group: 'Actions', run: () => navigate(`/c/${here}/map`) },
    ] : []),
    ...(access.platform('onboard') ? [{ icon: 'plus', label: 'Onboard clusters', sub: 'Action', group: 'Actions', run: () => navigate('/onboard') }] : []),
    { icon: 'sun', label: 'Switch light or dark theme', sub: 'Action', group: 'Actions', run: toggleTheme },
    { icon: 'drop', label: 'Change appearance', sub: 'Action', group: 'Actions', run: openAppearance },
    ...pagesFor(access).map(([to, label, icon]) => ({ icon, label, sub: 'Page', group: 'Go to', run: () => navigate(to) })),
    ...clusters.map(c => ({ icon: 'cluster', label: c.id, sub: 'Cluster', group: 'Clusters', cluster: c, run: () => navigate(`/c/${c.id}`) })),
    ...(kinds || []).map(k => ({ icon: kindIcon(k), tint: kindTint(k), label: k.kind, sub: k.group || k.version, group: 'Resource kinds', run: () => navigate(`/c/${here}/r/${k.key}`) })),
  ];
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const order = words.length ? WITH_TEXT : WITHOUT;
  const resources = settled.length > 1 && words.length ? (found.data || []).toSorted((a, b) => (b.cluster === here) - (a.cluster === here)).map(r => ({
    icon: kindIcon(r), tint: kindTint(r), label: r.name, sub: `${r.kind}, ${r.cluster === here ? r.namespace || 'cluster' : r.cluster}`, group: 'Resources', object: r,
    run: () => navigate(`/c/${r.cluster}/r/${r.key}/${r.namespace || '-'}/${encodeURIComponent(r.name)}`),
  })) : [];
  return {
    busy: found.isFetching,
    results: [...resources, ...all.filter(x => words.every(w => `${x.label} ${x.sub}`.toLowerCase().includes(w)))].toSorted((a, b) => order.indexOf(a.group) - order.indexOf(b.group)).slice(0, 50),
  };
}

function Palette() {
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef(null);
  const { results, busy } = useResults(text.trim());
  const i = Math.min(at, Math.max(0, results.length - 1));
  useEffect(() => {
    const on = list.current.querySelector('.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }, [i]);
  const run = item => {
    closeModal();
    item?.run();
  };
  const keys = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setAt(Math.max(0, Math.min(results.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))));
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      run(results[i]);
    }
  };
  return (
    <>
      <input value={text} onChange={e => { setText(e.target.value); setAt(0); }} onKeyDown={keys} placeholder="Search clusters, resources and actions" aria-label="Search clusters, resources and actions" autoComplete="off" spellCheck="false" autoFocus />
      <div className="palb">
        <div className="res" ref={list}>
          {!results.length && <Empty title={busy ? 'Searching' : 'Nothing found'}>{!busy && 'Try a cluster, kind or object name.'}</Empty>}
          {results.map((r, j) => (
            <div key={`${r.group}/${r.label}/${r.sub}/${j}`}>
              {results[j - 1]?.group !== r.group && <div className="pgr">{r.group}</div>}
              <button type="button" className={j === i ? 'on' : ''} onClick={() => run(r)}><Tile icon={r.icon} tint={r.tint || (r.group === 'Clusters' ? 'ind' : r.group === 'Actions' ? 'vio' : 'gry')} className="sm" /><span className="trunc">{r.label}</span><small>{r.sub}</small></button>
            </div>
          ))}
        </div>
        <div className="pp" aria-hidden="true">{results[i] && <Preview item={results[i]} />}</div>
      </div>
      <div className="palf" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd>Move</span><span><kbd>Enter</kbd>Open</span><span><kbd>Esc</kbd>Close</span></div>
    </>
  );
}

function Preview({ item }) {
  const alerts = useAlerts().data || [];
  const c = item.cluster;
  if (item.object) return <ObjectPreview key={item.label + item.sub} item={item} />;
  return (
    <>
      <div className="pp0"><Tile icon={item.icon} tint={item.tint} className="xl" /><b>{item.label}</b><span className="dim3">{c ? `${ENVIRONMENTS[c.environment]}${c.region ? `, ${c.region}` : ''}` : item.sub}</span>{c && <Status tone={c.health}>{c.healthText}</Status>}</div>
      {c && (
        <>
          {c.now?.cpu != null && <div className="row nw" style={{ justifyContent: 'center', gap: '1.25rem' }}><Ring value={c.now.cpu} label="CPU" /><Ring value={c.now.mem ?? 0} label="Memory" /></div>}
          <Facts items={[['Nodes', `${c.nodes.ready} of ${c.nodes.total} ready`], ['Version', c.version], ['Open alerts', alerts.filter(a => a.alert.cluster === c.id && a.alert.state !== 'resolved').length]]} />
        </>
      )}
    </>
  );
}
function ObjectPreview({ item }) {
  const [wait, setWait] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setWait(false), 350); // moving quickly through the list should not open every object
    return () => clearTimeout(t);
  }, []);
  const { cluster, namespace } = item.object;
  return (
    <>
      <div className="pp0"><Tile icon={item.icon} tint={item.tint} className="xl" /><b>{item.label}</b><span className="dim3">{item.object.kind}</span></div>
      {wait ? <Facts items={[['Cluster', cluster], namespace && ['Namespace', namespace]]} /> : <ObjectFacts object={item.object} />}
    </>
  );
}
function ObjectFacts({ object: r }) {
  const o = useObject(r.cluster, r.key, r.namespace, r.name).data;
  const kind = useMemo(() => describeKind({ kind: r.kind, verbs: [] }), [r.kind]);
  return (
    <Facts items={[
      ['Cluster', r.cluster], r.namespace && ['Namespace', r.namespace], o && kind.status && ['Status', <Status key="s" tone={kind.status(o)[0]}>{kind.status(o)[1]}</Status>],
      ...(o ? kind.columns.filter(c => !['CPU', 'Memory'].includes(c.label)).slice(0, 4).map(c => [c.label, c.value(o) || 'None']) : []), o && ['Age', age(o.metadata.creationTimestamp)],
    ]} />
  );
}
