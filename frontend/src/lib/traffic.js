import { containersOf, matches } from './kinds.js';

function backendsOf(route) {
  if (route.kind === 'Ingress') return [route.spec.defaultBackend, ...(route.spec.rules || []).flatMap(r => r.http?.paths || []).map(p => p.backend)].map(b => b?.service?.name).filter(Boolean);
  return (route.spec.rules || []).flatMap(r => r.backendRefs || []).map(b => b.name);
}
export const hostOf = route => (route.kind === 'Ingress' ? route.spec.rules?.[0]?.host : route.spec.hostnames?.[0]) || route.metadata.name;
/** Whether a route sends requests to one of these services. */
export const routesTo = (route, services) => services.some(s => s.metadata.namespace === route.metadata.namespace && backendsOf(route).includes(s.metadata.name));

export const KEDA = 'scaledobjects.keda.sh';
export const GROUP_NOTE = 'kro.dev/kafka-group';
const QUEUES = { kafka: 'Kafka', 'apache-kafka': 'Kafka', 'azure-servicebus': 'Azure Service Bus', rabbitmq: 'RabbitMQ', 'azure-eventhub': 'Azure Event Hubs', 'aws-sqs-queue': 'Amazon SQS', 'gcp-pubsub': 'Google Pub/Sub' };

/** The queue a workload reads from, or null. KEDA knows best, then an annotation, then names of environment variables. */
export function queueOf(o, scalers = []) {
  const scaler = scalers.find(s => s.metadata.namespace === o.metadata.namespace && s.spec?.scaleTargetRef?.name === o.metadata.name);
  const trigger = scaler?.spec.triggers?.find(t => QUEUES[t.type]);
  const env = containersOf(o).flatMap(c => c.env || []);
  const group = o.metadata.annotations?.[GROUP_NOTE] || trigger?.metadata?.consumerGroup || env.find(e => /GROUP_?ID|CONSUMER_?GROUP/i.test(e.name))?.value || '';
  if (trigger) return { system: QUEUES[trigger.type], topic: trigger.metadata?.topic || trigger.metadata?.queueName || '', group };
  const sources = containersOf(o).flatMap(c => (c.envFrom || []).map(f => f.configMapRef?.name || f.secretRef?.name || ''));
  const kafka = o.metadata.annotations?.[GROUP_NOTE] || [...env.map(e => e.name), ...sources].some(n => /kafka/i.test(n));
  return kafka ? { system: 'Kafka', topic: env.find(e => /TOPICS?$/i.test(e.name))?.value || '', group } : null;
}

/** The DNS name external-dns gives a load balancer, or its address. */
export const balancerAddress = s => s.metadata.annotations?.['external-dns.alpha.kubernetes.io/hostname']?.split(',')[0] || s.status?.loadBalancer?.ingress?.[0]?.hostname || s.status?.loadBalancer?.ingress?.[0]?.ip || 'No address yet';

/** How requests reach a workload. */
export function reached(o, { services = [], routes = [], scalers = [], pods = [] }) {
  const labels = o.spec?.template?.metadata?.labels;
  const own = services.filter(s => s.metadata.namespace === o.metadata.namespace && s.spec?.selector && matches(s.spec.selector, labels));
  const template = o.spec?.template?.metadata || {};
  const hasSidecar = p => [...(p.spec?.containers || []), ...(p.spec?.initContainers || [])].some(c => c.name === 'istio-proxy');
  return {
    services: own,
    hosts: routes.filter(r => routesTo(r, own)).map(hostOf),
    balancers: own.filter(s => s.spec.type === 'LoadBalancer').map(s => ({ service: s.metadata.name, address: balancerAddress(s) })),
    queue: queueOf(o, scalers),
    mesh: pods.some(hasSidecar) || [template.labels, template.annotations].some(m => m?.['sidecar.istio.io/inject'] === 'true'),
  };
}

/** A ready PodMonitor, so Prometheus reads the metrics of a workload. */
export function podMonitor(o) {
  const port = containersOf(o).flatMap(c => c.ports || []).find(p => p.name)?.name || 'http';
  const labels = Object.entries(o.spec?.selector?.matchLabels || {}).map(([k, v]) => `      ${k}: ${JSON.stringify(v)}`).join('\n');
  return `apiVersion: monitoring.coreos.com/v1
kind: PodMonitor
metadata:
  name: ${o.metadata.name}
  namespace: ${o.metadata.namespace}
spec:
  selector:
    matchLabels:
${labels}
  podMetricsEndpoints:
    - port: ${port}
      path: /actuator/prometheus
      interval: 30s
`;
}

