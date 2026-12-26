import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useAccess, useCluster, useFleet, useRefresh, useSession } from '../api/hooks.js';
import { Empty, Select } from '../components/ui.jsx';
import { useActions } from '../lib/actions.jsx';
import { COMMANDS, kubectl } from '../lib/kubectl.js';
import { view } from '../lib/store.js';

export default function Kubectl({ tab, visible, close }) {
  const { cluster } = tab;
  const detail = useCluster(cluster).data;
  const clusters = useFleet().data?.clusters.map(c => c.id) || [];
  const person = useSession().data?.person;
  const access = useAccess();
  const refresh = useRefresh();
  const client = useQueryClient();
  const { shell } = useActions(cluster);
  const [chosen, setChosen] = useState(view.get().namespace[cluster] || '');
  const [lines, setLines] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const history = useRef([]);
  const at = useRef(0);
  const input = useRef(null);
  const out = useRef(null);
  useEffect(() => {
    if (visible && !busy) input.current?.focus();
  }, [visible, busy, detail]);
  useEffect(() => {
    if (out.current) Object.assign(out.current, { scrollTop: out.current.scrollHeight, scrollLeft: 0 });
  }, [lines]);
  if (!detail) return <Empty title="Connecting" />;
  const namespaces = detail.namespaces;
  const namespace = namespaces.includes(chosen) ? chosen : namespaces.find(n => !n.startsWith('kube-') && n !== 'default') || namespaces[0] || 'default';
  const prompt = `${cluster}:${namespace} $`;
  const print = (...added) => setLines(l => [...l, ...added.filter(a => a[1])].slice(-400));

  const run = async () => {
    const line = text.trim();
    setText('');
    if (line === 'clear') return setLines([]);
    if (line === 'exit') return close();
    print(['p', `${prompt} ${line}`]);
    if (!line) return;
    history.current.push(line);
    at.current = history.current.length;
    if (line === 'history') return print(['', history.current.map((h, i) => `${i + 1}  ${h}`).join('\n')]);
    setBusy(true);
    const r = await kubectl(line, { cluster, namespace, clusters, access, kinds: detail.kinds, version: detail.version });
    setBusy(false);
    print(['', r.text], ['e', r.error]);
    if (r.changed) refresh();
    if (r.shell) shell(r.shell);
  };
  const complete = () => {
    const parts = text.split(/\s+/);
    const last = parts.at(-1);
    if (!last) return;
    const cached = key => client.getQueryData(['list', cluster, key]) || [];
    const names = ['pods', 'deployments', 'statefulsets', 'services', 'nodes', parts[2]].flatMap(cached).filter(o => !o.metadata.namespace || o.metadata.namespace === namespace).map(o => o.metadata.name);
    const pool = parts.length === 1 ? ['kubectl'] : parts.length === 2 ? COMMANDS : [...detail.kinds.map(k => k.plural), ...names, ...(parts.at(-2) === '-n' ? namespaces : [])];
    const found = [...new Set(pool.filter(x => x.startsWith(last)))];
    if (!found.length) return;
    let shared = found[0];
    while (!found.every(x => x.startsWith(shared))) shared = shared.slice(0, -1);
    if (found.length > 1) print(['p', `${prompt} ${text}`], ['', found.slice(0, 40).join('  ')]);
    setText([...parts.slice(0, -1), shared].join(' ') + (found.length === 1 ? ' ' : ''));
  };
  const keys = e => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      at.current = Math.max(0, Math.min(history.current.length, at.current + (e.key === 'ArrowUp' ? -1 : 1)));
      setText(history.current[at.current] || '');
    } else if (e.key === 'Tab' && !e.shiftKey && text) {
      e.preventDefault();
      complete();
    } else if (e.key === 'l' && e.ctrlKey) {
      e.preventDefault();
      setLines([]);
    }
  };
  return (
    <>
      <div className="dbar"><span className="dim">Namespace</span><Select value={namespace} onChange={setChosen} options={namespaces} label="Default namespace" /><span className="sp" /><span className="dim3">Every command is checked and recorded</span></div>
      <div className="out nw" ref={out} onClick={() => !String(getSelection()) && input.current?.focus()}>
        <div className="t">Connected to {cluster} as {person?.mail}. Type &quot;help&quot; for commands.{'\n'}Try: kubectl get pods</div>
        {lines.map(([cls, t], i) => <div className={cls} key={i}>{t}</div>)}
        <form className="tin" onSubmit={e => { e.preventDefault(); run(); }}>
          <span className="p">{busy ? '' : prompt}</span>
          <input ref={input} value={text} onChange={e => setText(e.target.value)} onKeyDown={keys} disabled={busy} spellCheck="false" autoCapitalize="off" autoComplete="off" aria-label="Command" />
        </form>
      </div>
    </>
  );
}
