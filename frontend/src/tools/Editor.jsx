import { useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, resourcePath } from '../api/client.js';
import { listQuery, useCluster, useFleet, useRefresh } from '../api/hooks.js';
import { Icon } from '../components/Icon.jsx';
import { confirm, openModal, toast } from '../components/overlay.jsx';
import { Button, Code, Diff, Select, Status } from '../components/ui.jsx';
import { objectPath } from '../lib/kinds.js';
import { view } from '../lib/store.js';
import { manifest, parseManifest, toYaml } from '../lib/yaml.js';
import { template } from './templates.js';
import { unsaved } from './tools.js';

const NOT_WRITTEN_BY_HAND = ['Pod', 'ReplicaSet', 'Node', 'ReplicationController', 'Event'];

/** Checks what can be checked here. The cluster checks the rest in a dry run before anything is applied. */
function check(text, kinds, original) {
  const parsed = parseManifest(text);
  if (parsed.error) return parsed;
  const { object, lineOf } = parsed;
  const kind = kinds.find(k => k.kind === object.kind && (k.group ? `${k.group}/${k.version}` : k.version) === object.apiVersion);
  if (!kind) return { error: `This cluster does not serve ${object.kind} in ${object.apiVersion}`, line: lineOf(/^kind:/) };
  if (original && (original.kind !== object.kind || original.metadata.name !== object.metadata.name || (original.metadata.namespace || '') !== (object.metadata.namespace || ''))) {
    return { error: 'kind, name and namespace cannot change on an existing object', line: lineOf(/^metadata:/) };
  }
  return { object, kind };
}

function indent(e, change) {
  const t = e.target;
  const insert = text => {
    e.preventDefault();
    t.setRangeText(text, t.selectionStart, t.selectionEnd, 'end');
    change(t.value);
  };
  if (e.key === 'Tab' && !e.shiftKey) insert('  ');
  if (e.key === 'Enter') {
    const line = t.value.slice(0, t.selectionStart).split('\n').at(-1);
    insert(`\n${line.match(/^ */)[0]}${/:\s*$/.test(line) ? '  ' : ''}`);
  }
}

export default function Editor({ tab, close }) {
  const { cluster, object } = tab;
  const client = useQueryClient();
  const navigate = useNavigate();
  const refresh = useRefresh();
  const detail = useCluster(cluster).data;
  const production = useFleet().data?.clusters.find(c => c.id === cluster)?.environment === 'prod';
  const kinds = useMemo(() => detail?.kinds || [], [detail]);
  const choices = kinds.filter(k => k.editable && !NOT_WRITTEN_BY_HAND.includes(k.kind));
  const [kindKey, setKindKey] = useState(choices.find(k => k.key === tab.kind?.key)?.key || 'deployments');
  const [base, setBase] = useState(() => (object ? toYaml(manifest(object)) : ''));
  const [text, setText] = useState(base);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const settled = useDeferredValue(text);
  const result = useMemo(() => (kinds.length ? check(settled, kinds, object) : {}), [settled, kinds, object]);
  const dirty = text !== base;

  useEffect(() => {
    if (dirty) unsaved.add(tab.id);
    else unsaved.delete(tab.id);
  }, [dirty, tab.id]);

  const start = async key => {
    const kind = kinds.find(k => k.key === key);
    if (!kind) return;
    const namespace = view.get().namespace[cluster] || detail.namespaces.find(n => !n.startsWith('kube-') && n !== 'default') || 'default';
    const example = (await client.fetchQuery({ ...listQuery(cluster, key), staleTime: 60_000 }).catch(() => []))[0];
    const fresh = template(kind, namespace, example);
    setKindKey(key);
    setBase(fresh);
    setText(fresh);
    setRefused('');
  };
  const ready = !object && kinds.length > 0 && !base;
  useEffect(() => {
    if (ready) start(kindKey);
  });
  const change = value => {
    setText(value);
    setRefused('');
  };
  const choose = key => (dirty ? confirm({ title: 'Replace your manifest?', danger: true, action: 'Replace', body: <p>The template will overwrite what you typed.</p>, run: () => start(key) }) : start(key));

  const send = (o, kind, dryRun) => {
    const path = resourcePath(cluster, kind.key, object?.metadata.namespace, object?.metadata.name);
    return object ? api.post(`${path}${dryRun ? '?dryRun=true' : ''}`, o) : api.post(`${path}${dryRun ? '?dryRun=true' : ''}`, o);
  };
  const review = async () => {
    const { object: next, kind } = check(text, kinds, object);
    if (!next) return;
    setBusy(true);
    setRefused('');
    try {
      await send(next, kind, true);
    } catch (e) {
      setBusy(false);
      return setRefused(e.message);
    }
    setBusy(false);
    const rolls = object && kind.workload && JSON.stringify(next.spec?.template) !== JSON.stringify(object.spec.template);
    const name = next.metadata.name;
    confirm({
      title: object ? `Apply changes to ${name}?` : `Create ${kind.kind} ${name}?`,
      action: object ? 'Apply' : 'Create',
      body: (
        <>
          {production && <div className="note warn"><Icon name="warn" /><div>This is a production cluster: <b>{cluster}</b></div></div>}
          {rolls && <p>The pod template changed, so this starts a rolling update.</p>}
          <p><Status tone="ok">The cluster accepted a dry run</Status></p>
          <Diff before={object ? base : ''} after={text} />
        </>
      ),
      run: async () => {
        const made = await send(next, kind, false);
        toast('ok', object ? `${name} updated` : `${name} created`, true);
        refresh();
        close();
        navigate(objectPath(cluster, kind.key, made));
      },
    });
  };
  const help = () => openModal(<div className="mb">{refused}</div>, { label: 'Why the cluster refused this' });
  return (
    <>
      <div className="dbar">
        {object ? <><b>{object.kind}/{object.metadata.name}</b><span className="dim3">{[cluster, object.metadata.namespace].filter(Boolean).join(' › ')}</span></> : (
          <><label className="c" style={{ alignItems: 'center' }}>Template <Select value={kindKey} onChange={choose} label="Template" options={choices.map(k => [k.key, k.kind])} /></label><span className="dim3">{cluster}</span></>
        )}
        <span className="sp" />
        <span role="status" className="trunc" style={{ maxWidth: '34rem' }}>
          {refused ? <button type="button" className="link" onClick={help} title={refused}><Status tone="bad">{refused}</Status></button> : result.error ? <Status tone="bad">Line {result.line}: {result.error}</Status> : object && !dirty ? <span className="dim3">No changes</span> : <Status tone="ok">Valid manifest</Status>}
        </span>
        {object && <Button className="sm" onClick={() => change(base)}>Reset</Button>}
        <Button className="pri sm" onClick={review} disabled={busy || !!result.error || !kinds.length || (!!object && !dirty)}>{busy ? 'Checking' : object ? 'Review changes' : 'Review and create'}</Button>
      </div>
      <div className="ed">
        <div className="ln" aria-hidden="true">{text.split('\n').map((_, i) => <span key={i}>{result.line === i + 1 ? <b>{i + 1}</b> : i + 1}{'\n'}</span>)}</div>
        <div className="wrap">
          <pre aria-hidden="true"><Code text={text} />{' '}</pre>
          <textarea value={text} onChange={e => change(e.target.value)} onKeyDown={e => { if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); review(); } else indent(e, change); }} spellCheck="false" autoCapitalize="off" autoComplete="off" wrap="off" aria-label="Manifest" />
        </div>
      </div>
    </>
  );
}
