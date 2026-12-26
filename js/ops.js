/* Identity, permissions, audit trail and every cluster mutation. Nothing changes state without passing through here. */
const S = { me: null, tabs: ['aks-retail-prod-cin', 'aks-shared-prod'], last: {}, theme: null };
const USERS = [
  { id: 'asha', name: 'Asha Raman', mail: 'asha.raman@example.com', via: 'GitHub', groups: ['platform-engineering'], seen: 0, title: 'Platform lead' },
  { id: 'daniel', name: 'Daniel Okafor', mail: 'daniel.okafor@example.com', via: 'Azure DevOps', groups: ['retail-sre'], seen: 9 * MIN, title: 'Site reliability engineer' },
  { id: 'mei', name: 'Mei Lin', mail: 'mei.lin@example.com', via: 'GitHub', groups: ['checkout-developers'], seen: 31 * MIN, title: 'Checkout developer' },
  { id: 'tomas', name: 'Tomás Rivera', mail: 'tomas.rivera@example.com', via: 'Password', groups: ['security-audit'], seen: 5 * HR, title: 'Security auditor' },
  { id: 'farah', name: 'Farah Siddiqui', mail: 'farah.siddiqui@example.com', via: 'Azure DevOps', groups: ['data-platform'], seen: 2 * HR, title: 'Data platform engineer' },
  { id: 'ci', name: 'release-pipeline', mail: 'Service principal', via: 'Azure DevOps', groups: [], seen: 43 * MIN, title: 'Service account', bot: 1 },
  { id: 'lars', name: 'Lars Nyberg', mail: 'lars.nyberg@example.com', via: 'GitHub', groups: ['checkout-developers', 'payments-developers'], seen: 3 * DAY, title: 'Payments developer' }
];
const usr = id => USERS.find(u => u.id === id);
const VERBS = ['view', 'create', 'edit', 'delete', 'scale', 'restart', 'logs', 'exec'];
const GROUPS = [['workloads', 'Workloads', VERBS], ['config', 'Configuration', VERBS.slice(0, 4)], ['secrets', 'Secrets', VERBS.slice(0, 4)], ['network', 'Network', VERBS.slice(0, 4)], ['storage', 'Storage', VERBS.slice(0, 4)], ['cluster', 'Nodes and namespaces', ['view', 'create', 'edit', 'delete', 'exec']], ['access', 'Kubernetes RBAC', VERBS.slice(0, 4)], ['custom', 'Custom resources', VERBS.slice(0, 4)]];
const PLATFORM = [['onboard', 'Onboard clusters'], ['iam', 'Manage access'], ['audit', 'Read the audit log'], ['alerts', 'Acknowledge and silence alerts']];
const allp = () => Object.fromEntries(GROUPS.map(g => [g[0], [...g[2]]])), viewp = (x = {}) => ({ ...Object.fromEntries(GROUPS.filter(g => g[0] !== 'secrets').map(g => [g[0], ['view']])), ...x });
const ROLES = [
  { id: 'admin', name: 'Platform admin', desc: 'Full control of every resource and platform setting.', built: 1, perms: allp(), plat: ['onboard', 'iam', 'audit', 'alerts'] },
  { id: 'operator', name: 'Cluster operator', desc: 'Runs clusters day to day. Cannot change access or read secret values.', built: 1, perms: { ...allp(), secrets: [], access: ['view'] }, plat: ['audit', 'alerts'] },
  { id: 'developer', name: 'Namespace developer', desc: 'Ships and debugs workloads. Cannot delete.', built: 1, perms: viewp({ workloads: ['view', 'create', 'edit', 'scale', 'restart', 'logs', 'exec'], config: ['view', 'create', 'edit'], access: [] }), plat: [] },
  { id: 'responder', name: 'On-call responder', desc: 'Restarts and scales during incidents. Cannot edit manifests.', built: 0, perms: viewp({ workloads: ['view', 'scale', 'restart', 'logs', 'exec'] }), plat: ['alerts'] },
  { id: 'viewer', name: 'Viewer', desc: 'Reads everything except secret values.', built: 1, perms: viewp({ workloads: ['view', 'logs'] }), plat: [] },
  { id: 'auditor', name: 'Security auditor', desc: 'Reads configuration and the full audit log.', built: 1, perms: viewp(), plat: ['audit'] }
];
const role = id => ROLES.find(r => r.id === id);
// who: user:<id> or group:<name>; scope fields narrow from organization to a single resource
const BINDINGS = [
  { id: 'b1', who: 'group:platform-engineering', role: 'admin', scope: {}, by: 'Initial setup', at: BOOT - 402 * DAY },
  { id: 'b2', who: 'group:security-audit', role: 'auditor', scope: {}, by: 'Asha Raman', at: BOOT - 380 * DAY },
  { id: 'b3', who: 'group:retail-sre', role: 'operator', scope: { sub: 'retail-prod' }, by: 'Asha Raman', at: BOOT - 211 * DAY },
  { id: 'b4', who: 'group:retail-sre', role: 'operator', scope: { sub: 'retail-np' }, by: 'Asha Raman', at: BOOT - 211 * DAY },
  { id: 'b5', who: 'group:checkout-developers', role: 'developer', scope: { sub: 'retail-np' }, by: 'Asha Raman', at: BOOT - 190 * DAY },
  { id: 'b6', who: 'group:checkout-developers', role: 'viewer', scope: { sub: 'retail-prod', cluster: 'aks-retail-prod-cin', ns: 'checkout' }, by: 'Asha Raman', at: BOOT - 190 * DAY },
  { id: 'b7', who: 'user:mei', role: 'responder', scope: { sub: 'retail-prod', cluster: 'aks-retail-prod-cin', ns: 'checkout', kind: 'Deployment', name: 'checkout-api' }, by: 'Daniel Okafor', at: BOOT - 35 * MIN, exp: BOOT + 3.4 * HR },
  { id: 'b8', who: 'group:payments-developers', role: 'developer', scope: { sub: 'retail-prod', cluster: 'aks-retail-prod-cin', ns: 'payments' }, by: 'Asha Raman', at: BOOT - 90 * DAY },
  { id: 'b9', who: 'group:data-platform', role: 'operator', scope: { sub: 'data' }, by: 'Asha Raman', at: BOOT - 130 * DAY },
  { id: 'b10', who: 'user:ci', role: 'developer', scope: { sub: 'retail-prod' }, by: 'Asha Raman', at: BOOT - 200 * DAY },
  { id: 'b11', who: 'user:daniel', role: 'viewer', scope: { sub: 'shared', cluster: 'aks-shared-prod' }, by: 'Asha Raman', at: BOOT - 40 * DAY }
];
const LEVELS = ['Organization', 'Subscription', 'Cluster', 'Namespace', 'Resource'];
const levelOf = s => s.kind ? 4 : s.ns ? 3 : s.cluster ? 2 : s.sub ? 1 : 0;
const scopeText = s => [s.sub && (subOf(s.sub)?.name || s.sub), s.cluster, s.ns, s.kind && s.kind + (s.name ? '/' + s.name : ' (all)')].filter(Boolean).join(' › ') || 'Whole organization';
const live = b => !b.exp || b.exp > Date.now();
const bindingsFor = u => BINDINGS.filter(b => live(b) && (b.who === 'user:' + u.id || (b.who.startsWith('group:') && u.groups.includes(b.who.slice(6)))));
function covers(s, t) {
  if (s.sub && s.sub !== t.sub) return false; if (s.cluster && s.cluster !== t.cluster) return false;
  if (s.ns && s.ns !== t.ns) return false;
  if (s.kind && s.kind !== t.kind) { return t.kind === 'Pod' && s.name && t.owner === s.name; } // a workload grant extends to its pods
  return !s.name || s.name === t.name;
}
/** Decide one permission. Grants add up; anything not granted is denied. */
function decide(u, verb, grp, t = {}) {
  if (t.cluster && !t.sub) t.sub = cl(t.cluster)?.sub; const steps = []; let by = null;
  for (const b of bindingsFor(u)) { const c = covers(b.scope, t), r = role(b.role), a = PLATFORM.some(p => p[0] === verb) ? r.plat.includes(verb) : (r.perms[grp] || []).includes(verb); steps.push({ b, covers: c, allows: a }); if (c && a && !by) by = b; }
  return { ok: !!by, by, steps };
}
const can = (verb, grp, t) => !!S.me && decide(S.me, verb, grp, t).ok;
const ownerName = o => { const r = o.metadata.ownerReferences?.[0]; return r ? (r.kind === 'ReplicaSet' ? r.name.replace(/-[a-z0-9]{9}$/, '') : r.name) : ''; };
const tgt = (c, k, o) => ({ cluster: c, ns: o?.metadata?.namespace || (k.kind === 'Namespace' ? o?.metadata?.name : ''), kind: k.kind, name: o?.metadata?.name, owner: k.kind === 'Pod' && o ? ownerName(o) : undefined });
const canObj = (verb, c, k, o) => can(verb, k.grp, tgt(c, k, o));
const seesPlat = p => S.me && bindingsFor(S.me).some(b => role(b.role).plat.includes(p));
const seesCluster = id => S.me && bindingsFor(S.me).some(b => (!b.scope.sub || b.scope.sub === cl(id).sub) && (!b.scope.cluster || b.scope.cluster === id));
const myClusters = () => CLUSTERS.filter(c => seesCluster(c.id));
const visible = (c, k) => { const bs = bindingsFor(S.me).filter(b => (!b.scope.sub || b.scope.sub === cl(c).sub) && (!b.scope.cluster || b.scope.cluster === c)); if (bs.some(b => !b.scope.ns && !b.scope.kind && (role(b.role).perms[k.grp] || []).includes('view'))) return res(c, k.key); return res(c, k.key).filter(o => canObj('view', c, k, o)); };
const nsOf = c => { const bs = bindingsFor(S.me); return res(c, 'namespaces').filter(n => bs.some(b => covers({ ...b.scope, kind: '', name: '' }, { sub: cl(c).sub, cluster: c, ns: n.metadata.name }))).map(n => n.metadata.name); };
const why = (verb, k, c, ns) => `${S.me.name} does not have “${verb}” on ${k.kind} in ${ns ? ns + ' on ' : ''}${c}.`;

/* ---------- audit ---------- */
const AUDIT = []; let seq = 48211;
const CLS = { change: 'Change', read: 'Read', session: 'Session', auth: 'Sign-in', access: 'Access' };
/** e: {act, cls, result, c, ns, kind, name, req, before, after, note} */
function audit(e, by = S.me, at = Date.now()) {
  const prev = AUDIT[0]; const x = { id: 'evt_' + (++seq), at, who: by.name, uid: by.id, mail: by.mail, via: by.via, ip: by.bot ? '10.12.4.18' : '203.0.113.' + (hash(by.id) % 90 + 10), result: 'Success', client: by.bot ? 'Azure Pipelines' : 'Web console', ...(S.real && S.real !== S.me && by === S.me ? { actor: S.real.name } : {}), ...e };
  x.hash = (hash(JSON.stringify([x.id, x.at, x.act, x.name, prev?.hash])).toString(16).padStart(8, '0') + hash(x.id + x.who).toString(16).padStart(8, '0')); x.prev = prev?.hash || '0'.repeat(16);
  AUDIT.unshift(x); if (typeof onAudit === 'function') onAudit(x); return x;
}
(function seedAudit() {
  const r = rng('audit'), rows = [], cs = CLUSTERS.map(c => c.id), P = (min, who, e) => rows.push([BOOT - min * MIN, who, e]);
  const pool = [['mei', { act: 'Viewed logs', cls: 'session', c: cs[3], ns: 'checkout', kind: 'Pod', name: 'cart' }], ['daniel', { act: 'Restarted deployment', cls: 'change', c: cs[0], ns: 'catalog', kind: 'Deployment', name: 'catalog-api', req: 'PATCH' }], ['daniel', { act: 'Scaled deployment from 5 to 8', cls: 'change', c: cs[1], ns: 'catalog', kind: 'Deployment', name: 'catalog-api', req: 'PATCH' }], ['ci', { act: 'Applied manifest', cls: 'change', c: cs[2], ns: 'storefront', kind: 'Deployment', name: 'web', req: 'PATCH' }], ['farah', { act: 'Edited config map', cls: 'change', c: cs[4], ns: 'streaming', kind: 'ConfigMap', name: 'kafka-config', req: 'PUT' }], ['tomas', { act: 'Exported audit log', cls: 'read' }], ['lars', { act: 'Viewed manifest', cls: 'read', c: cs[0], ns: 'payments', kind: 'Deployment', name: 'payments-api', req: 'GET' }], ['farah', { act: 'Opened shell', cls: 'session', c: cs[5], ns: 'analytics', kind: 'Pod', name: 'trino-coordinator' }], ['mei', { act: 'Tried to delete pod', cls: 'change', result: 'Denied', c: cs[0], ns: 'checkout', kind: 'Pod', name: 'cart', req: 'DELETE', note: 'No grant allows delete on Workloads at this scope.' }], ['asha', { act: 'Triggered cron job', cls: 'change', c: cs[6], ns: 'vault', kind: 'CronJob', name: 'vault-snapshot', req: 'POST' }], ['daniel', { act: 'Signed in', cls: 'auth' }], ['farah', { act: 'Signed in', cls: 'auth' }], ['lars', { act: 'Tried to reveal secret', cls: 'read', result: 'Denied', c: cs[0], ns: 'payments', kind: 'Secret', name: 'ledger-credentials', req: 'GET', note: 'No grant allows view on Secrets at this scope.' }]];
  for (let i = 0; i < 230; i++) { const [w, e] = pick(r, pool); P(60 + r() * r() * 7 * 1440, w, { ...e }); }
  P(43, 'ci', { act: 'Applied manifest', cls: 'change', c: cs[0], ns: 'checkout', kind: 'Deployment', name: 'checkout-api', req: 'PATCH', before: 'spec:\n  template:\n    spec:\n      containers:\n      - name: checkout-api\n        image: registry.example.com/retail/checkout-api:4.17.6\n        resources:\n          limits:\n            memory: 512Mi\n', after: 'spec:\n  template:\n    spec:\n      containers:\n      - name: checkout-api\n        image: registry.example.com/retail/checkout-api:4.18.0\n        resources:\n          limits:\n            memory: 256Mi\n', note: 'Release 2026.12.25-1' });
  P(35, 'daniel', { act: 'Granted On-call responder to Mei Lin for 4 hours', cls: 'access', c: cs[0], ns: 'checkout', kind: 'Deployment', name: 'checkout-api', note: 'Checkout incident, expires automatically' });
  P(33, 'daniel', { act: 'Viewed logs', cls: 'session', c: cs[0], ns: 'checkout', kind: 'Deployment', name: 'checkout-api' }); P(31, 'mei', { act: 'Restarted deployment', cls: 'change', c: cs[0], ns: 'checkout', kind: 'Deployment', name: 'checkout-api', req: 'PATCH' });
  P(28, 'mei', { act: 'Tried to edit deployment', cls: 'change', result: 'Denied', c: cs[0], ns: 'checkout', kind: 'Deployment', name: 'checkout-api', req: 'PUT', note: 'On-call responder does not include edit on Workloads.' });
  rows.sort((a, b) => a[0] - b[0]).forEach(([t, w, e]) => audit(e, usr(w), t));
})();
const path = (k, o) => `/${k.group ? 'apis/' + k.group : 'api'}/${k.version}${o.metadata.namespace ? '/namespaces/' + o.metadata.namespace : ''}/${k.plural}/${o.metadata.name}`;
const at = (c, k, o) => ({ c, ns: o.metadata.namespace || '', kind: k.kind, name: o.metadata.name });

/* ---------- mutations ---------- */
const changed = () => { if (typeof onChange === 'function') onChange(); };
/** Check permission, record the attempt either way, then run fn. */
function guarded(verb, c, k, o, act, req, fn, extra = {}) {
  const t = tgt(c, k, o), d = decide(S.me, verb, k.grp, t);
  if (!d.ok) { audit({ act: 'Tried to ' + act.toLowerCase(), cls: extra.cls || 'change', result: 'Denied', ...at(c, k, o), req: `${req} ${path(k, o)}`, note: `No grant allows ${verb} on ${GROUPS.find(g => g[0] === k.grp)[1]} at this scope.` }); toast('bad', why(verb, k, c, t.ns), 1); changed(); return false; }
  const past = extra.past || act; const out = fn ? fn() : undefined;
  audit({ act: past, cls: extra.cls || 'change', ...at(c, k, o), req: `${req} ${path(k, o)}`, before: extra.before, after: extra.after, note: `Allowed by ${role(d.by.role).name} at ${LEVELS[levelOf(d.by.scope)].toLowerCase()} level` });
  if (!extra.quiet) toast('ok', extra.msg || `${past}: ${o.metadata.name}`, 1); changed(); return out === undefined ? true : out;
}
const WL = ['deployments', 'statefulsets', 'daemonsets'];
const removePod = (c, p, ms = 1500) => { if (p.metadata.deletionTimestamp) return; p.metadata.deletionTimestamp = iso(Date.now()); setTimeout(() => { const a = DB[c].pods, i = a.indexOf(p); if (i >= 0) a.splice(i, 1); const w = WL.flatMap(x => DB[c][x]).find(x => x.metadata.uid === p._?.owner); if (w) { syncStatus(c, w); checkIncidents(c, w); } changed(); }, ms); };
function startPod(c, w, opt, delay = 1300 + Math.random() * 1200) { const p = newPod(c, w, opt); DB[c].pods.unshift(p); addEvent(c, 'Normal', 'Scheduled', p, `Successfully assigned ${p.metadata.namespace}/${p.metadata.name} to ${p.spec.nodeName}`); setTimeout(() => { settle(p); if (p._.oom) p.status.containerStatuses[0].restartCount = 1; addEvent(c, p._.oom || p._.badimg ? 'Warning' : 'Normal', p._.oom ? 'OOMKilled' : p._.badimg ? 'Failed' : 'Started', p, p._.oom ? 'Container exceeded its memory limit' : p._.badimg ? `Failed to pull image "${p.spec.containers[0].image}"` : `Started container ${p.spec.containers[0].name}`); syncStatus(c, w); checkIncidents(c, w); changed(); }, delay); return p; }
/** Bring pods in line with the workload spec, as a controller would. */
function reconcile(c, w, roll) {
  const cur = podsOf(c, w).filter(p => !p.metadata.deletionTimestamp), want = w.kind === 'DaemonSet' ? DB[c].nodes.length : w.spec.replicas ?? 1;
  if (roll) {
    const h = w.kind === 'Deployment' ? makeRs(c, w, Date.now()) : ''; w.metadata.generation = (w.metadata.generation || 1) + 1;
    if (w.kind === 'Deployment') { for (let i = 0; i < want; i++) startPod(c, w, { hash: h }, 1200 + i * 450); cur.forEach((p, i) => setTimeout(() => { removePod(c, p); changed(); }, 1500 + i * 450)); }
    else cur.forEach((p, i) => setTimeout(() => { removePod(c, p, 900); startPod(c, w, { hash: h, name: w.kind === 'StatefulSet' ? p.metadata.name : '', node: p.spec.nodeName }, 1900); changed(); }, i * 500));
    addEvent(c, 'Normal', 'ScalingReplicaSet', w, `Rolling out new pods for ${w.metadata.name}`);
  } else if (cur.length < want) for (let i = cur.length; i < want; i++) startPod(c, w, { hash: w._h?.hash, name: w.kind === 'StatefulSet' ? `${w.metadata.name}-${i}` : '' });
  else cur.slice(0).sort((a, b) => a.metadata.name < b.metadata.name ? -1 : 1).slice(want).forEach(p => removePod(c, p));
  syncStatus(c, w);
}
function checkIncidents(c, w) {
  const healthy = () => { const [a, b] = readyOf(w); return b > 0 && a >= b && podsOf(c, w).every(p => p.metadata.deletionTimestamp || p.status.containerStatuses[0].ready); };
  const done = ids => { ALERTS.filter(a => ids.includes(a.id) && a.state !== 'resolved').forEach(a => { a.state = 'resolved'; a.ended = Date.now(); }); };
  if (c === 'aks-retail-prod-cin' && w.metadata.name === 'checkout-api' && INC.end === Infinity && healthy()) { INC.end = Date.now(); done(['a1', 'a2']); const app = find(c, 'applications.argoproj.io', 'argocd', 'checkout'); if (app) app.status.health.status = 'Healthy'; toast('ok', 'checkout-api is healthy again. Two critical alerts resolved.'); }
  if (c === 'aks-retail-dev' && w.metadata.name === 'image-resizer' && healthy()) done(['a5']);
}
const Ops = {
  scale(c, k, o, n) { const b = o.spec.replicas; return guarded('scale', c, k, o, `Scale ${k.kind.toLowerCase()}`, 'PATCH', () => { o.spec.replicas = n; const w = k.kind === 'ReplicaSet' ? DB[c].deployments.find(d => d.metadata.uid === o.metadata.ownerReferences?.[0]?.uid) : o; if (w && w !== o) w.spec.replicas = n; if (w && WL.includes(kdKind(c, w.kind).key)) reconcile(c, w); }, { past: `Scaled ${k.kind.toLowerCase()} from ${b} to ${n}`, msg: `Scaling ${o.metadata.name} from ${b} to ${n}`, before: `spec:\n  replicas: ${b}\n`, after: `spec:\n  replicas: ${n}\n` }); },
  restart(c, k, o) { return guarded('restart', c, k, o, `Restart ${k.kind.toLowerCase()}`, 'PATCH', () => { (o.spec.template.metadata.annotations ||= {})['kubectl.kubernetes.io/restartedAt'] = iso(Date.now()); reconcile(c, o, true); }, { past: `Restarted ${k.kind.toLowerCase()}`, msg: `Rolling restart of ${o.metadata.name} started` }); },
  del(c, k, o, quiet) {
    return guarded('delete', c, k, o, `Delete ${k.kind.toLowerCase()}`, 'DELETE', () => {
      if (k.kind === 'Pod') { const w = WL.flatMap(x => DB[c][x]).find(x => x.metadata.uid === o._?.owner); removePod(c, o); if (w) startPod(c, w, { hash: w._h?.hash, name: w.kind === 'StatefulSet' ? o.metadata.name : '', node: w.kind === 'DaemonSet' ? o.spec.nodeName : '' }); return; }
      const drop = (key, f) => { DB[c][key] = DB[c][key].filter(x => !f(x)); };
      if (WL.includes(k.key)) { podsOf(c, o).forEach(p => removePod(c, p)); drop('replicasets', x => x.metadata.ownerReferences?.[0]?.uid === o.metadata.uid); }
      if (k.kind === 'CronJob') drop('jobs', x => x.metadata.ownerReferences?.[0]?.uid === o.metadata.uid);
      if (k.kind === 'Namespace') { o.metadata.deletionTimestamp = iso(Date.now()); setTimeout(() => { Object.keys(DB[c]).forEach(key => drop(key, x => x.metadata.namespace === o.metadata.name)); drop('namespaces', x => x === o); changed(); }, 2200); return; }
      if (k.kind === 'CustomResourceDefinition') { const key = o.metadata.name; delete DB[c][key]; EXTRA[c] = (EXTRA[c] || []).filter(x => x.key !== key); (HIDDEN[c] ||= new Set()).add(key); }
      DB[c][k.key] = DB[c][k.key].filter(x => x !== o);
    }, { past: `Deleted ${k.kind.toLowerCase()}`, before: toYaml(redact(o)), after: '', quiet });
  },
  apply(c, o, orig) { // create when orig is null
    const k = kdKind(c, o.kind, o.apiVersion); const verb = orig ? 'edit' : 'create', low = k.kind.toLowerCase();
    return guarded(verb, c, k, orig || o, (orig ? 'Edit ' : 'Create ') + low, orig ? 'PUT' : 'POST', () => {
      if (!orig) {
        o.metadata.uid = uid(rng('' + Math.random())); o.metadata.creationTimestamp = iso(Date.now()); o.metadata.resourceVersion = '' + (9e6 + seq); res(c, k.key).unshift(o);
        if (WL.includes(k.key)) { o.status = {}; if (k.kind === 'Deployment') makeRs(c, o, Date.now()); reconcile(c, o); addEvent(c, 'Normal', 'ScalingReplicaSet', o, `Scaled up ${o.metadata.name} to ${o.spec.replicas ?? 1}`); }
        else if (k.kind === 'Namespace') o.status = { phase: 'Active' };
        else if (k.kind === 'PersistentVolumeClaim') { o.status = { phase: 'Pending' }; setTimeout(() => { o.status.phase = 'Bound'; changed(); }, 2500); }
        else if (k.kind === 'Job') { o.status = { startTime: iso(Date.now()), active: 1 }; setTimeout(() => { o.status = { ...o.status, active: 0, succeeded: 1, completionTime: iso(Date.now()) }; changed(); }, 6000); }
        else if (k.kind === 'Service') o.spec.clusterIP ||= '10.0.' + (hash(o.metadata.name) % 250) + '.41';
        else if (k.kind === 'Pod') { o.status = { phase: 'Running', podIP: '10.244.3.77', containerStatuses: (o.spec.containers || []).map(x => ({ name: x.name, image: x.image, ready: true, restartCount: 0, state: { running: {} } })) }; o.spec.nodeName = DB[c].nodes[0].metadata.name; Object.defineProperty(o, '_', { value: { cpu: 30, mem: 90 } }); }
        else if (k.kind === 'CustomResourceDefinition') { const n = kindFromCrd(o); if (!kd(c, n.key)) (EXTRA[c] ||= []).push(n); HIDDEN[c]?.delete(n.key); DB[c][n.key] ||= []; }
      } else {
        const tpl = orig._h ? orig._h.tpl : JSON.stringify(orig.spec?.template), keep = { status: orig.status, uid: orig.metadata.uid, ts: orig.metadata.creationTimestamp };
        Object.keys(orig).forEach(x => delete orig[x]); Object.assign(orig, o); if (keep.status) orig.status = keep.status; orig.metadata.uid = keep.uid; orig.metadata.creationTimestamp = keep.ts; orig.metadata.resourceVersion = '' + (9e6 + seq);
        if (WL.includes(k.key)) reconcile(c, orig, JSON.stringify(orig.spec.template) !== tpl);
      }
    }, { past: (orig ? 'Edited ' : 'Created ') + low, before: orig ? toYaml(redact(orig)) : '', after: toYaml(redact(o)) });
  },
  cordon(c, o, on) { const k = kd(c, 'nodes'); return guarded('edit', c, k, o, on ? 'Cordon node' : 'Uncordon node', 'PATCH', () => { if (on) o.spec.unschedulable = true; else delete o.spec.unschedulable; }, { past: on ? 'Cordoned node' : 'Uncordoned node' }); },
  drain(c, o) { const k = kd(c, 'nodes'); return guarded('edit', c, k, o, 'Drain node', 'POST', () => { o.spec.unschedulable = true; res(c, 'pods').filter(p => p.spec.nodeName === o.metadata.name && p.metadata.ownerReferences?.[0]?.kind !== 'DaemonSet').forEach((p, i) => { const w = WL.flatMap(x => DB[c][x]).find(x => x.metadata.uid === p._?.owner); setTimeout(() => { removePod(c, p); if (w) startPod(c, w, { hash: w._h?.hash, name: w.kind === 'StatefulSet' ? p.metadata.name : '' }); changed(); }, i * 250); }); }, { past: 'Drained node', msg: `Draining ${o.metadata.name}. Pods are moving to other nodes.` }); },
  suspend(c, o, on) { const k = kd(c, 'cronjobs'); return guarded('edit', c, k, o, (on ? 'Suspend' : 'Resume') + ' cron job', 'PATCH', () => { o.spec.suspend = on; }, { past: on ? 'Suspended cron job' : 'Resumed cron job' }); },
  trigger(c, o) { const k = kd(c, 'cronjobs'); return guarded('create', c, k, o, 'Trigger cron job', 'POST', () => { const j = makeJob(c, o, Date.now()); o.status.lastScheduleTime = iso(Date.now()); setTimeout(() => { j.status = { startTime: j.status.startTime, succeeded: 1, completionTime: iso(Date.now()) }; changed(); }, 5000); }, { past: 'Triggered cron job', msg: `Started a job from ${o.metadata.name}` }); }
};
const HIDDEN = {};
const shownKinds = c => kindsOf(c).filter(k => !HIDDEN[c]?.has(k.key));
/** Secret values never reach the audit log; a fingerprint shows whether they changed. */
const redact = o => { const x = strip(o); if (o.kind === 'Secret') for (const f of ['data', 'stringData']) for (const n in x[f] || {}) x[f][n] = `<redacted ${hash(String(x[f][n])).toString(16).slice(0, 6)}>`; return x; };
const strip = o => { const x = clone(o); delete x.status; return x; };

/** Schema checks a dry run would catch. Returns {obj} or {err, line}. */
function validate(c, src, orig) {
  let o; try { o = fromYaml(src); } catch (e) { return { err: e.message, line: e.line }; }
  const line = re => { const i = src.split('\n').findIndex(l => re.test(l)); return i < 0 ? 1 : i + 1; };
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { err: 'A manifest must be a mapping', line: 1 };
  if (!o.apiVersion) return { err: 'apiVersion is required', line: 1 }; if (!o.kind) return { err: 'kind is required', line: 1 };
  const k = kdKind(c, o.kind, o.apiVersion); if (!k) return { err: `No match for kind "${o.kind}" in version "${o.apiVersion}" on this cluster`, line: line(/^kind:/) };
  if (!o.metadata || typeof o.metadata.name !== 'string' || !/^[a-z0-9]([-a-z0-9.:]*[a-z0-9])?$/.test(o.metadata.name)) return { err: 'metadata.name must be lowercase letters, digits, "-" or "."', line: line(/^metadata:/) };
  if (k.ns) { o.metadata.namespace ||= 'default'; if (!res(c, 'namespaces').some(n => n.metadata.name === o.metadata.namespace)) return { err: `Namespace "${o.metadata.namespace}" does not exist`, line: line(/namespace:/) }; }
  if (orig && (orig.metadata.name !== o.metadata.name || (orig.metadata.namespace || '') !== (o.metadata.namespace || '') || orig.kind !== o.kind)) return { err: 'kind, name and namespace cannot change on an existing object', line: line(/^metadata:/) };
  if (!orig && find(c, k.key, o.metadata.namespace, o.metadata.name)) return { err: `${k.plural} "${o.metadata.name}" already exists`, line: line(/^\s+name:/) };
  if (WL.includes(k.key)) {
    const cs = o.spec?.template?.spec?.containers; if (!Array.isArray(cs) || !cs.length) return { err: 'spec.template.spec.containers needs at least one container', line: line(/^spec:/) };
    if (cs.some(x => !x || !x.name || typeof x.image !== 'string')) return { err: 'Every container needs a name and an image', line: line(/containers:/) };
    if (o.spec.replicas != null && (!Number.isInteger(o.spec.replicas) || o.spec.replicas < 0 || o.spec.replicas > 100)) return { err: 'spec.replicas must be a whole number from 0 to 100', line: line(/replicas:/) };
    o.spec.template.metadata ||= {}; o.spec.template.metadata.labels ||= { app: o.metadata.name };
    const bad = cs.map(x => x.resources?.limits?.memory).find(m => m != null && !/^\d+(\.\d+)?(Ki|Mi|Gi|k|M|G)?$/.test(m)); if (bad !== undefined) return { err: `"${bad}" is not a valid memory quantity`, line: line(/memory:/) };
  }
  if (k.kind === 'CustomResourceDefinition') { const s = o.spec; if (!s?.group || !s.names?.kind || !s.names?.plural || !s.versions?.[0]?.name) return { err: 'A CRD needs spec.group, spec.names.kind, spec.names.plural and one version', line: line(/^spec:/) }; if (o.metadata.name !== s.names.plural + '.' + s.group) return { err: `metadata.name must be "${s.names.plural}.${s.group}"`, line: line(/^\s+name:/) }; s.scope ||= 'Namespaced'; }
  // columns read these fields, so a manifest without them is rejected the way the API server would
  try { k.cols.forEach(x => x.f({ status: {}, ...o })); if (k.st) k.st({ status: {}, ...o }); } catch { return { err: `spec is missing fields that ${k.kind} requires`, line: line(/^spec:/) }; }
  return { obj: o, k };
}

/* ---------- logs ---------- */
function logLine(p, t) {
  const r = rng(p.metadata.name + Math.floor(t)), app = p.spec.containers[0].name, tr = 'trace=' + sfx(r, 12), x = r();
  if (/redis/.test(app)) return ['INFO', pick(r, ['Background saving started', 'DB saved on disk', '1 changes in 3600 seconds. Saving...', 'Replica asks for synchronization'])];
  if (/kafka|opensearch|search|prometheus|loki|tempo/.test(app)) return [x > .95 ? 'WARN' : 'INFO', pick(r, ['Compacted segment 000004182 in 212ms', 'WAL segment loaded segment=812 maxSegment=814', 'Rolled new log segment at offset 8812004', 'Checkpoint complete duration=1.21s', 'Flushed 4211 chunks'])];
  const m = pick(r, ['GET', 'GET', 'GET', 'POST']), u = pick(r, app.includes('checkout') ? ['/v2/cart/checkout', '/v2/orders', '/v2/shipping/quote'] : app.includes('pay') ? ['/v1/intents', '/v1/refunds', '/v1/methods'] : ['/api/items', '/api/search', '/healthz', '/api/session']), ms = Math.round(12 + r() * r() * 420);
  if (x > .985) return ['ERROR', `${m} ${u} 502 ${ms * 9}ms upstream connect error ${tr}`]; if (x > .94) return ['WARN', `slow query took ${ms * 6}ms pool=primary ${tr}`];
  if (x > .86) return ['DEBUG', `cache hit ratio=${(.8 + r() * .19).toFixed(3)} keys=${Math.floor(r() * 9000)}`]; return ['INFO', `${m} ${u} ${m === 'POST' ? 201 : 200} ${ms}ms ${tr}`];
}
function podLogs(p, n = 160, prev) {
  if (p._?.badimg || p.status.containerStatuses?.[0]?.state?.waiting?.reason === 'ContainerCreating') return [];
  const now = Date.now(), out = [];
  if (p._?.oom || prev) { const t0 = now - 118e3; [['INFO', `starting ${p.spec.containers[0].name} version=${p.spec.containers[0].image.split(':').pop()}`], ['INFO', 'config loaded LOG_LEVEL=info LISTEN_PORT=8080'], ['INFO', 'connected to checkout-redis:6379'], ['INFO', 'loading price rules into memory (new in 4.18.0)'], ['WARN', 'heap at 171Mi of 256Mi limit after loading 412000 price rules'], ['INFO', 'listening on :8080'], ['INFO', 'POST /v2/cart/checkout 201 88ms'], ['WARN', 'heap at 233Mi of 256Mi limit, collector running continuously'], ['ERROR', 'POST /v2/cart/checkout 503 4102ms request aborted, allocation stalled'], ['FATAL', 'runtime: out of memory: cannot allocate 16777216-byte block']].forEach((l, i) => out.push([t0 + i * 1900 + (i > 6 ? 14e3 : 0), ...l])); return out; }
  for (let i = n; i > 0; i--) { const t = now - i * 1700 - hash(p.metadata.name + i) % 900; out.push([t, ...logLine(p, t)]); } return out;
}

/* ---------- kubectl ---------- */
function kubectl(c, line, ctx) {
  const err = m => ({ e: m }); let a = (line.match(/"[^"]*"|'[^']*'|\S+/g) || []).map(x => x.replace(/^["']|["']$/g, ''));
  if (a[0] === 'k') a[0] = 'kubectl'; if (a[0] === 'help') return { t: 'kubectl get | describe | logs | delete | scale | rollout restart|status | cordon | uncordon | drain | top | exec -it | api-resources | auth can-i | config\nAlso: clear, history. Use Tab to complete, Up and Down for history.' };
  if (a[0] !== 'kubectl') return err(`${a[0]}: command not found. This shell runs kubectl; type "help" for the commands it knows.`);
  a = a.slice(1); let ns = ctx.ns || 'default', all = false, out = '', f = {}; const pos = [];
  for (let i = 0; i < a.length; i++) { const x = a[i]; if (x === '-n' || x === '--namespace') ns = a[++i]; else if (x.startsWith('--namespace=')) ns = x.split('=')[1]; else if (x === '-A' || x === '--all-namespaces') all = true; else if (x === '-o') out = a[++i]; else if (x.startsWith('-o')) out = x.slice(2).replace(/^=/, ''); else if (x === '--') { f.cmd = a.slice(i + 1); break; } else if (x.startsWith('--')) { const [k, v] = x.slice(2).split('='); f[k] = v ?? true; } else if (x === '-l') f.l = a[++i]; else if (/^-[a-z]+$/.test(x)) f[x.slice(1)] = true; else pos.push(x); }
  const kindBy = s => { s = (s || '').toLowerCase(); return shownKinds(c).find(k => [k.plural, k.kind.toLowerCase(), k.short, k.key].includes(s)); };
  const target = i => { let [kn, name] = (pos[i] || '').split('/'); if (!name) name = pos[i + 1]; const k = kindBy(kn); if (!k) return { x: `error: the server doesn't have a resource type "${kn}"` }; if (!name) return { k }; const o = find(c, k.key, k.ns ? ns : '', name); return o && canObj('view', c, k, o) ? { k, o } : { k, x: `Error from server (NotFound): ${k.key} "${name}" not found` }; };
  const forbid = (verb, k, name) => `Error from server (Forbidden): ${k.plural}${name ? ` "${name}"` : ''} is forbidden: User "${S.me.mail}" cannot ${verb} resource "${k.plural}" in API group "${k.group}"${k.ns ? ` in the namespace "${ns}"` : ''}`;
  const table = rows => { const w = rows[0].map((_, i) => Math.max(...rows.map(r => String(r[i]).length))); return rows.map(r => r.map((x, i) => String(x).padEnd(w[i] + 3)).join('').trimEnd()).join('\n'); };
  const read = (act, k, name) => audit({ act, cls: 'read', c, ns: k?.ns && !all ? ns : '', kind: k?.kind, name: name || '', req: 'kubectl ' + a.join(' '), client: 'Web terminal' });
  const mut = (verb, fn) => { const t = target(1); if (t.x) return err(t.x); if (!t.o) return err('error: resource name is required'); const ok = canObj(verb, c, t.k, t.o); fn(t.k, t.o); return ok ? null : err(forbid(verb, t.k, t.o.metadata.name)); };
  switch (pos[0]) {
    case 'get': { if (!pos[1]) return err('error: you must specify the type of resource to get');
      if (pos[1] === 'all') pos[1] = 'pods'; const t = target(1); if (t.x) return err(t.x); const k = t.k; let l = t.o ? [t.o] : visible(c, k).filter(o => !k.ns || all || o.metadata.namespace === ns); if (f.l) { const [lk, lv] = f.l.split('='); l = l.filter(o => o.metadata.labels?.[lk] === lv); }
      if (!t.o && !visible(c, k).length && res(c, k.key).length) { audit({ act: `Tried to list ${k.plural}`, cls: 'read', result: 'Denied', c, ns, kind: k.kind, req: 'kubectl ' + a.join(' '), client: 'Web terminal' }); return err(forbid('list', k)); }
      read(t.o ? 'Read ' + k.kind.toLowerCase() : 'Listed ' + k.plural, k, t.o?.metadata.name); if (!l.length) return { t: k.ns && !all ? `No resources found in ${ns} namespace.` : 'No resources found' };
      const safe = o => { const x = clone(o); if (k.kind === 'Secret' && !canObj('view', c, k, o)) x.data = {}; return x; };
      if (out === 'yaml') return { t: l.length === 1 ? toYaml(safe(l[0])) : toYaml({ apiVersion: 'v1', kind: 'List', items: l.slice(0, 20).map(safe) }) }; if (out === 'json') return { t: JSON.stringify(l.length === 1 ? safe(l[0]) : { apiVersion: 'v1', kind: 'List', items: l.slice(0, 20).map(safe) }, null, 2) }; if (out === 'name') return { t: l.map(o => k.plural + '/' + o.metadata.name).join('\n') };
      const cols = k.cols.filter(x => out === 'wide' || !['Node', 'Images', 'CPU', 'Memory'].includes(x.l) || k.kind === 'Node'); const max = 80; const rows = [[...(all && k.ns ? ['NAMESPACE'] : []), 'NAME', ...(k.st ? ['STATUS'] : []), ...cols.map(x => x.l.toUpperCase()), 'AGE'], ...l.slice(0, max).map(o => [...(all && k.ns ? [o.metadata.namespace] : []), o.metadata.name, ...(k.st ? [k.st(o)[1]] : []), ...cols.map(x => x.f(o)), age(o.metadata.creationTimestamp)])]; return { t: table(rows) + (l.length > max ? `\n… ${l.length - max} more. Add -n <namespace> to narrow the list.` : '') }; }
    case 'describe': { const t = target(1); if (t.x) return err(t.x); if (!t.o) return err('error: resource name is required'); read('Described ' + t.k.kind.toLowerCase(), t.k, t.o.metadata.name); const m = t.o.metadata, ev = res(c, 'events').filter(e => e.involvedObject.name === m.name).slice(0, 6);
      return { t: `Name:         ${m.name}\n${m.namespace ? `Namespace:    ${m.namespace}\n` : ''}Labels:       ${Object.entries(m.labels || {}).map(x => x.join('=')).join('\n              ') || '<none>'}\nCreated:      ${m.creationTimestamp}\n${t.k.st ? `Status:       ${t.k.st(t.o)[1]}\n` : ''}${t.k.cols.map(x => (x.l + ':').padEnd(14) + x.f(t.o)).join('\n')}\nEvents:${ev.length ? '\n' + table([['  TYPE', 'REASON', 'AGE', 'MESSAGE'], ...ev.map(e => ['  ' + e.type, e.reason, age(e.lastTimestamp), e.message])]) : '  <none>'}` }; }
    case 'logs': { let n = (pos[1] || '').split('/').pop(), p = find(c, 'pods', ns, n); if (!p) { const d = find(c, 'deployments', ns, n); if (d) p = podsOf(c, d)[0]; } const k = kd(c, 'pods'); if (!p) return err(`Error from server (NotFound): pods "${n}" not found`); if (!canObj('logs', c, k, p)) { audit({ act: 'Tried to view logs', cls: 'session', result: 'Denied', ...at(c, k, p), client: 'Web terminal' }); return err(forbid('get', { ...k, plural: 'pods/log' }, n)); } audit({ act: 'Viewed logs', cls: 'session', ...at(c, k, p), req: 'kubectl ' + a.join(' '), client: 'Web terminal' }); const tail = +(f.tail) || 25; return { t: podLogs(p, 60, f.previous || f.p).slice(-tail).map(l => iso(l[0]) + ' ' + l[1].padEnd(5) + ' ' + l[2]).join('\n') || 'The container has not started, so there are no logs yet.' }; }
    case 'delete': { const nm = pos[2] || (pos[1] || '').split('/')[1]; return mut('delete', (k, o) => Ops.del(c, k, o, true)) || { t: `${kindBy(pos[1].split('/')[0]).kind.toLowerCase()} "${nm}" deleted` }; }
    case 'scale': { const n = parseInt(f.replicas, 10); if (!(n >= 0 && n <= 100)) return err('error: --replicas=<0 to 100> is required'); const t = target(1); if (t.o && !t.k.scale) return err(`error: ${t.k.plural} cannot be scaled`); return mut('scale', (k, o) => Ops.scale(c, k, o, n)) || { t: `${pos[1]} scaled` }; }
    case 'rollout': { pos.shift(); const t = target(1); if (t.o && !t.k.restart) return err(`error: ${t.k.plural} do not support rollouts`); if (pos[0] === 'restart') return mut('restart', (k, o) => Ops.restart(c, k, o)) || { t: `${pos[1]} restarted` }; if (pos[0] === 'status') { if (t.x || !t.o) return err(t.x || 'error: resource name is required'); const [x, y] = readyOf(t.o); return { t: x >= y ? `${t.k.kind.toLowerCase()} "${t.o.metadata.name}" successfully rolled out` : `Waiting for rollout to finish: ${x} of ${y} updated replicas are available...` }; } return err('error: use "rollout restart" or "rollout status"'); }
    case 'cordon': case 'uncordon': case 'drain': { const o = find(c, 'nodes', '', pos[1]); if (!o) return err(`Error from server (NotFound): nodes "${pos[1] || ''}" not found`); const k = kd(c, 'nodes'), ok = canObj('edit', c, k, o); pos[0] === 'drain' ? Ops.drain(c, o) : Ops.cordon(c, o, pos[0] === 'cordon'); return ok ? { t: `node/${pos[1]} ${pos[0]}ed`.replace('drained', 'drained') } : err(forbid('patch', k, pos[1])); }
    case 'top': { const nodes = /^no/.test(pos[1] || ''), k = kd(c, nodes ? 'nodes' : 'pods'); read('Read usage of ' + k.plural, k); const l = visible(c, k).filter(o => nodes || all || o.metadata.namespace === ns); if (!l.length) return { t: `No resources found in ${ns} namespace.` }; return { t: table([['NAME', 'CPU', 'MEMORY'], ...l.slice(0, 80).map(o => { const u = nodes ? nodeUse(o) : podUse(o); return [o.metadata.name, u.cpu + (nodes ? '%' : ''), u.mem + (nodes ? '%' : '')]; })]) }; }
    case 'exec': { const p = find(c, 'pods', ns, (pos[1] || '').replace(/^pods?\//, '')); if (!p) return err(`Error from server (NotFound): pods "${pos[1] || ''}" not found`); if (!canObj('exec', c, kd(c, 'pods'), p)) { audit({ act: 'Tried to open shell', cls: 'session', result: 'Denied', ...at(c, kd(c, 'pods'), p), client: 'Web terminal' }); return err(forbid('create', { ...kd(c, 'pods'), plural: 'pods/exec' }, pos[1])); } if (!f.cmd || /^(\/bin\/)?(ba)?sh$/.test(f.cmd[0])) return { exec: p }; audit({ act: 'Ran command in pod', cls: 'session', ...at(c, kd(c, 'pods'), p), req: f.cmd.join(' '), client: 'Web terminal' }); return podSh(c, p, f.cmd.join(' ')); }
    case 'api-resources': read('Listed API resources'); return { t: table([['NAME', 'SHORTNAMES', 'APIVERSION', 'NAMESPACED', 'KIND'], ...shownKinds(c).map(k => [k.plural, k.short, k.gv, k.ns ? 'true' : 'false', k.kind])]) };
    case 'auth': { if (pos[1] !== 'can-i') return err('error: use "auth can-i <verb> <resource>"'); const k = kindBy(pos[3]); if (!k) return err('error: name a resource, for example "auth can-i delete pods -n checkout"'); const v = { get: 'view', list: 'view', watch: 'view', create: 'create', update: 'edit', patch: 'edit', delete: 'delete' }[pos[2]] || pos[2]; read('Checked own access', k); return { t: can(v, k.grp, { cluster: c, ns: k.ns ? ns : '', kind: k.kind }) ? 'yes' : 'no' }; }
    case 'config': return { t: pos[1] === 'current-context' ? c : table([['CURRENT', 'NAME', 'NAMESPACE'], ...myClusters().map(x => [x.id === c ? '*' : '', x.id, x.id === c ? ns : 'default'])]) };
    case 'version': return { t: `Client Version: v1.35.4\nServer Version: v${cl(c).ver}` };
    case 'apply': case 'create': case 'edit': return err('Use Create resource or Edit YAML for manifests, so the change is validated and shown as a diff first.');
    default: return err(pos[0] ? `error: unknown command "${pos[0]}". Type "help" for the commands this shell knows.` : 'kubectl controls the Kubernetes cluster manager. Type "help" for commands.');
  }
}
function podSh(c, p, line) {
  const [cmd, ...a] = line.trim().split(/\s+/), app = p.spec.containers[0], port = app.ports?.[0]?.containerPort || 8080;
  const cm = (app.envFrom || []).map(e => find(c, 'configmaps', p.metadata.namespace, e.configMapRef?.name)?.data).filter(Boolean)[0] || {};
  switch (cmd) {
    case 'ls': return { t: a.includes('-la') || a.includes('-l') ? 'drwxr-xr-x  2 app app 4096 Dec 24 22:10 bin\ndrwxr-xr-x  2 app app 4096 Dec 24 22:10 config\n-rwxr-xr-x  1 app app  38M Dec 24 22:10 server' : 'bin  config  server' }; case 'pwd': return { t: '/app' }; case 'whoami': return { t: 'app' }; case 'id': return { t: 'uid=10001(app) gid=10001(app) groups=10001(app)' }; case 'hostname': return { t: p.metadata.name }; case 'date': return { t: new Date().toUTCString() };
    case 'env': return { t: [`HOSTNAME=${p.metadata.name}`, 'PATH=/usr/local/bin:/usr/bin:/bin', ...Object.entries(cm).filter(([, v]) => !v.includes('\n')).map(x => x.join('=')), 'KUBERNETES_SERVICE_HOST=10.0.0.1', 'KUBERNETES_SERVICE_PORT=443'].join('\n') };
    case 'ps': return { t: `PID   USER   TIME  COMMAND\n    1 app    0:42  /app/server\n   37 app    0:00  sh\n   44 app    0:00  ps` }; case 'df': return { t: 'Filesystem   Size  Used  Avail  Use%  Mounted on\noverlay      124G   48G    76G   39%  /\ntmpfs         64M     0    64M    0%  /dev' };
    case 'cat': return a[0] === '/etc/os-release' ? { t: 'NAME="Alpine Linux"\nVERSION_ID=3.22.0' } : /app\.yaml$/.test(a[0] || '') && cm['app.yaml'] ? { t: cm['app.yaml'].trimEnd() } : { e: `cat: ${a[0] || ''}: No such file or directory` };
    case 'curl': case 'wget': return /localhost|127\.0\.0\.1/.test(line) ? { t: line.includes('metrics') ? '# TYPE http_requests_total counter\nhttp_requests_total{code="200"} 1841203\nhttp_requests_total{code="502"} 114' : '{"status":"ok","port":' + port + '}' } : { e: `${cmd}: (28) Connection timed out. Egress is limited by a network policy.` };
    case 'echo': return { t: a.join(' ') }; case 'help': return { t: 'ls  pwd  env  ps  df  cat  curl localhost  hostname  whoami  date  exit' }; case '': return { t: '' }; default: return { e: `sh: ${cmd}: not found` };
  }
}
