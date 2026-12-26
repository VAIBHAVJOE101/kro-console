import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api/client.js';
import { rows, useAccess, useCluster, useFleet, useList, useRefresh } from '../api/hooks.js';
import { closeModal, ModalHead, openModal, toast } from '../components/overlay.jsx';
import { Button, Failed, Note, Select } from '../components/ui.jsx';
import { whyNot } from '../lib/access.js';

export const usePolicies = () => useQuery({ queryKey: ['optimize', 'policies'], queryFn: () => api.get('/optimize/policies'), refetchInterval: 15_000 });

export const MODES = { automatic: ['Automatic', 'ok'], recommend: ['Recommend', 'info'], off: ['Off', 'idle'] };
const KINDS = [['deployments', 'Deployment'], ['statefulsets', 'StatefulSet'], ['daemonsets', 'DaemonSet']];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export const START = { mode: 'recommend', cpuHeadroom: 15, memoryHeadroom: 20, requests: true, idle: false, sleep: null, window: null, maxStep: 50, cooldownHours: 24, stateful: false, gitops: false };
export const WORK_HOURS = () => ({ days: [1, 2, 3, 4, 5], from: '08:00', to: '20:00', zone: zone() });
const NIGHT = () => ({ days: [1, 2, 3, 4, 5, 6, 7], from: '01:00', to: '05:00', zone: zone() });

/** [1,2,3,4,5] becomes "Mon to Fri". */
export function daysText(days) {
  const d = [...new Set(days)].toSorted((a, b) => a - b);
  if (d.length === 7) return 'every day';
  if (d.length > 2 && d.at(-1) - d[0] === d.length - 1) return `${DAYS[d[0] - 1]} to ${DAYS[d.at(-1) - 1]}`;
  return d.map(x => DAYS[x - 1]).join(', ');
}
export const hoursText = s => `${daysText(s.days)}, ${s.from} to ${s.to}`;

/** What a policy does, in one line. */
export function rulesText(r) {
  if (r.mode === 'off') return 'No recommendations and no changes';
  const room = `${r.cpuHeadroom}% CPU and ${r.memoryHeadroom}% memory headroom`;
  if (r.mode === 'recommend') return room;
  return [r.requests && `Resizes with ${room}`, r.idle && 'scales unused deployments to zero', r.sleep && `awake ${hoursText(r.sleep)}`].filter(Boolean).join('; ') || 'Changes nothing yet';
}
export const scopeOf = p => [p.cluster, p.ns, p.name && `${p.kind} ${p.name}`].filter(Boolean).join(' › ');

/** Policies need both verbs, because they resize and scale. */
export const denyPolicy = (access, { cluster, ns = '', kind = '', name = '' }) => {
  const missing = ['edit', 'scale'].find(verb => !access.can(verb, 'workloads', { cluster, ns, kind, name }));
  return missing && whyNot(missing, { kind: kind || 'workloads', permissionGroup: 'workloads' });
};

/** scope: {cluster, ns, kind, name}. An existing policy for exactly this scope is opened for editing. rules are used for a new one. */
export const openPolicy = (scope = {}, rules) => openModal(<PolicyDialog scope={scope} rules={rules} />, { size: 'w', label: 'Optimization policy' });

function PolicyDialog({ scope, rules }) {
  const policies = usePolicies();
  if (!policies.data) return <><ModalHead title="Optimization policy" /><div className="mb">{policies.error && <Failed error={policies.error} retry={policies.refetch} />}</div></>;
  const same = p => ['cluster', 'ns', 'kind', 'name'].every(k => (p[k] || '') === (scope[k] || ''));
  const old = policies.data.map(r => r.policy).find(same);
  return <PolicyForm old={old} scope={scope} start={old ? { ...old.rules, ...rules } : { ...START, ...rules }} />;
}

export const Toggle = ({ on, onChange, label, detail }) => <button type="button" role="switch" aria-checked={on} className="tog" onClick={() => onChange(!on)}><span><b>{label}</b>{detail && <small>{detail}</small>}</span><i className="sw" /></button>;

function Hours({ value: v, onChange, label }) {
  const set = change => onChange({ ...v, ...change });
  return (
    <fieldset className="hrs">
      <legend className="sr">{label}</legend>
      <div className="days">{DAYS.map((d, i) => { const on = v.days.includes(i + 1); return <button type="button" key={d} aria-pressed={on} className={on ? 'on' : ''} onClick={() => set({ days: on ? v.days.filter(x => x !== i + 1) : [...v.days, i + 1].toSorted((a, b) => a - b) })}>{d}</button>; })}</div>
      <label className="f">From<input className="in" type="time" required value={v.from} onChange={e => set({ from: e.target.value })} /></label>
      <label className="f">To<input className="in" type="time" required value={v.to} onChange={e => set({ to: e.target.value })} /></label>
      <label className="f">Time zone<input className="in" required value={v.zone} onChange={e => set({ zone: e.target.value })} spellCheck="false" /></label>
    </fieldset>
  );
}

function Scope({ value: s, onChange }) {
  const clusters = useFleet().data?.clusters || [];
  const detail = useCluster(s.cluster).data;
  const key = KINDS.find(k => k[1] === s.kind)?.[0] || '';
  const objects = rows(useList(s.cluster, key, !!s.ns && !!key)).filter(o => o.metadata.namespace === s.ns);
  return (
    <div className="grid g4" style={{ gap: '0 1rem' }}>
      <label className="f">Cluster<Select label="Cluster" value={s.cluster} onChange={cluster => onChange({ cluster, ns: '', kind: '', name: '' })} options={clusters.map(c => c.id)} /></label>
      <label className="f">Namespace<Select label="Namespace" value={s.ns} onChange={ns => onChange({ ...s, ns, kind: '', name: '' })} options={[['', 'Whole cluster'], ...(detail?.namespaces || (s.ns ? [s.ns] : []))]} /></label>
      <label className="f">Kind<Select label="Kind" value={s.kind} disabled={!s.ns} onChange={kind => onChange({ ...s, kind, name: '' })} options={[['', 'All workloads'], ...KINDS.map(k => k[1])]} /></label>
      {s.kind && <label className="f">Name<Select label="Name" value={s.name} required onChange={name => onChange({ ...s, name })} options={[['', objects.length ? 'Choose one' : 'None here'], ...objects.map(o => o.metadata.name).toSorted()]} /></label>}
    </div>
  );
}

function PolicyForm({ old, scope: given, start }) {
  const refresh = useRefresh();
  const access = useAccess();
  const first = useFleet().data?.clusters[0]?.id || '';
  const [picked, setScope] = useState({ cluster: given.cluster || '', ns: given.ns || '', kind: given.kind || '', name: given.name || '' });
  const scope = { ...picked, cluster: picked.cluster || first };
  const fixed = old || given.name;
  const [r, setR] = useState(start);
  const [state, setState] = useState({});
  const set = change => setR(v => ({ ...v, ...change }));
  const number = key => e => set({ [key]: e.target.value === '' ? '' : Number(e.target.value) });
  const deny = denyPolicy(access, scope);
  const auto = r.mode === 'automatic';
  const save = async e => {
    e.preventDefault();
    setState({ busy: true });
    try {
      const body = { ...scope, rules: r };
      await (old ? api.post(`/optimize/policies/${old.id}`, body) : api.post('/optimize/policies', body));
      closeModal();
      toast('ok', 'Policy saved', true);
      refresh();
    } catch (x) {
      setState({ error: x.message });
    }
  };
  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <ModalHead title={old ? 'Edit optimization policy' : 'New optimization policy'} sub={fixed ? scopeOf(old || scope) : 'The closest policy wins: one for a deployment replaces its namespace’s, which replaces the cluster’s.'} />
      <div className="mb">
        {!fixed && <Scope value={scope} onChange={setScope} />}
        <div className="grid g3 modes" role="group" aria-label="What the policy does">
          {[['off', 'Off', 'No recommendations and no changes.'], ['recommend', 'Recommend', 'Shows what could be smaller. A person applies it.'], ['automatic', 'Automatic', 'Applies changes in small steps and takes back what does harm.']].map(([v, name, text]) => (
            <button type="button" key={v} className={`pick ${r.mode === v ? 'on' : ''}`} aria-pressed={r.mode === v} onClick={() => set({ mode: v })}><span className="sp"><b>{name}</b><span className="dim">{text}</span></span></button>
          ))}
        </div>
        {r.mode !== 'off' && (
          <>
            <h3 className="ph3">Size</h3>
            <div className="grid g2" style={{ gap: '0 1rem' }}>
              <label className="f">CPU headroom, percent<input className="in" type="number" min="0" max="300" required value={r.cpuHeadroom} onChange={number('cpuHeadroom')} /><small>Kept free above the hourly peaks of the last 7 days.</small></label>
              <label className="f">Memory headroom, percent<input className="in" type="number" min="5" max="300" required value={r.memoryHeadroom} onChange={number('memoryHeadroom')} /><small>Kept free above the highest use. Too little can get a container killed.</small></label>
            </div>
          </>
        )}
        {auto && (
          <>
            <h3 className="ph3">What may change by itself</h3>
            <div className="grid g2" style={{ gap: '0 1rem' }}>
              <Toggle on={r.requests} onChange={requests => set({ requests })} label="CPU and memory requests" detail="Pods are replaced in turn" />
              <Toggle on={r.idle} onChange={idle => set({ idle })} label="Unused deployments" detail="Scaled to zero after 3 days without work" />
              <Toggle on={r.stateful} onChange={stateful => set({ stateful })} label="Stateful sets too" detail="Databases and queues restart when resized" />
              <Toggle on={r.gitops} onChange={gitops => set({ gitops })} label="Argo CD and Flux workloads too" detail="Git may put the old values back" />
            </div>
            <Toggle on={!!r.sleep} onChange={on => set({ sleep: on ? WORK_HOURS() : null })} label="Sleep outside working hours" detail="Deployments go to zero replicas and come back with the same number. Best for development and test." />
            {r.sleep && <Hours label="Awake hours" value={r.sleep} onChange={sleep => set({ sleep })} />}
            <h3 className="ph3">Limits</h3>
            <div className="grid g2" style={{ gap: '0 1rem' }}>
              <label className="f">Largest step down<Select label="Largest step down" value={r.maxStep} onChange={v => set({ maxStep: Number(v) })} options={[...new Set([10, 25, 50, 75, r.maxStep])].toSorted((a, b) => a - b).map(n => [n, `${n}% at a time`])} /></label>
              <label className="f">Pause between changes<Select label="Pause between changes" value={r.cooldownHours} onChange={v => set({ cooldownHours: Number(v) })} options={[...new Set([6, 24, 72, 168, r.cooldownHours])].toSorted((a, b) => a - b).map(n => [n, n < 48 ? `${n} hours` : `${Math.round(n / 24)} days`])} /></label>
            </div>
            <Toggle on={!!r.window} onChange={on => set({ window: on ? NIGHT() : null })} label="Only at certain times" detail="Resizing waits for these hours" />
            {r.window && <Hours label="Hours for changes" value={r.window} onChange={window => set({ window })} />}
            <Note>Each resize is watched for a while. If its pods stop being ready or run out of memory, the old size comes back and the workload is left alone for some days. Both times are under Settings, System. It runs with your access and stops if you lose it.</Note>
          </>
        )}
        {state.error && <div role="alert" style={{ marginTop: '1rem' }}><Note tone="bad">{state.error}</Note></div>}
      </div>
      <div className="mf">
        <Button onClick={closeModal}>Cancel</Button>
        {deny ? <Button className="pri" deny={deny}>Save policy</Button> : <button type="submit" className="btn pri" disabled={state.busy}>{state.busy ? 'Saving' : 'Save policy'}</button>}
      </div>
    </form>
  );
}
