import { age, DAY } from './format.js';

/** How each kind looks in lists and details. Kinds without an entry, such as new CRDs, get a sensible default. */

export const CATEGORIES = [
  ['Workloads', 'work', 'ind'],
  ['Configuration', 'conf', 'amb'],
  ['Network', 'net', 'sky'],
  ['Storage', 'disk', 'grn'],
  ['Cluster', 'node', 'gry'],
  ['Access control', 'shield', 'vio'],
  ['Custom resources', 'puzzle', 'pnk'],
];
const look = category => CATEGORIES.find(c => c[0] === category) || CATEGORIES[6];
export const kindIcon = kind => look(kind.category)[1];
export const kindTint = kind => look(kind.category)[2];

export const TONES = {
  ok: { color: 'var(--ok)', name: 'healthy' },
  info: { color: 'var(--s1)', name: 'in progress' },
  warn: { color: 'var(--warn)', name: 'degraded' },
  bad: { color: 'var(--bad)', name: 'failing' },
  idle: { color: 'var(--idle)', name: 'idle' },
};

export const condition = (o, type) => o.status?.conditions?.find(c => c.type === type);
export const readyOf = o =>
  o.kind === 'DaemonSet' ? [o.status?.numberReady || 0, o.status?.desiredNumberScheduled || 0] : [o.status?.readyReplicas || 0, o.spec?.replicas ?? 1];
export const containersOf = o => (o.spec?.template?.spec || o.spec || {}).containers || [];
export const restartsOf = o => (o.status?.containerStatuses || []).reduce((n, c) => n + (c.restartCount || 0), 0);
export const eventTime = e => e.lastTimestamp || e.eventTime || e.metadata.creationTimestamp;
export const poolOf = node => {
  const l = node.metadata.labels || {};
  return l.agentpool || l['kubernetes.azure.com/agentpool'] || l['eks.amazonaws.com/nodegroup'] || l['cloud.google.com/gke-nodepool'] || l['karpenter.sh/nodepool'] || 'default';
};
const zoneOf = node => node.metadata.labels?.['topology.kubernetes.io/zone'] || '';

const UNITS = { Ki: 1 / 1024, Mi: 1, Gi: 1024, Ti: 1024 ** 2, k: 1e3 / 2 ** 20, M: 1e6 / 2 ** 20, G: 1e9 / 2 ** 20 };
/** "512Mi" becomes 512. */
export const memory = q => {
  const m = /^([\d.]+)(\w*)$/.exec(String(q ?? ''));
  return m ? parseFloat(m[1]) * (UNITS[m[2]] ?? 2 ** -20) : 0;
};
/** "250m" becomes 250. */
export const cpu = q => (String(q ?? '').endsWith('m') ? parseFloat(q) : (parseFloat(q) || 0) * 1000);
export const memoryLimit = o => containersOf(o).reduce((n, c) => n + memory(c.resources?.limits?.memory), 0);
export const cpuRequest = o => containersOf(o).reduce((n, c) => n + cpu(c.resources?.requests?.cpu), 0);

function podStatus(o) {
  if (o.metadata.deletionTimestamp) return ['idle', 'Terminating'];
  const waiting = o.status?.containerStatuses?.map(c => c.state?.waiting?.reason).find(Boolean);
  if (waiting) return [['ContainerCreating', 'PodInitializing'].includes(waiting) ? 'info' : 'bad', waiting];
  const p = o.status?.phase;
  const notReady = p === 'Running' && condition(o, 'Ready')?.status === 'False';
  return [notReady ? 'warn' : { Running: 'ok', Succeeded: 'idle', Pending: 'warn', Failed: 'bad' }[p] || 'idle', p === 'Succeeded' ? 'Completed' : notReady ? 'Not ready' : p || 'Unknown'];
}
function workloadStatus(o) {
  const [a, b] = readyOf(o);
  return b === 0 ? ['idle', 'Scaled to 0'] : a >= b ? ['ok', 'Healthy'] : a === 0 ? ['bad', 'Unavailable'] : ['warn', 'Degraded'];
}
function conditionStatus(o) {
  const c = condition(o, 'Ready') || condition(o, 'Accepted') || condition(o, 'Programmed') || condition(o, 'Available');
  return !c ? ['idle', 'Unknown'] : c.status === 'True' ? ['ok', c.type] : ['bad', c.reason || 'Not ready'];
}
const nodeStatus = o => (condition(o, 'Ready')?.status !== 'True' ? ['bad', 'NotReady'] : o.spec?.unschedulable ? ['warn', 'Cordoned'] : ['ok', 'Ready']);
const jobStatus = o => (o.status?.succeeded ? ['ok', 'Complete'] : o.status?.failed ? ['bad', 'Failed'] : ['info', 'Running']);
const bound = other => o => (o.status?.phase === 'Bound' ? ['ok', 'Bound'] : other);
const argoStatus = o => {
  const h = o.status?.health?.status;
  return [h === 'Healthy' ? 'ok' : h === 'Degraded' ? 'bad' : 'info', h || 'Progressing'];
};

const images = o => containersOf(o).map(c => c.image.split('/').pop()).join(', ');
const ready = ['Ready', o => readyOf(o).join('/')];
const keys = ['Keys', o => Object.keys(o.data || {}).length, 'number'];
const subjects = ['Subjects', o => (o.subjects || []).map(s => s.name).join(', ')];

/** columns: [label, value, 'number'?]. list: the labels worth a glance in the table; the details window shows all. */
const DEFINITIONS = {
  Pod: { status: podStatus, list: ['Restarts', 'CPU', 'Memory'], logs: true, exec: true, columns: [['Ready', o => { const s = o.status?.containerStatuses || []; return `${s.filter(c => c.ready).length}/${s.length}`; }], ['Restarts', restartsOf, 'number'], ['CPU', (o, u) => u?.cpu, 'number'], ['Memory', (o, u) => u?.mem, 'number'], ['Node', o => o.spec.nodeName]] },
  Deployment: { status: workloadStatus, list: ['Ready', 'Images'], logs: true, scale: true, restart: true, columns: [ready, ['Strategy', o => o.spec.strategy?.type || 'RollingUpdate'], ['Images', images]] },
  StatefulSet: { status: workloadStatus, list: ['Ready', 'Images'], logs: true, scale: true, restart: true, columns: [ready, ['Service', o => o.spec.serviceName], ['Images', images]] },
  DaemonSet: { status: workloadStatus, list: ['Ready', 'Images'], logs: true, restart: true, columns: [ready, ['Images', images]] },
  ReplicaSet: { scale: true, list: ['Ready', 'Owner'], columns: [ready, ['Images', images], ['Owner', o => o.metadata.ownerReferences?.[0]?.name]] },
  Job: { status: jobStatus, columns: [['Completions', o => `${o.status?.succeeded || 0}/${o.spec.completions || 1}`], ['Duration', o => (o.status?.completionTime ? `${Math.round((new Date(o.status.completionTime) - new Date(o.status.startTime)) / 1000)}s` : 'Running')]] },
  CronJob: { status: o => (o.spec.suspend ? ['idle', 'Suspended'] : ['ok', 'Scheduled']), cron: true, columns: [['Schedule', o => o.spec.schedule], ['Last run', o => (o.status?.lastScheduleTime ? `${age(o.status.lastScheduleTime)} ago` : 'Never')]] },
  ConfigMap: { columns: [keys] },
  Secret: { columns: [['Type', o => o.type], keys] },
  HorizontalPodAutoscaler: { list: ['Target', 'Max'], columns: [['Target', o => o.spec.scaleTargetRef.name], ['Min', o => o.spec.minReplicas, 'number'], ['Max', o => o.spec.maxReplicas, 'number'], ['CPU target', o => { const v = o.spec.metrics?.[0]?.resource?.target?.averageUtilization; return v ? `${v}%` : ''; }, 'number']] },
  PodDisruptionBudget: { columns: [['Min available', o => o.spec.minAvailable, 'number'], ['Max unavailable', o => o.spec.maxUnavailable, 'number']] },
  ResourceQuota: { columns: [['CPU limit', o => o.spec.hard?.['limits.cpu'], 'number'], ['Memory limit', o => o.spec.hard?.['limits.memory'], 'number']] },
  LimitRange: { columns: [['Rules', o => o.spec.limits.length, 'number']] },
  PriorityClass: { columns: [['Value', o => o.value, 'number']] },
  Lease: { columns: [['Holder', o => o.spec.holderIdentity]] },
  MutatingWebhookConfiguration: { columns: [['Webhooks', o => o.webhooks.length, 'number']] },
  ValidatingWebhookConfiguration: { columns: [['Webhooks', o => o.webhooks.length, 'number']] },
  Service: { list: ['Type', 'Ports'], columns: [['Type', o => o.spec.type || 'ClusterIP'], ['Cluster IP', o => o.spec.clusterIP], ['Ports', o => (o.spec.ports || []).map(p => `${p.port}/${p.protocol || 'TCP'}`).join(', ')]] },
  EndpointSlice: { list: ['Endpoints'], columns: [['Endpoints', o => (o.endpoints || []).length, 'number'], ['Address type', o => o.addressType]] },
  Ingress: { list: ['Hosts'], columns: [['Hosts', o => o.spec.rules.map(r => r.host).join(', ')], ['Class', o => o.spec.ingressClassName]] },
  IngressClass: { columns: [['Controller', o => o.spec.controller]] },
  NetworkPolicy: { columns: [['Policy types', o => o.spec.policyTypes.join(', ')]] },
  PersistentVolumeClaim: { status: bound(['warn', 'Pending']), columns: [['Capacity', o => o.spec.resources.requests.storage, 'number'], ['Class', o => o.spec.storageClassName]] },
  PersistentVolume: { status: bound(['idle', 'Available']), columns: [['Capacity', o => o.spec.capacity.storage, 'number'], ['Claim', o => (o.spec.claimRef ? `${o.spec.claimRef.namespace}/${o.spec.claimRef.name}` : '')], ['Reclaim', o => o.spec.persistentVolumeReclaimPolicy]] },
  StorageClass: { list: ['Provisioner'], columns: [['Provisioner', o => o.provisioner], ['Binding', o => o.volumeBindingMode]] },
  Node: { status: nodeStatus, node: true, list: ['CPU', 'Memory', 'Version'], columns: [['Pool', poolOf], ['Version', o => o.status.nodeInfo?.kubeletVersion], ['CPU', (o, u) => u?.cpu, 'number'], ['Memory', (o, u) => u?.mem, 'number'], ['Zone', zoneOf]] },
  Namespace: { status: o => (o.metadata.deletionTimestamp ? ['idle', 'Terminating'] : ['ok', 'Active']), columns: [['Team', o => o.metadata.labels?.team]] },
  Event: { status: o => [o.type === 'Warning' ? 'warn' : 'idle', o.reason], list: ['Count'], columns: [['Object', o => `${o.involvedObject.kind}/${o.involvedObject.name}`], ['Message', o => o.message], ['Count', o => o.count || 1, 'number']] },
  ServiceAccount: { columns: [['Automount token', o => (o.automountServiceAccountToken === false ? 'No' : 'Yes')]] },
  Role: { columns: [['Rules', o => (o.rules || []).length, 'number']] },
  RoleBinding: { list: ['Role'], columns: [['Role', o => o.roleRef.name], subjects] },
  ClusterRole: { columns: [['Rules', o => (o.rules || []).length, 'number']] },
  ClusterRoleBinding: { list: ['Role'], columns: [['Role', o => o.roleRef.name], subjects] },
  CustomResourceDefinition: { status: () => ['ok', 'Established'], list: ['Kind', 'Scope'], columns: [['Group', o => o.spec.group], ['Kind', o => o.spec.names.kind], ['Version', o => o.spec.versions[0].name], ['Scope', o => o.spec.scope]] },
  Application: { status: argoStatus, list: ['Sync', 'Revision'], columns: [['Sync', o => o.status?.sync?.status || 'Unknown'], ['Repository', o => o.spec.source.repoURL.split('/').pop()], ['Revision', o => o.status?.sync?.revision || o.spec.source.targetRevision]] },
  Certificate: { status: conditionStatus, list: ['Expires in'], columns: [['Secret', o => o.spec.secretName], ['Expires in', o => (o.status?.notAfter ? `${Math.round((new Date(o.status.notAfter) - Date.now()) / 1000 / DAY)}d` : ''), 'number']] },
  ClusterIssuer: { status: conditionStatus, columns: [['Server', o => o.spec.acme?.server]] },
  Gateway: { status: conditionStatus, list: ['Address'], columns: [['Class', o => o.spec.gatewayClassName], ['Address', o => o.status?.addresses?.[0]?.value]] },
  HTTPRoute: { status: conditionStatus, list: ['Hostnames'], columns: [['Hostnames', o => (o.spec.hostnames || []).join(', ')], ['Backend', o => o.spec.rules[0].backendRefs[0].name]] },
  ScaledObject: { status: conditionStatus, columns: [['Target', o => o.spec.scaleTargetRef.name], ['Trigger', o => o.spec.triggers[0].type], ['Max', o => o.spec.maxReplicaCount, 'number']] },
  ExternalSecret: { status: conditionStatus, list: ['Store'], columns: [['Store', o => o.spec.secretStoreRef.name], ['Refresh', o => o.spec.refreshInterval]] },
};
const DEFAULT = { columns: [['Spec fields', o => Object.keys(o.spec || {}).join(', ')]] };

/** Objects on real clusters may lack any optional field, so a column that fails is simply empty. */
const guarded = (f, fallback) => (...args) => {
  try {
    return f(...args) ?? fallback;
  } catch {
    return fallback;
  }
};

/** Joins what the server says about a kind with how to show it. */
export function describeKind(kind) {
  const d = DEFINITIONS[kind.kind] || DEFAULT;
  const columns = d.columns.map(([label, value, type]) => ({ label, value: guarded(value, ''), number: type === 'number' }));
  return {
    ...kind,
    ...d,
    columns,
    list: (d.list || columns.slice(0, 2).map(c => c.label)).map(l => columns.find(c => c.label === l)),
    status: d.status && guarded(d.status, ['idle', 'Unknown']),
    workload: ['Deployment', 'StatefulSet', 'DaemonSet'].includes(kind.kind),
    editable: ['create', 'update', 'delete'].every(v => kind.verbs.includes(v)) && kind.kind !== 'Event',
  };
}

export const tally = (kind, objects) => {
  const out = { ok: 0, info: 0, warn: 0, bad: 0, idle: 0 };
  objects.forEach(o => out[kind.status(o)[0]]++);
  return out;
};

export const matches = (selector, labels = {}) => Object.entries(selector || {}).every(([k, v]) => labels[k] === v);
/** Pods that belong to a workload, a service or a node. */
export function podsFor(kind, o, pods) {
  if (kind.node) return pods.filter(p => p.spec.nodeName === o.metadata.name);
  const near = pods.filter(p => p.metadata.namespace === o.metadata.namespace);
  if (kind.kind === 'Service') return o.spec?.selector ? near.filter(p => matches(o.spec.selector, p.metadata.labels)) : [];
  if (kind.kind === 'ReplicaSet' || kind.kind === 'Job') return near.filter(p => p.metadata.ownerReferences?.some(r => r.uid === o.metadata.uid));
  return kind.workload && o.spec?.selector?.matchLabels ? near.filter(p => matches(o.spec.selector.matchLabels, p.metadata.labels)) : [];
}

export const objectPath = (cluster, key, o) => `/c/${cluster}/r/${key}/${o.metadata.namespace || '-'}/${encodeURIComponent(o.metadata.name)}`;
/** A stable key for lists. Some servers leave the uid out of events. */
export const uidOf = o => o.metadata.uid || `${o.metadata.namespace}/${o.metadata.name}`;
