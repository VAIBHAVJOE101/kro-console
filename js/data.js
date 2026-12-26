/* Sample estate: subscriptions, clusters, resource catalog, generators, metrics. All data is invented. */
/* A tenant is a Microsoft Entra directory. It holds subscriptions, and they hold clusters. */
const TENANTS = [{ id: 'retail', name: 'Example Retail', domain: 'retail.example.com' }, { id: 'digital', name: 'Example Digital', domain: 'digital.example.com' }];
const SUBS = [
  { id: 'retail-prod', tenant: 'retail', name: 'Retail Platform Production', provider: 'Azure', ref: '3f1c7a52-08de-4b61-9c0a-5d2e81b7a901', owner: 'Retail SRE', added: BOOT - 214 * DAY, budget: 41800, spend: 33120 },
  { id: 'retail-np', tenant: 'retail', name: 'Retail Platform Non-production', provider: 'Azure', ref: '8b90de14-77a3-4f0b-b5c8-12e6f09c3d44', owner: 'Retail SRE', added: BOOT - 214 * DAY, budget: 9500, spend: 8730 },
  { id: 'data', tenant: 'digital', name: 'Data and Analytics', provider: 'Azure', ref: 'c24e6b07-5a19-4d38-8e72-90fb3ac1d615', owner: 'Data Platform', added: BOOT - 131 * DAY, budget: 28000, spend: 19460 },
  { id: 'shared', tenant: 'digital', name: 'Shared Services', provider: 'Azure', ref: '51da0f39-b6c2-49e7-a184-e7703c9b2f08', owner: 'Platform Engineering', added: BOOT - 402 * DAY, budget: 12000, spend: 7015 }
];
const NEWSUBS = [
  { id: 'lending', tenant: 'digital', name: 'Payments and Lending', provider: 'Azure', ref: 'e7b3014c-9d52-4a86-bf10-46c8d5a27e93', owner: 'Lending Engineering', budget: 22000, spend: 0, clusters: [
    { id: 'aks-lending-prod-cin', env: 'prod', region: 'Central India', ver: '1.35.4', pools: { system: 3, general: 5 }, app: 'lend' }, { id: 'aks-lending-uat-cin', env: 'staging', region: 'Central India', ver: '1.35.4', pools: { system: 2, general: 2 }, app: 'lend' }, { id: 'aks-lending-legacy', env: 'prod', region: 'South India', ver: '1.31.9', pools: { system: 2, general: 3 }, app: 'lend', old: true }] },
  { id: 'mlops', tenant: 'digital', name: 'Machine Learning Workspace', provider: 'Azure', ref: '0a6df8c1-3e47-4b95-92d3-bb81f7e5046a', owner: 'Data Science', budget: 35000, spend: 0, clusters: [
    { id: 'aks-ml-gpu-cin', env: 'prod', region: 'Central India', ver: '1.34.7', pools: { system: 3, gpu: 3 }, app: 'data' }] },
  { id: 'sandbox', tenant: 'digital', name: 'Engineering Sandbox', provider: 'Azure', ref: 'b9427e60-c1f8-4c3d-8a5b-6d09e32f1c77', owner: 'Platform Engineering', budget: 3000, spend: 0, clusters: [] }
];
const CLUSTERS = [
  { id: 'aks-retail-prod-cin', sub: 'retail-prod', env: 'prod', region: 'Central India', ver: '1.35.4', pools: { system: 3, general: 14, spot: 5 }, app: 'retail', cpu: 61, mem: 68, rps: 8400 },
  { id: 'aks-retail-prod-sin', sub: 'retail-prod', env: 'prod', region: 'South India', ver: '1.35.4', pools: { system: 3, general: 9 }, app: 'retail', cpu: 47, mem: 55, rps: 4100 },
  { id: 'aks-retail-stg', sub: 'retail-np', env: 'staging', region: 'Central India', ver: '1.35.4', pools: { system: 2, general: 4 }, app: 'retail', cpu: 28, mem: 41, rps: 220 },
  { id: 'aks-retail-dev', sub: 'retail-np', env: 'dev', region: 'Central India', ver: '1.35.4', pools: { system: 1, general: 3 }, app: 'retail', cpu: 22, mem: 37, rps: 46 },
  { id: 'aks-data-prod-cin', sub: 'data', env: 'prod', region: 'Central India', ver: '1.34.7', pools: { system: 3, general: 6, memory: 4 }, app: 'data', cpu: 72, mem: 79, rps: 1350 },
  { id: 'aks-data-dev', sub: 'data', env: 'dev', region: 'Central India', ver: '1.34.7', pools: { system: 1, general: 2 }, app: 'data', cpu: 19, mem: 33, rps: 18 },
  { id: 'aks-shared-prod', sub: 'shared', env: 'prod', region: 'Central India', ver: '1.33.11', pools: { system: 3, general: 5 }, app: 'shared', cpu: 38, mem: 49, rps: 960 }
];
CLUSTERS.forEach(c => { c.added = BOOT - (60 + hash(c.id) % 300) * DAY; c.agent = 'Connected'; });
const cl = id => CLUSTERS.find(c => c.id === id), subOf = id => SUBS.find(s => s.id === id);
const envPill = e => e === 'prod' ? '<span class="pill prod">Production</span>' : `<span class="pill env">${e === 'dev' ? 'Development' : 'Staging'}</span>`;

/* ---------- workloads per estate ---------- */
// ns, name, kind, replicas, image, port, memMi, cpuM, flags
const COMMON = [
  ['kube-system', 'coredns', 'Deployment', 3, 'mcr.microsoft.com/oss/kubernetes/coredns:v1.12.1', 53, 70, 20], ['kube-system', 'metrics-server', 'Deployment', 2, 'mcr.microsoft.com/oss/kubernetes/metrics-server:v0.7.2', 4443, 60, 15],
  ['kube-system', 'azure-cns', 'DaemonSet', 0, 'mcr.microsoft.com/containernetworking/azure-cns:v1.6.21', 10090, 40, 12], ['kube-system', 'kube-proxy', 'DaemonSet', 0, 'mcr.microsoft.com/oss/kubernetes/kube-proxy:v1.35.4', 10249, 35, 8],
  ['monitoring', 'prometheus-k8s', 'StatefulSet', 2, 'quay.io/prometheus/prometheus:v3.4.0', 9090, 2900, 420], ['monitoring', 'node-exporter', 'DaemonSet', 0, 'quay.io/prometheus/node-exporter:v1.9.1', 9100, 24, 6], ['monitoring', 'kube-state-metrics', 'Deployment', 1, 'registry.k8s.io/kube-state-metrics/kube-state-metrics:v2.15.0', 8080, 80, 14],
  ['cert-manager', 'cert-manager', 'Deployment', 2, 'quay.io/jetstack/cert-manager-controller:v1.18.2', 9402, 75, 9], ['gateway-system', 'envoy-gateway', 'Deployment', 2, 'docker.io/envoyproxy/gateway:v1.4.2', 18000, 140, 60],
  ['kro-system', 'kro-agent', 'Deployment', 1, 'registry.example.com/platform/kro-agent:2.8.1', 8443, 90, 18]
];
const APPS = {
  retail: [['checkout', 'checkout-api', 'Deployment', 4, 'registry.example.com/retail/checkout-api:4.18.0', 8080, 340, 260], ['checkout', 'cart', 'Deployment', 3, 'registry.example.com/retail/cart:2.9.3', 8080, 190, 120], ['checkout', 'checkout-redis', 'StatefulSet', 3, 'docker.io/library/redis:7.4', 6379, 410, 90], ['checkout', 'order-worker', 'Deployment', 3, 'registry.example.com/retail/order-worker:4.17.2', 9000, 220, 140],
    ['payments', 'payments-api', 'Deployment', 4, 'registry.example.com/pay/payments-api:7.2.1', 8443, 310, 210], ['payments', 'ledger', 'Deployment', 2, 'registry.example.com/pay/ledger:3.4.0', 8080, 280, 95], ['payments', 'fraud-scorer', 'Deployment', 3, 'registry.example.com/pay/fraud-scorer:1.12.5', 8500, 720, 380],
    ['catalog', 'catalog-api', 'Deployment', 5, 'registry.example.com/retail/catalog-api:9.1.4', 8080, 260, 230], ['catalog', 'search', 'StatefulSet', 3, 'docker.io/opensearchproject/opensearch:2.19.1', 9200, 2300, 510], ['catalog', 'image-resizer', 'Deployment', 2, 'registry.example.com/retail/image-resizer:1.6.0', 8080, 330, 170],
    ['storefront', 'web', 'Deployment', 6, 'registry.example.com/retail/web:2026.12.3', 3000, 240, 160], ['identity', 'auth-gateway', 'Deployment', 3, 'registry.example.com/id/auth-gateway:5.0.7', 8080, 180, 110], ['argocd', 'argocd-server', 'Deployment', 2, 'quay.io/argoproj/argocd:v3.0.11', 8080, 150, 40]],
  data: [['streaming', 'kafka', 'StatefulSet', 5, 'quay.io/strimzi/kafka:0.46.0-kafka-4.0.0', 9092, 4200, 760], ['streaming', 'schema-registry', 'Deployment', 2, 'docker.io/confluentinc/cp-schema-registry:7.9.1', 8081, 480, 60], ['analytics', 'trino-coordinator', 'Deployment', 1, 'docker.io/trinodb/trino:475', 8080, 5100, 900], ['analytics', 'trino-worker', 'Deployment', 6, 'docker.io/trinodb/trino:475', 8080, 7400, 1800],
    ['orchestration', 'airflow-scheduler', 'Deployment', 2, 'docker.io/apache/airflow:3.0.2', 8793, 690, 210], ['orchestration', 'airflow-web', 'Deployment', 2, 'docker.io/apache/airflow:3.0.2', 8080, 520, 80], ['analytics', 'superset', 'Deployment', 2, 'docker.io/apache/superset:5.0.0', 8088, 610, 95]],
  shared: [['argocd', 'argocd-server', 'Deployment', 2, 'quay.io/argoproj/argocd:v3.0.11', 8080, 150, 40], ['argocd', 'argocd-repo-server', 'Deployment', 2, 'quay.io/argoproj/argocd:v3.0.11', 8081, 420, 120], ['vault', 'vault', 'StatefulSet', 3, 'docker.io/hashicorp/vault:1.19.4', 8200, 260, 45], ['registry', 'harbor-core', 'Deployment', 2, 'docker.io/goharbor/harbor-core:v2.13.1', 8080, 210, 50], ['registry', 'harbor-registry', 'Deployment', 2, 'docker.io/goharbor/registry-photon:v2.13.1', 5000, 190, 70], ['observability', 'loki', 'StatefulSet', 3, 'docker.io/grafana/loki:3.5.0', 3100, 1800, 340], ['observability', 'tempo', 'StatefulSet', 2, 'docker.io/grafana/tempo:2.7.2', 3200, 900, 180]],
  lend: [['origination', 'loan-api', 'Deployment', 3, 'registry.example.com/lend/loan-api:2.3.0', 8080, 300, 140], ['origination', 'kyc-worker', 'Deployment', 2, 'registry.example.com/lend/kyc-worker:1.9.4', 9000, 260, 90], ['servicing', 'emi-scheduler', 'Deployment', 2, 'registry.example.com/lend/emi-scheduler:1.1.8', 8080, 180, 40]]
};
const JOBS = { retail: [['checkout', 'abandoned-cart-email', '*/30 * * * *'], ['payments', 'settlement-export', '15 1 * * *'], ['catalog', 'reindex-search', '0 3 * * *']], data: [['orchestration', 'warehouse-compaction', '0 */4 * * *'], ['streaming', 'topic-retention-audit', '30 2 * * *']], shared: [['vault', 'vault-snapshot', '0 * * * *'], ['registry', 'image-gc', '0 4 * * 0']], lend: [['servicing', 'emi-reminders', '0 9 * * *']] };

/* ---------- resource catalog ---------- */
const readyOf = o => o.kind === 'DaemonSet' ? [o.status.numberReady || 0, o.status.desiredNumberScheduled || 0] : [o.status?.readyReplicas || 0, o.spec?.replicas ?? 1];
const wlStatus = o => { const [a, b] = readyOf(o); return b === 0 ? ['idle', 'Scaled to 0'] : a >= b ? ['ok', 'Healthy'] : a === 0 ? ['bad', 'Unavailable'] : ['warn', 'Degraded']; };
function podStatus(o) {
  if (o.metadata.deletionTimestamp) return ['idle', 'Terminating']; const w = o.status.containerStatuses?.[0]?.state?.waiting?.reason;
  if (w) return [w === 'ContainerCreating' ? 'info' : 'bad', w]; const p = o.status.phase; return [{ Running: 'ok', Succeeded: 'idle', Pending: 'warn', Failed: 'bad' }[p] || 'idle', p === 'Succeeded' ? 'Completed' : p];
}
const imgs = o => (o.spec?.template?.spec || o.spec || {}).containers?.map(c => c.image.split('/').pop()).join(', ') || '';
const cond = (o, t) => o.status?.conditions?.find(c => c.type === t);
const readySt = o => { const c = cond(o, 'Ready') || cond(o, 'Accepted') || cond(o, 'Programmed'); return !c ? ['idle', 'Unknown'] : c.status === 'True' ? ['ok', c.type] : ['bad', c.reason || 'Not ready']; };
const C = (l, f, n) => ({ l, f, n });
const K = (kind, plural, group, version, ns, cat, short, cols, x = {}) => ({ kind, plural, group, version, ns, cat, short, cols, gv: group ? group + '/' + version : version, key: group && cat === 'Custom resources' ? plural + '.' + group : plural, verbs: x.verbs || ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete'], ...x });
const dataCol = C('Keys', o => Object.keys(o.data || {}).length, 1);
const KINDS = [
  K('Pod', 'pods', '', 'v1', 1, 'Workloads', 'po', [C('Ready', o => { const s = o.status.containerStatuses || []; return s.filter(x => x.ready).length + '/' + s.length; }), C('Restarts', o => o.status.containerStatuses?.[0]?.restartCount || 0, 1), C('CPU', o => podUse(o).cpu, 1), C('Memory', o => podUse(o).mem, 1), C('Node', o => o.spec.nodeName || '')], { st: podStatus, logs: 1, exec: 1, grp: 'workloads' }),
  K('Deployment', 'deployments', 'apps', 'v1', 1, 'Workloads', 'deploy', [C('Ready', o => readyOf(o).join('/')), C('Strategy', o => o.spec.strategy?.type || 'RollingUpdate'), C('Images', imgs)], { st: wlStatus, scale: 1, restart: 1, logs: 1 }),
  K('StatefulSet', 'statefulsets', 'apps', 'v1', 1, 'Workloads', 'sts', [C('Ready', o => readyOf(o).join('/')), C('Service', o => o.spec.serviceName), C('Images', imgs)], { st: wlStatus, scale: 1, restart: 1, logs: 1 }),
  K('DaemonSet', 'daemonsets', 'apps', 'v1', 1, 'Workloads', 'ds', [C('Ready', o => readyOf(o).join('/')), C('Images', imgs)], { st: wlStatus, restart: 1, logs: 1 }),
  K('ReplicaSet', 'replicasets', 'apps', 'v1', 1, 'Workloads', 'rs', [C('Desired', o => o.spec.replicas, 1), C('Ready', o => o.status.readyReplicas || 0, 1), C('Owner', o => o.metadata.ownerReferences?.[0]?.name || '')], { scale: 1 }),
  K('ReplicationController', 'replicationcontrollers', '', 'v1', 1, 'Workloads', 'rc', [C('Desired', o => o.spec.replicas, 1)], { scale: 1 }),
  K('Job', 'jobs', 'batch', 'v1', 1, 'Workloads', '', [C('Completions', o => `${o.status.succeeded || 0}/${o.spec.completions || 1}`), C('Duration', o => o.status.completionTime ? Math.round((new Date(o.status.completionTime) - new Date(o.status.startTime)) / 1000) + 's' : 'Running')], { st: o => o.status.succeeded ? ['ok', 'Complete'] : o.status.failed ? ['bad', 'Failed'] : ['info', 'Running'] }),
  K('CronJob', 'cronjobs', 'batch', 'v1', 1, 'Workloads', 'cj', [C('Schedule', o => o.spec.schedule), C('Last run', o => o.status?.lastScheduleTime ? age(o.status.lastScheduleTime) + ' ago' : 'Never')], { st: o => o.spec.suspend ? ['idle', 'Suspended'] : ['ok', 'Scheduled'], cron: 1 }),
  K('ConfigMap', 'configmaps', '', 'v1', 1, 'Configuration', 'cm', [dataCol]),
  K('Secret', 'secrets', '', 'v1', 1, 'Configuration', '', [C('Type', o => o.type), dataCol], { grp: 'secrets' }),
  K('HorizontalPodAutoscaler', 'horizontalpodautoscalers', 'autoscaling', 'v2', 1, 'Configuration', 'hpa', [C('Target', o => o.spec.scaleTargetRef.name), C('Min', o => o.spec.minReplicas, 1), C('Max', o => o.spec.maxReplicas, 1), C('CPU target', o => (o.spec.metrics?.[0]?.resource?.target?.averageUtilization || 0) + '%', 1)]),
  K('PodDisruptionBudget', 'poddisruptionbudgets', 'policy', 'v1', 1, 'Configuration', 'pdb', [C('Min available', o => o.spec.minAvailable ?? '', 1)]),
  K('ResourceQuota', 'resourcequotas', '', 'v1', 1, 'Configuration', 'quota', [C('CPU limit', o => o.spec.hard['limits.cpu'], 1), C('Memory limit', o => o.spec.hard['limits.memory'], 1)]),
  K('LimitRange', 'limitranges', '', 'v1', 1, 'Configuration', 'limits', [C('Rules', o => o.spec.limits.length, 1)]),
  K('PriorityClass', 'priorityclasses', 'scheduling.k8s.io', 'v1', 0, 'Configuration', 'pc', [C('Value', o => o.value, 1)]),
  K('Lease', 'leases', 'coordination.k8s.io', 'v1', 1, 'Configuration', '', [C('Holder', o => o.spec.holderIdentity)]),
  K('MutatingWebhookConfiguration', 'mutatingwebhookconfigurations', 'admissionregistration.k8s.io', 'v1', 0, 'Configuration', '', [C('Webhooks', o => o.webhooks.length, 1)]),
  K('ValidatingWebhookConfiguration', 'validatingwebhookconfigurations', 'admissionregistration.k8s.io', 'v1', 0, 'Configuration', '', [C('Webhooks', o => o.webhooks.length, 1)]),
  K('Service', 'services', '', 'v1', 1, 'Network', 'svc', [C('Type', o => o.spec.type || 'ClusterIP'), C('Cluster IP', o => o.spec.clusterIP || ''), C('Ports', o => (o.spec.ports || []).map(p => `${p.port}/${p.protocol || 'TCP'}`).join(', '))], { pf: 1 }),
  K('EndpointSlice', 'endpointslices', 'discovery.k8s.io', 'v1', 1, 'Network', '', [C('Endpoints', o => o.endpoints.length, 1), C('Address type', o => o.addressType)]),
  K('Ingress', 'ingresses', 'networking.k8s.io', 'v1', 1, 'Network', 'ing', [C('Hosts', o => o.spec.rules.map(r => r.host).join(', ')), C('Class', o => o.spec.ingressClassName)]),
  K('IngressClass', 'ingressclasses', 'networking.k8s.io', 'v1', 0, 'Network', '', [C('Controller', o => o.spec.controller)]),
  K('NetworkPolicy', 'networkpolicies', 'networking.k8s.io', 'v1', 1, 'Network', 'netpol', [C('Policy types', o => o.spec.policyTypes.join(', '))]),
  K('PersistentVolumeClaim', 'persistentvolumeclaims', '', 'v1', 1, 'Storage', 'pvc', [C('Capacity', o => o.spec.resources.requests.storage, 1), C('Class', o => o.spec.storageClassName), C('Used', o => pvcUse(o) + '%', 1)], { st: o => o.status?.phase === 'Bound' ? ['ok', 'Bound'] : ['warn', 'Pending'] }),
  K('PersistentVolume', 'persistentvolumes', '', 'v1', 0, 'Storage', 'pv', [C('Capacity', o => o.spec.capacity.storage, 1), C('Claim', o => o.spec.claimRef ? o.spec.claimRef.namespace + '/' + o.spec.claimRef.name : ''), C('Reclaim', o => o.spec.persistentVolumeReclaimPolicy)], { st: o => o.status?.phase === 'Bound' ? ['ok', 'Bound'] : ['idle', 'Available'] }),
  K('StorageClass', 'storageclasses', 'storage.k8s.io', 'v1', 0, 'Storage', 'sc', [C('Provisioner', o => o.provisioner), C('Binding', o => o.volumeBindingMode)]),
  K('Node', 'nodes', '', 'v1', 0, 'Cluster', 'no', [C('Pool', o => o.metadata.labels.agentpool), C('Version', o => o.status.nodeInfo.kubeletVersion), C('CPU', o => nodeUse(o).cpu + '%', 1), C('Memory', o => nodeUse(o).mem + '%', 1), C('Zone', o => o.metadata.labels['topology.kubernetes.io/zone'])], { st: o => cond(o, 'Ready').status !== 'True' ? ['bad', 'NotReady'] : o.spec.unschedulable ? ['warn', 'Cordoned'] : ['ok', 'Ready'], grp: 'cluster', node: 1 }),
  K('Namespace', 'namespaces', '', 'v1', 0, 'Cluster', 'ns', [C('Team', o => o.metadata.labels?.team || '')], { st: o => o.metadata.deletionTimestamp ? ['idle', 'Terminating'] : ['ok', 'Active'], grp: 'cluster' }),
  K('Event', 'events', '', 'v1', 1, 'Cluster', 'ev', [C('Object', o => o.involvedObject.kind + '/' + o.involvedObject.name), C('Message', o => o.message), C('Count', o => o.count, 1)], { st: o => o.type === 'Warning' ? ['warn', o.reason] : ['idle', o.reason], verbs: ['get', 'list', 'watch'], grp: 'workloads' }),
  K('ServiceAccount', 'serviceaccounts', '', 'v1', 1, 'Access control', 'sa', [C('Automount token', o => o.automountServiceAccountToken === false ? 'No' : 'Yes')]),
  K('Role', 'roles', 'rbac.authorization.k8s.io', 'v1', 1, 'Access control', '', [C('Rules', o => o.rules.length, 1)]),
  K('RoleBinding', 'rolebindings', 'rbac.authorization.k8s.io', 'v1', 1, 'Access control', '', [C('Role', o => o.roleRef.name), C('Subjects', o => o.subjects.map(s => s.name).join(', '))]),
  K('ClusterRole', 'clusterroles', 'rbac.authorization.k8s.io', 'v1', 0, 'Access control', '', [C('Rules', o => o.rules.length, 1)]),
  K('ClusterRoleBinding', 'clusterrolebindings', 'rbac.authorization.k8s.io', 'v1', 0, 'Access control', '', [C('Role', o => o.roleRef.name), C('Subjects', o => o.subjects.map(s => s.name).join(', '))]),
  K('CustomResourceDefinition', 'customresourcedefinitions', 'apiextensions.k8s.io', 'v1', 0, 'Definitions', 'crd', [C('Group', o => o.spec.group), C('Kind', o => o.spec.names.kind), C('Version', o => o.spec.versions[0].name), C('Scope', o => o.spec.scope)], { grp: 'custom', st: () => ['ok', 'Established'] }),
  K('Application', 'applications', 'argoproj.io', 'v1alpha1', 1, 'Custom resources', 'app', [C('Sync', o => o.status?.sync?.status || 'Unknown'), C('Repository', o => o.spec.source.repoURL.split('/').pop()), C('Revision', o => o.status?.sync?.revision || o.spec.source.targetRevision)], { st: o => { const h = o.status?.health?.status; return [h === 'Healthy' ? 'ok' : h === 'Degraded' ? 'bad' : 'info', h || 'Progressing']; } }),
  K('Certificate', 'certificates', 'cert-manager.io', 'v1', 1, 'Custom resources', 'cert', [C('Secret', o => o.spec.secretName), C('Expires in', o => o.status?.notAfter ? Math.round((new Date(o.status.notAfter) - Date.now()) / DAY) + 'd' : '', 1)], { st: readySt }),
  K('ClusterIssuer', 'clusterissuers', 'cert-manager.io', 'v1', 0, 'Custom resources', '', [C('Server', o => o.spec.acme?.server || '')], { st: readySt }),
  K('Gateway', 'gateways', 'gateway.networking.k8s.io', 'v1', 1, 'Custom resources', 'gtw', [C('Class', o => o.spec.gatewayClassName), C('Address', o => o.status?.addresses?.[0]?.value || '')], { st: readySt }),
  K('HTTPRoute', 'httproutes', 'gateway.networking.k8s.io', 'v1', 1, 'Custom resources', '', [C('Hostnames', o => o.spec.hostnames.join(', ')), C('Backend', o => o.spec.rules[0].backendRefs[0].name)], { st: readySt }),
  K('PrometheusRule', 'prometheusrules', 'monitoring.coreos.com', 'v1', 1, 'Custom resources', 'promrule', [C('Groups', o => o.spec.groups.length, 1)]),
  K('ServiceMonitor', 'servicemonitors', 'monitoring.coreos.com', 'v1', 1, 'Custom resources', 'smon', [C('Interval', o => o.spec.endpoints[0].interval)]),
  K('ScaledObject', 'scaledobjects', 'keda.sh', 'v1alpha1', 1, 'Custom resources', 'so', [C('Target', o => o.spec.scaleTargetRef.name), C('Trigger', o => o.spec.triggers[0].type), C('Max', o => o.spec.maxReplicaCount, 1)], { st: readySt }),
  K('ExternalSecret', 'externalsecrets', 'external-secrets.io', 'v1', 1, 'Custom resources', 'es', [C('Store', o => o.spec.secretStoreRef.name), C('Refresh', o => o.spec.refreshInterval)], { st: readySt })
];
const GRP = { Workloads: 'workloads', Configuration: 'config', Network: 'network', Storage: 'storage', Cluster: 'cluster', 'Access control': 'access', Definitions: 'custom', 'Custom resources': 'custom' };
KINDS.forEach(k => k.grp = k.grp || GRP[k.cat]);
const CATS = [['Workloads', 'work'], ['Configuration', 'conf'], ['Network', 'net'], ['Storage', 'disk'], ['Cluster', 'node'], ['Access control', 'shield'], ['Custom resources', 'puzzle']];
/** Kinds available on a cluster, including any discovered from CRDs created at run time. */
const EXTRA = {}; // clusterId -> [kind defs]
const kindsOf = c => KINDS.concat(EXTRA[c] || []);
const kd = (c, key) => kindsOf(c).find(k => k.key === key);
const kdKind = (c, kind, gv) => kindsOf(c).find(k => k.kind === kind && (!gv || k.gv === gv));
function kindFromCrd(crd) {
  const s = crd.spec, v = s.versions[0].name;
  return K(s.names.kind, s.names.plural, s.group, v, s.scope === 'Namespaced' ? 1 : 0, 'Custom resources', s.names.shortNames?.[0] || '', [C('Spec fields', o => Object.keys(o.spec || {}).join(', '))], { grp: 'custom' });
}

/* ---------- generators ---------- */
const DB = {}, EV = {};
const res = (c, key) => (gen(c), DB[c][key] || (DB[c][key] = []));
const find = (c, key, ns, name) => res(c, key).find(o => o.metadata.name === name && (o.metadata.namespace || '') === (ns || ''));
const SYSNS = { 'kube-system': 'platform', monitoring: 'platform', 'cert-manager': 'platform', 'gateway-system': 'platform', 'kro-system': 'platform', argocd: 'platform' };
const memLimit = o => { const l = (o.spec.template?.spec || o.spec).containers?.[0]?.resources?.limits?.memory || '512Mi'; const n = parseFloat(l); return /Gi/.test(l) ? n * 1024 : /Mi/.test(l) ? n : n / 1048576; };
const NEED = {}; // "cluster/ns/name" -> {mem,cpu}
const BADIMG = 'registry.example.com/retail/image-resizer:1.7.0-rc';

function newPod(c, owner, o = {}) {
  const r = rng(owner.metadata.name + Math.random()), kind = owner.kind, m = owner.metadata, t = clone(owner.spec.template.spec);
  const name = o.name || `${m.name}-${kind === 'Deployment' ? o.hash + '-' : ''}${sfx(r, 5)}`;
  const nodes = DB[c].nodes.filter(n => !n.spec.unschedulable && cond(n, 'Ready').status === 'True');
  const use = NEED[`${c}/${m.namespace}/${m.name}`] || { mem: 120, cpu: 40 };
  const cn = t.containers[0], id = 'containerd://' + uid(r).replace(/-/g, '');
  const oom = memLimit(owner) < use.mem, badimg = cn.image === BADIMG || /:(broken|bad)/.test(cn.image);
  const ts = o.at || Date.now();
  const p = { apiVersion: 'v1', kind: 'Pod', metadata: { name, namespace: m.namespace, uid: uid(r), creationTimestamp: iso(ts), labels: { ...owner.spec.template.metadata.labels, ...(o.hash ? { 'pod-template-hash': o.hash } : {}) }, ownerReferences: [{ apiVersion: 'apps/v1', kind: kind === 'Deployment' ? 'ReplicaSet' : kind, name: kind === 'Deployment' ? `${m.name}-${o.hash}` : m.name, uid: m.uid, controller: true }] }, spec: { ...t, nodeName: o.node || (nodes.length ? pick(r, nodes).metadata.name : '') }, status: { phase: 'Pending', podIP: `10.${240 + hash(c) % 8}.${Math.floor(r() * 30)}.${Math.floor(r() * 250) + 2}`, containerStatuses: [{ name: cn.name, image: cn.image, containerID: id, ready: false, restartCount: 0, state: { waiting: { reason: 'ContainerCreating' } } }] } };
  Object.defineProperty(p, '_', { value: { owner: m.uid, oom, badimg, ...use }, enumerable: false });
  if (o.ready) settle(p, r);
  return p;
}
function settle(p, r = Math.random) {
  const s = p.status.containerStatuses[0];
  if (p._.badimg) { s.state = { waiting: { reason: 'ImagePullBackOff', message: `Back-off pulling image "${s.image}": not found` } }; return; }
  p.status.phase = 'Running'; p.status.startTime = p.metadata.creationTimestamp;
  if (p._.oom) { s.restartCount = 9 + Math.floor(r() * 6); s.state = { waiting: { reason: 'CrashLoopBackOff', message: 'back-off 5m0s restarting failed container' } }; s.lastState = { terminated: { reason: 'OOMKilled', exitCode: 137 } }; return; }
  s.ready = true; s.state = { running: { startedAt: p.metadata.creationTimestamp } };
}
const podsOf = (c, o) => { const u = o.kind === 'ReplicaSet' ? null : o.metadata.uid; return res(c, 'pods').filter(p => u ? p._?.owner === u : p.metadata.ownerReferences?.[0]?.name === o.metadata.name); };
function syncStatus(c, o) {
  const ps = podsOf(c, o).filter(p => !p.metadata.deletionTimestamp), rd = ps.filter(p => p.status.containerStatuses?.[0]?.ready).length;
  if (o.kind === 'DaemonSet') o.status = { ...o.status, desiredNumberScheduled: DB[c].nodes.length, currentNumberScheduled: ps.length, numberReady: rd };
  else o.status = { ...o.status, replicas: ps.length, readyReplicas: rd, availableReplicas: rd };
  if (o.kind === 'Deployment') for (const rs of DB[c].replicasets) if (rs.metadata.ownerReferences?.[0]?.uid === o.metadata.uid) { const cur = rs.metadata.labels['pod-template-hash'] === o._h.hash; rs.spec.replicas = cur ? o.spec.replicas : 0; rs.status = { replicas: cur ? ps.length : 0, readyReplicas: cur ? rd : 0 }; }
}
function makeRs(c, d, at) {
  const r = rng(d.metadata.uid + at); const h = sfx(r, 9); if (!d._h) Object.defineProperty(d, '_h', { value: {}, enumerable: false, configurable: true }); d._h.hash = h; d._h.tpl = JSON.stringify(d.spec.template);
  DB[c].replicasets.unshift({ apiVersion: 'apps/v1', kind: 'ReplicaSet', metadata: { name: d.metadata.name + '-' + h, namespace: d.metadata.namespace, uid: uid(r), creationTimestamp: iso(at), labels: { app: d.metadata.name, 'pod-template-hash': h }, ownerReferences: [{ apiVersion: 'apps/v1', kind: 'Deployment', name: d.metadata.name, uid: d.metadata.uid, controller: true }] }, spec: { replicas: d.spec.replicas, selector: { matchLabels: { app: d.metadata.name } }, template: clone(d.spec.template) }, status: {} });
  return h;
}
const addEvent = (c, type, reason, obj, message, at = Date.now(), count = 1) => { DB[c].events.unshift({ apiVersion: 'v1', kind: 'Event', metadata: { name: obj.metadata.name + '.' + Math.random().toString(16).slice(2, 14), namespace: obj.metadata.namespace || 'default', creationTimestamp: iso(at) }, type, reason, message, count, involvedObject: { kind: obj.kind, name: obj.metadata.name, namespace: obj.metadata.namespace }, source: { component: { Scheduled: 'default-scheduler', ScalingReplicaSet: 'deployment-controller' }[reason] || 'kubelet' }, lastTimestamp: iso(at) }); };

function gen(id) {
  if (DB[id]) return; const c = cl(id), r = rng(id), D = DB[id] = {}; KINDS.forEach(k => D[k.key] = []);
  const meta = (name, ns, d = 20 + r() * 200, labels) => ({ name, ...(ns ? { namespace: ns } : {}), uid: uid(r), resourceVersion: String(4e6 + Math.floor(r() * 9e6)), creationTimestamp: iso(BOOT - d * DAY), ...(labels ? { labels } : {}) });
  const put = (key, o) => { D[key].push(o); return o; }, small = c.env !== 'prod';
  let vm = 0; for (const [pool, n] of Object.entries(c.pools)) { const base = 10000000 + hash(id + pool) % 89999999; for (let i = 0; i < n; i++) { const size = { system: ['Standard_D4s_v5', 4, 16], general: ['Standard_D8s_v5', 8, 32], spot: ['Standard_D8as_v5', 8, 32], memory: ['Standard_E16s_v5', 16, 128], gpu: ['Standard_NC24ads_A100_v4', 24, 220] }[pool];
    const bad = id === 'aks-shared-prod' && pool === 'general' && i === 3;
    put('nodes', { apiVersion: 'v1', kind: 'Node', metadata: { ...meta(`aks-${pool}-${base}-vmss${i.toString(36).padStart(6, '0')}`, '', 5 + r() * 40), labels: { agentpool: pool, 'kubernetes.io/os': 'linux', 'kubernetes.azure.com/mode': pool === 'system' ? 'system' : 'user', 'node.kubernetes.io/instance-type': size[0], 'topology.kubernetes.io/zone': `${c.region.toLowerCase().replace(' ', '')}-${vm++ % 3 + 1}` } }, spec: { providerID: `azure:///subscriptions/${(subOf(c.sub) || {}).ref}/vmss/${pool}/${i}`, ...(pool === 'spot' ? { taints: [{ key: 'kubernetes.azure.com/scalesetpriority', value: 'spot', effect: 'NoSchedule' }] } : {}) }, status: { capacity: { cpu: String(size[1]), memory: size[2] + 'Gi', pods: '110' }, conditions: [{ type: 'MemoryPressure', status: 'False' }, { type: 'DiskPressure', status: bad ? 'True' : 'False' }, { type: 'Ready', status: bad ? 'Unknown' : 'True', reason: bad ? 'NodeStatusUnknown' : 'KubeletReady' }], nodeInfo: { kubeletVersion: 'v' + c.ver, osImage: 'Azure Linux 3.0', containerRuntimeVersion: 'containerd://2.0.5', architecture: 'amd64' } } }); } }
  const apps = COMMON.concat(APPS[c.app]), nss = ['default', ...new Set(apps.map(a => a[0]))];
  for (const n of nss) { const team = SYSNS[n] || n; put('namespaces', { apiVersion: 'v1', kind: 'Namespace', metadata: { ...meta(n, '', 200), labels: { 'kubernetes.io/metadata.name': n, team: n === 'default' ? '' : team } }, spec: { finalizers: ['kubernetes'] }, status: { phase: 'Active' } });
    put('serviceaccounts', { apiVersion: 'v1', kind: 'ServiceAccount', metadata: meta('default', n, 200), automountServiceAccountToken: false }); put('configmaps', { apiVersion: 'v1', kind: 'ConfigMap', metadata: meta('kube-root-ca.crt', n, 200), data: { 'ca.crt': '-----BEGIN CERTIFICATE-----\n(sample certificate)\n-----END CERTIFICATE-----\n' } });
    if (!SYSNS[n] && n !== 'default') { put('resourcequotas', { apiVersion: 'v1', kind: 'ResourceQuota', metadata: meta('team-quota', n), spec: { hard: { 'limits.cpu': small ? '16' : '64', 'limits.memory': small ? '32Gi' : '128Gi', pods: '80' } } }); put('limitranges', { apiVersion: 'v1', kind: 'LimitRange', metadata: meta('container-defaults', n), spec: { limits: [{ type: 'Container', default: { cpu: '500m', memory: '512Mi' }, defaultRequest: { cpu: '100m', memory: '128Mi' } }] } }); put('networkpolicies', { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: meta('default-deny-ingress', n), spec: { podSelector: {}, policyTypes: ['Ingress'] } });
      put('roles', { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'Role', metadata: meta('kro:developer', n), rules: [{ apiGroups: ['', 'apps'], resources: ['pods', 'pods/log', 'deployments'], verbs: ['get', 'list', 'watch', 'update', 'patch'] }] }); put('rolebindings', { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'RoleBinding', metadata: meta('kro:' + n + '-developers', n), roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'kro:developer' }, subjects: [{ kind: 'Group', name: n + '-developers', apiGroup: 'rbac.authorization.k8s.io' }] }); } }
  for (const [ns, name, kind, rep0, image0, port, mem, cpu] of apps) {
    const rep = kind === 'DaemonSet' ? 0 : c.env === 'dev' ? 1 : c.env === 'staging' ? Math.min(2, rep0) : rep0, incident = id === 'aks-retail-prod-cin' && name === 'checkout-api';
    const image = id === 'aks-retail-dev' && name === 'image-resizer' ? BADIMG : image0; NEED[`${id}/${ns}/${name}`] = { mem, cpu };
    const lim = incident ? 256 : [256, 512, 1024, 2048, 4096, 8192, 16384].find(x => x > mem * 1.35), at = incident ? 43 / 1440 : 1 + r() * 25, labels = { app: name, 'app.kubernetes.io/part-of': ns };
    const o = { apiVersion: 'apps/v1', kind, metadata: { ...meta(name, ns, 40 + r() * 200, labels), generation: 3 + Math.floor(r() * 30), annotations: { 'app.kubernetes.io/managed-by': 'argocd' } }, spec: { ...(kind === 'DaemonSet' ? {} : { replicas: rep }), selector: { matchLabels: { app: name } }, ...(kind === 'StatefulSet' ? { serviceName: name } : {}), ...(kind === 'Deployment' ? { strategy: { type: 'RollingUpdate', rollingUpdate: { maxSurge: '25%', maxUnavailable: 0 } } } : {}),
      template: { metadata: { labels }, spec: { serviceAccountName: SYSNS[ns] ? name : 'default', containers: [{ name, image, ports: [{ containerPort: port, name: 'main' }], ...(ns !== 'kube-system' ? { envFrom: [{ configMapRef: { name: name + '-config' } }] } : {}), resources: { requests: { cpu: cpu + 'm', memory: (incident ? 192 : Math.min(mem, lim)) + 'Mi' }, limits: { memory: lim >= 1024 ? lim / 1024 + 'Gi' : lim + 'Mi' } }, readinessProbe: { httpGet: { path: '/healthz', port }, periodSeconds: 10 } }] } } }, status: {} };
    put({ Deployment: 'deployments', StatefulSet: 'statefulsets', DaemonSet: 'daemonsets' }[kind], o);
    let h; if (kind === 'Deployment') { const cur = clone(o.spec.template); if (incident) o.spec.template.spec.containers[0].image = image.replace('4.18.0', '4.17.6'); makeRs(id, o, BOOT - 9 * DAY); o.spec.template = cur; h = makeRs(id, o, BOOT - at * DAY); }
    if (kind === 'DaemonSet') D.nodes.forEach(n => put('pods', newPod(id, o, { node: n.metadata.name, at: +new Date(n.metadata.creationTimestamp) + 6e4, ready: cond(n, 'Ready').status === 'True' })));
    else for (let i = 0; i < rep; i++) { const p = newPod(id, o, { hash: h, name: kind === 'StatefulSet' ? `${name}-${i}` : '', at: BOOT - at * DAY + i * 14e3, ready: true }); if (!p._.oom && r() < .1) p.status.containerStatuses[0].restartCount = 1 + Math.floor(r() * 3); put('pods', p); }
    syncStatus(id, o);
    const ip = `10.0.${Math.floor(r() * 250)}.${2 + Math.floor(r() * 250)}`;
    put('services', { apiVersion: 'v1', kind: 'Service', metadata: meta(name, ns, 100, { app: name }), spec: { type: name === 'envoy-gateway' ? 'LoadBalancer' : 'ClusterIP', clusterIP: kind === 'StatefulSet' ? 'None' : ip, selector: { app: name }, ports: [{ name: 'main', port: port === 8080 ? 80 : port, targetPort: port, protocol: name === 'coredns' ? 'UDP' : 'TCP' }] } });
    put('endpointslices', { apiVersion: 'discovery.k8s.io/v1', kind: 'EndpointSlice', metadata: meta(name + '-' + sfx(r, 5), ns), addressType: 'IPv4', endpoints: podsOf(id, o).filter(p => p.status.containerStatuses[0].ready).map(p => ({ addresses: [p.status.podIP], conditions: { ready: true } })), ports: [{ port, protocol: 'TCP' }] });
    if (ns !== 'kube-system') put('configmaps', { apiVersion: 'v1', kind: 'ConfigMap', metadata: meta(name + '-config', ns, 60, { app: name }), data: { LOG_LEVEL: small ? 'debug' : 'info', LISTEN_PORT: String(port), 'app.yaml': `server:\n  port: ${port}\n  shutdownGrace: 20s\ntelemetry:\n  endpoint: http://otel-collector.monitoring:4317\n` } });
    if (SYSNS[ns]) put('serviceaccounts', { apiVersion: 'v1', kind: 'ServiceAccount', metadata: meta(name, ns) });
    else { put('secrets', { apiVersion: 'v1', kind: 'Secret', metadata: meta(name + '-credentials', ns, 60, { app: name }), type: 'Opaque', data: { DB_USER: btoa('svc_' + name.replace(/-/g, '_')), DB_PASSWORD: btoa('sample-value-' + sfx(r, 6)) } });
      put('externalsecrets.external-secrets.io', { apiVersion: 'external-secrets.io/v1', kind: 'ExternalSecret', metadata: meta(name + '-credentials', ns), spec: { refreshInterval: '1h', secretStoreRef: { kind: 'ClusterSecretStore', name: 'azure-key-vault' }, target: { name: name + '-credentials' }, data: [{ secretKey: 'DB_PASSWORD', remoteRef: { key: name + '-db-password' } }] }, status: { conditions: [{ type: 'Ready', status: 'True', reason: 'SecretSynced' }] } });
      if (kind === 'Deployment') { put('horizontalpodautoscalers', { apiVersion: 'autoscaling/v2', kind: 'HorizontalPodAutoscaler', metadata: meta(name, ns), spec: { scaleTargetRef: { apiVersion: 'apps/v1', kind, name }, minReplicas: Math.max(1, rep), maxReplicas: rep * 4, metrics: [{ type: 'Resource', resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: 70 } } }] } });
        if (rep > 1) put('poddisruptionbudgets', { apiVersion: 'policy/v1', kind: 'PodDisruptionBudget', metadata: meta(name, ns), spec: { minAvailable: rep - 1, selector: { matchLabels: { app: name } } } });
        put('servicemonitors.monitoring.coreos.com', { apiVersion: 'monitoring.coreos.com/v1', kind: 'ServiceMonitor', metadata: meta(name, ns), spec: { selector: { matchLabels: { app: name } }, endpoints: [{ port: 'main', interval: '30s', path: '/metrics' }] } }); } }
    if (kind === 'StatefulSet') for (let i = 0; i < rep; i++) { const pv = 'pvc-' + uid(r), gb = mem > 2000 ? '512Gi' : '64Gi', cn = `data-${name}-${i}`; put('persistentvolumeclaims', { apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: meta(cn, ns, 90, { app: name }), spec: { accessModes: ['ReadWriteOnce'], storageClassName: 'managed-csi-premium', volumeName: pv, resources: { requests: { storage: gb } } }, status: { phase: 'Bound' } }); put('persistentvolumes', { apiVersion: 'v1', kind: 'PersistentVolume', metadata: meta(pv, '', 90), spec: { capacity: { storage: gb }, accessModes: ['ReadWriteOnce'], persistentVolumeReclaimPolicy: 'Retain', storageClassName: 'managed-csi-premium', claimRef: { kind: 'PersistentVolumeClaim', namespace: ns, name: cn }, csi: { driver: 'disk.csi.azure.com', volumeHandle: pv } }, status: { phase: 'Bound' } }); }
  }
  for (const [ns, name, sched] of JOBS[c.app]) { const last = BOOT - (4 + r() * 25) * MIN; const cj = put('cronjobs', { apiVersion: 'batch/v1', kind: 'CronJob', metadata: meta(name, ns), spec: { schedule: sched, timeZone: 'Asia/Kolkata', concurrencyPolicy: 'Forbid', suspend: false, jobTemplate: { spec: { template: { spec: { restartPolicy: 'Never', containers: [{ name: 'job', image: 'registry.example.com/batch/' + name + ':1.4.2', command: ['/app/run'] }] } } } } }, status: { lastScheduleTime: iso(last) } }); for (let i = 0; i < 3; i++) makeJob(id, cj, last - i * 5 * HR, true); }
  const web = nss.filter(n => !SYSNS[n] && n !== 'default');
  web.forEach((n, i) => { const svc = D.services.find(s => s.metadata.namespace === n).metadata.name, host = `${n}.${c.env === 'prod' ? '' : c.env + '.'}example.com`; const soon = id === 'aks-shared-prod' && i === 0;
    put('httproutes.gateway.networking.k8s.io', { apiVersion: 'gateway.networking.k8s.io/v1', kind: 'HTTPRoute', metadata: meta(n, n), spec: { parentRefs: [{ name: 'public', namespace: 'gateway-system' }], hostnames: [host], rules: [{ matches: [{ path: { type: 'PathPrefix', value: '/' } }], backendRefs: [{ name: svc, port: 80 }] }] }, status: { conditions: [{ type: 'Accepted', status: 'True' }] } });
    put('certificates.cert-manager.io', { apiVersion: 'cert-manager.io/v1', kind: 'Certificate', metadata: meta(n + '-tls', n), spec: { secretName: n + '-tls', dnsNames: [host], issuerRef: { kind: 'ClusterIssuer', name: 'letsencrypt-prod' } }, status: { notAfter: iso(BOOT + (soon ? 6 : 28 + r() * 50) * DAY), conditions: [{ type: 'Ready', status: soon ? 'False' : 'True', reason: soon ? 'RenewalFailed' : 'Ready' }] } });
    put('secrets', { apiVersion: 'v1', kind: 'Secret', metadata: meta(n + '-tls', n), type: 'kubernetes.io/tls', data: { 'tls.crt': btoa('sample certificate'), 'tls.key': btoa('sample key') } });
    const oos = id === 'aks-retail-stg' && i === 1, deg = id === 'aks-retail-prod-cin' && n === 'checkout';
    put('applications.argoproj.io', { apiVersion: 'argoproj.io/v1alpha1', kind: 'Application', metadata: meta(n, nss.includes('argocd') ? 'argocd' : 'default'), spec: { project: 'default', source: { repoURL: `https://dev.azure.com/example/platform/_git/${n}-deploy`, path: 'overlays/' + c.env, targetRevision: 'main' }, destination: { server: 'https://kubernetes.default.svc', namespace: n }, syncPolicy: { automated: { prune: true, selfHeal: false } } }, status: { sync: { status: oos ? 'OutOfSync' : 'Synced', revision: uid(r).slice(0, 7) }, health: { status: deg ? 'Degraded' : 'Healthy' } } });
    put('prometheusrules.monitoring.coreos.com', { apiVersion: 'monitoring.coreos.com/v1', kind: 'PrometheusRule', metadata: meta(n + '-slo', n), spec: { groups: [{ name: n + '.slo', rules: [{ alert: 'HighErrorRate', expr: `sum(rate(http_requests_total{namespace="${n}",code=~"5.."}[5m])) / sum(rate(http_requests_total{namespace="${n}"}[5m])) > 0.02`, for: '5m', labels: { severity: 'critical' } }] }] } }); });
  if (web[0]) { const d = D.deployments.find(x => /worker|kyc|schema/.test(x.metadata.name)); if (d) put('scaledobjects.keda.sh', { apiVersion: 'keda.sh/v1alpha1', kind: 'ScaledObject', metadata: meta(d.metadata.name, d.metadata.namespace), spec: { scaleTargetRef: { name: d.metadata.name }, minReplicaCount: 1, maxReplicaCount: 20, triggers: [{ type: 'azure-servicebus', metadata: { queueName: 'orders', messageCount: '50' } }] }, status: { conditions: [{ type: 'Ready', status: 'True', reason: 'ScaledObjectReady' }] } }); }
  put('gateways.gateway.networking.k8s.io', { apiVersion: 'gateway.networking.k8s.io/v1', kind: 'Gateway', metadata: meta('public', 'gateway-system'), spec: { gatewayClassName: 'envoy', listeners: [{ name: 'https', port: 443, protocol: 'HTTPS', tls: { mode: 'Terminate', certificateRefs: [{ name: 'wildcard-tls' }] } }] }, status: { addresses: [{ type: 'IPAddress', value: `203.0.113.${hash(id) % 250}` }], conditions: [{ type: 'Programmed', status: 'True' }] } });
  put('clusterissuers.cert-manager.io', { apiVersion: 'cert-manager.io/v1', kind: 'ClusterIssuer', metadata: meta('letsencrypt-prod'), spec: { acme: { server: 'https://acme-v02.api.letsencrypt.org/directory', privateKeySecretRef: { name: 'letsencrypt-prod' } } }, status: { conditions: [{ type: 'Ready', status: 'True' }] } });
  [['managed-csi', 'disk.csi.azure.com'], ['managed-csi-premium', 'disk.csi.azure.com'], ['azurefile-csi', 'file.csi.azure.com']].forEach(([n, p]) => put('storageclasses', { apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass', metadata: meta(n), provisioner: p, reclaimPolicy: 'Delete', volumeBindingMode: 'WaitForFirstConsumer', allowVolumeExpansion: true }));
  [['system-node-critical', 2000001000], ['system-cluster-critical', 2000000000], ['business-critical', 100000]].forEach(([n, v]) => put('priorityclasses', { apiVersion: 'scheduling.k8s.io/v1', kind: 'PriorityClass', metadata: meta(n), value: v, globalDefault: false }));
  [['cluster-admin', 2], ['admin', 11], ['edit', 9], ['view', 6], ['kro:auditor', 3]].forEach(([n, k]) => put('clusterroles', { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: meta(n), rules: Array.from({ length: k }, (_, i) => ({ apiGroups: [['', 'apps', 'batch'][i % 3]], resources: n === 'cluster-admin' ? ['*'] : [['pods', 'configmaps', 'services'], ['deployments', 'statefulsets'], ['jobs', 'cronjobs']][i % 3], verbs: n === 'cluster-admin' ? ['*'] : n === 'view' || n === 'kro:auditor' ? ['get', 'list', 'watch'] : ['*'] })) }));
  [['kro:platform-admins', 'cluster-admin', 'platform-engineering'], ['kro:auditors', 'kro:auditor', 'security-audit']].forEach(([n, role, g]) => put('clusterrolebindings', { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRoleBinding', metadata: meta(n), roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: role }, subjects: [{ kind: 'Group', name: g, apiGroup: 'rbac.authorization.k8s.io' }] }));
  const hook = (key, kind, n) => put(key, { apiVersion: 'admissionregistration.k8s.io/v1', kind, metadata: meta(n), webhooks: [{ name: n + '.example.com', failurePolicy: 'Fail', sideEffects: 'None', admissionReviewVersions: ['v1'], clientConfig: { service: { name: 'cert-manager', namespace: 'cert-manager', path: '/validate' } } }] });
  hook('mutatingwebhookconfigurations', 'MutatingWebhookConfiguration', 'cert-manager-webhook'); hook('validatingwebhookconfigurations', 'ValidatingWebhookConfiguration', 'cert-manager-webhook'); hook('validatingwebhookconfigurations', 'ValidatingWebhookConfiguration', 'azure-policy-validating');
  ['kube-scheduler', 'kube-controller-manager', 'kro-agent-leader'].forEach(n => put('leases', { apiVersion: 'coordination.k8s.io/v1', kind: 'Lease', metadata: meta(n, 'kube-system'), spec: { holderIdentity: n + '-' + sfx(r, 5), leaseDurationSeconds: 15 } }));
  put('ingressclasses', { apiVersion: 'networking.k8s.io/v1', kind: 'IngressClass', metadata: meta('webapprouting.kubernetes.azure.com'), spec: { controller: 'webapprouting.kubernetes.azure.com/nginx' } });
  if (c.app !== 'lend') put('ingresses', { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: meta('legacy-admin', 'argocd' in SYSNS && nss.includes('argocd') ? 'argocd' : 'default'), spec: { ingressClassName: 'webapprouting.kubernetes.azure.com', rules: [{ host: 'admin.example.com', http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'argocd-server', port: { number: 80 } } } }] } }] } });
  KINDS.filter(k => k.cat === 'Custom resources').forEach(k => put('customresourcedefinitions', { apiVersion: 'apiextensions.k8s.io/v1', kind: 'CustomResourceDefinition', metadata: meta(k.plural + '.' + k.group), spec: { group: k.group, names: { kind: k.kind, plural: k.plural, singular: k.kind.toLowerCase(), ...(k.short ? { shortNames: [k.short] } : {}) }, scope: k.ns ? 'Namespaced' : 'Cluster', versions: [{ name: k.version, served: true, storage: true }] } }));
  // events, oldest first so the newest end on top
  D.deployments.slice(0, 9).forEach((d, i) => addEvent(id, 'Normal', 'ScalingReplicaSet', d, `Scaled up replica set ${d.metadata.name}-${d._h.hash} to ${d.spec.replicas}`, d.metadata.name === 'checkout-api' ? BOOT - 43 * MIN : BOOT - (310 - i * 23) * MIN));
  D.pods.slice(-10).forEach((p, i) => addEvent(id, 'Normal', i % 2 ? 'Pulled' : 'Scheduled', p, i % 2 ? `Container image "${p.spec.containers[0].image}" already present on machine` : `Successfully assigned ${p.metadata.namespace}/${p.metadata.name} to ${p.spec.nodeName}`, BOOT - (100 - i * 6) * MIN));
  D.pods.filter(p => p._?.oom || p._?.badimg).forEach((p, i) => p._.oom ? (addEvent(id, 'Warning', 'OOMKilled', p, `Memory cgroup out of memory: killed process 1 (${p.spec.containers[0].name}), limit 256Mi`, BOOT - (6 - i) * MIN, 12 + i), addEvent(id, 'Warning', 'BackOff', p, `Back-off restarting failed container ${p.spec.containers[0].name}`, BOOT - (2 + i * .4) * MIN, 41 + i * 7)) : addEvent(id, 'Warning', 'Failed', p, `Failed to pull image "${p.spec.containers[0].image}": not found`, BOOT - 4 * MIN, 63));
  D.nodes.filter(n => cond(n, 'Ready').status !== 'True').forEach(n => addEvent(id, 'Warning', 'NodeNotReady', n, 'Kubelet stopped posting node status', BOOT - 18 * MIN, 1));
}
function makeJob(c, cj, at, done) {
  const j = { apiVersion: 'batch/v1', kind: 'Job', metadata: { name: cj.metadata.name + '-' + Math.floor(at / 6e4), namespace: cj.metadata.namespace, uid: uid(rng('' + at)), creationTimestamp: iso(at), ownerReferences: [{ apiVersion: 'batch/v1', kind: 'CronJob', name: cj.metadata.name, uid: cj.metadata.uid }] }, spec: { completions: 1, parallelism: 1, backoffLimit: 3, template: clone(cj.spec.jobTemplate.spec.template) }, status: { startTime: iso(at), ...(done ? { succeeded: 1, completionTime: iso(at + 14e3 + hash('' + at) % 9e4) } : { active: 1 }) } };
  DB[c].jobs.unshift(j); return j;
}

/* ---------- metrics: a deterministic function of time, so every chart agrees ---------- */
const noise = (k, t, step) => { const i = Math.floor(t / step), f = t / step - i, a = hash(k + i) / 4294967296, b = hash(k + (i + 1)) / 4294967296, u = f * f * (3 - 2 * f); return (a + (b - a) * u) * 2 - 1; };
const wave = (k, t, amp) => amp * (.55 * Math.sin((t / DAY) * 2 * Math.PI + hash(k) % 6) + .3 * noise(k, t, 11 * MIN) + .15 * noise(k + 'f', t, 70e3));
const INC = { start: BOOT - 43 * MIN, end: Infinity };
const incident = t => t < INC.start ? 0 : t < INC.end ? Math.min(1, (t - INC.start) / (4 * MIN)) : Math.max(0, 1 - (t - INC.end) / 3e4);
const METRICS = {
  cpu: { l: 'CPU used', u: '%', f: (c, t) => c.cpu + wave(c.id + 'cpu', t, 13) + (c.id === 'aks-retail-prod-cin' ? incident(t) * 6 : 0) },
  mem: { l: 'Memory used', u: '%', f: (c, t) => c.mem + wave(c.id + 'mem', t, 6) },
  rps: { l: 'Requests', u: '/s', f: (c, t) => c.rps * (1 + wave(c.id + 'rps', t, .36)) * (c.id === 'aks-retail-prod-cin' ? 1 - incident(t) * .13 : 1) },
  err: { l: 'Error rate', u: '%', f: (c, t) => .18 + Math.abs(wave(c.id + 'err', t, .22)) + (c.id === 'aks-retail-prod-cin' ? incident(t) * (4.7 + wave('inc', t, 1.1)) : 0) },
  p95: { l: 'p95 latency', u: ' ms', f: (c, t) => 120 + hash(c.id) % 90 + wave(c.id + 'p95', t, 34) + (c.id === 'aks-retail-prod-cin' ? incident(t) * 610 : 0) },
  net: { l: 'Network out', u: ' MB/s', f: (c, t) => c.rps / 38 * (1 + wave(c.id + 'net', t, .3)) }
};
const mval = (m, c, t = Date.now()) => { const v = METRICS[m].f(c, t); return Math.max(0, ['cpu', 'mem', 'err'].includes(m) ? Math.min(98.5, v) : v); };
const mfmt = (m, v) => (m === 'err' ? v.toFixed(2) : m === 'rps' ? fmtN(v) : Math.round(v)) + METRICS[m].u;
function series(fn, range, n = 90) { const now = Date.now(), a = []; for (let i = 0; i < n; i++) { const t = now - range + range * i / (n - 1); a.push([t, fn(t)]); } return a; }
const podVal = (p, k, t = Date.now()) => { if (!p._ || p.metadata.deletionTimestamp || p.status.containerStatuses?.[0]?.state.waiting) return k === 'mem' && p._?.oom ? 40 + 216 * ((t / 9e4 + hash(p.metadata.name) % 9 / 9) % 1) : 0; const b = p._[k]; return Math.max(1, b * (1 + wave(p.metadata.name + k, t, k === 'cpu' ? .4 : .08))); };
const podUse = p => ({ cpu: Math.round(podVal(p, 'cpu')) + 'm', mem: Math.round(podVal(p, 'mem')) + 'Mi' });
const nodeVal = (o, k, t = Date.now()) => cond(o, 'Ready').status !== 'True' ? 0 : Math.max(4, Math.min(97, 24 + hash(o.metadata.name + k) % 55 + wave(o.metadata.name + k, t, 9)));
const nodeUse = o => ({ cpu: Math.round(nodeVal(o, 'cpu')), mem: Math.round(nodeVal(o, 'mem')) });
const pvcUse = o => 22 + hash(o.metadata.name + o.metadata.namespace) % 66;

/* ---------- alerts ---------- */
const ALERTS = [
  { id: 'a1', sev: 'critical', title: 'checkout-api is crash looping', sum: 'All 4 pods are being killed at the 256Mi memory limit since release 4.18.0.', c: 'aks-retail-prod-cin', ns: 'checkout', since: BOOT - 41 * MIN, rule: 'KubePodCrashLooping', to: ['deployments', 'checkout', 'checkout-api'], state: 'firing' },
  { id: 'a2', sev: 'critical', title: 'Error rate above 2% at the gateway', sum: '5xx responses on checkout.example.com have been over the 2% objective for 38 minutes.', c: 'aks-retail-prod-cin', ns: 'checkout', since: BOOT - 38 * MIN, rule: 'HighErrorRate', to: ['httproutes.gateway.networking.k8s.io', 'checkout', 'checkout'], state: 'firing' },
  { id: 'a3', sev: 'warning', title: 'One node is not ready', sum: 'The kubelet on a general pool node stopped reporting 18 minutes ago.', c: 'aks-shared-prod', ns: '', since: BOOT - 18 * MIN, rule: 'KubeNodeNotReady', to: ['nodes'], state: 'firing' },
  { id: 'a4', sev: 'warning', title: 'Certificate argocd-tls expires in 6 days', sum: 'Automatic renewal failed on the last three attempts.', c: 'aks-shared-prod', ns: 'vault', since: BOOT - 9 * HR, rule: 'CertManagerCertExpirySoon', to: ['certificates.cert-manager.io', 'vault', 'vault-tls'], state: 'acknowledged', by: 'Daniel Okafor' },
  { id: 'a5', sev: 'warning', title: 'image-resizer cannot pull its image', sum: 'Tag 1.7.0-rc does not exist in the registry.', c: 'aks-retail-dev', ns: 'catalog', since: BOOT - 3.2 * HR, rule: 'KubePodImagePullBackOff', to: ['deployments', 'catalog', 'image-resizer'], state: 'firing' },
  { id: 'a6', sev: 'info', title: 'Kubernetes 1.33 leaves support soon', sum: 'Plan an upgrade of this cluster to 1.34 or later.', c: 'aks-shared-prod', ns: '', since: BOOT - 6 * DAY, rule: 'ClusterVersionAging', to: ['nodes'], state: 'firing' }
];
ALERTS[3].title = 'Certificate vault-tls expires in 6 days';
const SEV = { critical: ['bad', 'Critical'], warning: ['warn', 'Warning'], info: ['info2', 'Info'] };
const sevSt = s => s === 'info' ? `<span class="st idle">${I('bad')}Info</span>` : st(...SEV[s]);
const health = id => { const a = ALERTS.filter(x => x.c === id && x.state !== 'resolved'); return a.some(x => x.sev === 'critical') ? ['bad', 'Critical'] : a.some(x => x.sev === 'warning') ? ['warn', 'Warning'] : ['ok', 'Healthy']; };
