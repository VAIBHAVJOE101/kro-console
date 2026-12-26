import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { api, resourcePath } from '../api/client.js';
import { listQuery, useAccess, useCluster, useFleet, useRefresh } from '../api/hooks.js';
import { closeMenu, confirm, openMenu, toast } from '../components/overlay.jsx';
import { copyText } from '../components/ui.jsx';
import { openKubectl, openTool } from '../tools/tools.js';
import { whyNot } from './access.js';
import { plural } from './format.js';
import { objectPath, podsFor } from './kinds.js';

const SIZED = ['deployments', 'statefulsets', 'daemonsets'];

/** Everything a person can do to an object, with the dialogs that ask first. Pages and menus share it. */
export function useActions(cluster) {
  const access = useAccess();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const client = useQueryClient();
  const detail = useCluster(cluster).data;
  const production = useFleet().data?.clusters.find(c => c.id === cluster)?.environment === 'prod';
  const kindOf = key => detail?.kind(key);
  const path = (kind, o) => resourcePath(cluster, kind.key, o.metadata.namespace, o.metadata.name);
  const list = async key => (kindOf(key) ? client.fetchQuery({ ...listQuery(cluster, key), staleTime: 5000 }).catch(() => []) : []);

  /** The reason this person may not do something, or undefined. */
  const deny = (verb, kind, o) => (access.object(verb, cluster, kind, o) ? undefined : whyNot(verb, kind));
  const denyCreate = (kind, namespaces = []) =>
    (kind.namespaced ? namespaces.some(ns => access.can('create', kind.permissionGroup, { cluster, ns, kind: kind.kind })) : access.can('create', kind.permissionGroup, { cluster, kind: kind.kind }))
      ? undefined
      : whyNot('create', kind);

  const act = async (kind, o, action, body) => {
    const { message } = await api.post(`${path(kind, o)}/actions/${action}`, body);
    toast('ok', message, true);
    refresh();
  };
  /** For actions without a dialog, where there is nowhere else to show a failure. */
  const now = (...args) => act(...args).catch(e => toast('bad', e.message));

  const scale = async (kind, o) => {
    const current = o.spec.replicas ?? 1;
    const scaler = kind.kind === 'Deployment' && (await list('horizontalpodautoscalers')).find(h => h.metadata.namespace === o.metadata.namespace && h.spec.scaleTargetRef.name === o.metadata.name);
    confirm({
      title: `Scale ${o.metadata.name}`,
      action: 'Scale',
      body: (
        <>
          <label className="f" style={{ margin: 0 }}>Replicas, currently {current}<input className="in" type="number" name="replicas" min="0" max="1000" required defaultValue={current} autoFocus /></label>
          {scaler && <div className="note warn"><div>An autoscaler keeps this between {scaler.spec.minReplicas ?? 1} and {scaler.spec.maxReplicas} replicas and may override your number.</div></div>}
        </>
      ),
      run: form => act(kind, o, 'scale', { replicas: Number(form.get('replicas')) }),
    });
  };
  const restart = (kind, o) =>
    confirm({ title: `Restart ${o.metadata.name}?`, action: 'Restart', body: <p>Pods are replaced in turn, so the service stays available.{production && ' This is a production cluster.'}</p>, run: () => act(kind, o, 'restart') });
  const rollback = (kind, o, replicaSet, revision) =>
    confirm({ title: `Roll back to revision ${revision}?`, action: 'Roll back', body: <p>{o.metadata.name} goes back to the pod template of <span className="mono">{replicaSet}</span>. Pods are replaced in turn.</p>, run: () => act(kind, o, 'rollback', { replicaSet }) });
  const drain = async o => {
    const pods = (await list('pods')).filter(p => p.spec.nodeName === o.metadata.name && p.metadata.ownerReferences?.[0]?.kind !== 'DaemonSet');
    confirm({ title: `Drain ${o.metadata.name}?`, danger: true, action: 'Drain', body: <p>New pods stop scheduling here and {plural(pods.length, 'pod')} move to other nodes. Daemon set pods stay.</p>, run: () => act(kindOf('nodes'), o, 'drain') });
  };

  const consequence = async (kind, o) => {
    const name = o.metadata.name;
    if (kind.kind === 'Pod') return o.metadata.ownerReferences ? `${o.metadata.ownerReferences[0].kind} will start a replacement.` : 'Nothing will replace this pod.';
    if (kind.kind === 'Namespace') return 'Everything inside this namespace is deleted too.';
    if (kind.kind === 'CustomResourceDefinition') return `All ${plural((await list(name)).length, 'object')} of this kind are deleted with it.`;
    const pods = kind.workload ? podsFor(kind, o, await list('pods')).length : 0;
    return pods ? `Its ${plural(pods, 'pod')} will stop.` : 'This cannot be undone.';
  };
  const remove = async (kind, o, done) => {
    const name = o.metadata.name;
    const text = await consequence(kind, o);
    confirm({
      title: `Delete ${kind.kind} ${name}?`,
      danger: true,
      action: 'Delete',
      type: (production && kind.kind !== 'Pod') || ['Namespace', 'CustomResourceDefinition'].includes(kind.kind) ? name : undefined,
      body: <><p>{text}</p><p className="dim">{[cluster, o.metadata.namespace].filter(Boolean).join(' › ')}</p></>,
      run: async () => {
        await api.delete(path(kind, o));
        toast('ok', `${name} deleted`, true);
        done?.();
        setTimeout(refresh); // after the details of the deleted object have closed
      },
    });
  };
  /** Runs one request per object and reports how many worked. */
  const each = async (objects, run, done) => {
    const results = await Promise.allSettled(objects.map(run));
    const failed = results.filter(r => r.status === 'rejected');
    refresh();
    toast(failed.length ? 'bad' : 'ok', failed.length ? `${done(objects.length - failed.length)}. ${failed.length} failed: ${failed[0].reason.message}` : done(objects.length), !failed.length);
  };
  const removeMany = (kind, objects, clear) => {
    const allowed = objects.filter(o => !deny('delete', kind, o));
    if (!allowed.length) return toast('bad', whyNot('delete', kind));
    confirm({
      title: `Delete ${plural(allowed.length, 'object')}?`,
      danger: true,
      action: 'Delete',
      type: production ? cluster : undefined,
      body: (
        <>
          <div>{allowed.slice(0, 8).map(o => <span className="chip" key={o.metadata.uid}>{o.metadata.name}</span>)}{allowed.length > 8 && `and ${allowed.length - 8} more`}</div>
          {allowed.length < objects.length && <p className="dim">You cannot delete {objects.length - allowed.length} of the selected objects, so they are skipped.</p>}
        </>
      ),
      run: async () => {
        await each(allowed, o => api.delete(path(kind, o)), n => `Deleted ${plural(n, 'object')}`);
        clear();
      },
    });
  };
  const restartMany = (kind, objects, clear) => {
    const allowed = objects.filter(o => !deny('restart', kind, o));
    if (!allowed.length) return toast('bad', whyNot('restart', kind));
    confirm({
      title: `Restart ${plural(allowed.length, 'workload')}?`, action: 'Restart', body: <p>Pods are replaced in turn.</p>,
      run: async () => {
        await each(allowed, o => api.post(`${path(kind, o)}/actions/restart`), n => `Restarted ${plural(n, 'workload')}`);
        clear();
      },
    });
  };

  const logs = (kind, o) => openTool({ type: 'logs', id: `logs/${cluster}/${o.metadata.uid}`, title: o.metadata.name, cluster, kind, object: o });
  const shell = o => openTool({ type: 'shell', id: `shell/${cluster}/${o.metadata.uid}`, title: o.metadata.name, cluster, object: o });
  const kubectl = () => openKubectl(cluster);
  const edit = (kind, o) => openTool({ type: 'editor', id: `edit/${cluster}/${o.metadata.uid}`, title: o.metadata.name, cluster, kind, object: o });
  const create = kind => openTool({ type: 'editor', id: `new/${cluster}`, title: 'New resource', cluster, kind });
  const open = (kind, o) => navigate(objectPath(cluster, kind.key, o), { state: { back: location.hash.slice(1) } });

  const scopeFor = (kind, o) => (kind.kind === 'Namespace' ? { cluster, ns: o.metadata.name } : { cluster, ns: o.metadata.namespace, kind: kind.kind, name: o.metadata.name });
  const policy = (kind, o) => import('../pages/policy.jsx').then(m => m.openPolicy(scopeFor(kind, o))).catch(e => toast('bad', e.message));

  const menu = (anchor, kind, o, done) =>
    openMenu(anchor, [
      { icon: 'eye', label: 'View details', run: () => open(kind, o) },
      kind.logs && { icon: 'logs', label: 'Logs', run: () => logs(kind, o), deny: deny('logs', kind, o) },
      kind.exec && { icon: 'term', label: 'Shell', run: () => shell(o), deny: deny('exec', kind, o) },
      kind.scale && { icon: 'scale', label: 'Scale', run: () => scale(kind, o), deny: deny('scale', kind, o) },
      kind.restart && { icon: 'restart', label: 'Restart', run: () => restart(kind, o), deny: deny('restart', kind, o) },
      (SIZED.includes(kind.key) || kind.kind === 'Namespace') && { icon: 'wallet', label: 'Optimization policy', run: () => policy(kind, o), deny: ['edit', 'scale'].map(verb => (access.can(verb, 'workloads', scopeFor(kind, o)) ? undefined : whyNot(verb, { kind: kind.kind, permissionGroup: 'workloads' }))).find(Boolean) },
      kind.node && { icon: 'idle', label: o.spec.unschedulable ? 'Uncordon' : 'Cordon', run: () => now(kind, o, o.spec.unschedulable ? 'uncordon' : 'cordon'), deny: deny('edit', kind, o) },
      kind.node && { icon: 'out', label: 'Drain', run: () => drain(o), deny: deny('edit', kind, o) },
      kind.cron && { icon: 'play', label: 'Run now', run: () => now(kind, o, 'trigger'), deny: deny('create', kind, o) },
      kind.cron && { icon: 'pause', label: o.spec.suspend ? 'Resume' : 'Suspend', run: () => now(kind, o, o.spec.suspend ? 'resume' : 'suspend'), deny: deny('edit', kind, o) },
      '-',
      { icon: 'copy', label: 'Copy name', run: () => copyText(o.metadata.name) },
      kind.editable && { icon: 'edit', label: 'Edit YAML', run: () => edit(kind, o), deny: deny('edit', kind, o) },
      kind.editable && { icon: 'trash', label: 'Delete', run: () => remove(kind, o, done), deny: deny('delete', kind, o), danger: true },
    ]);

  return { access, deny, denyCreate, now, scale, restart, rollback, drain, remove, removeMany, restartMany, logs, shell, kubectl, edit, create, open, menu, closeMenu };
}
