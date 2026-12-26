import { containersOf, matches } from './kinds.js';
import { balancerAddress, hostOf, queueOf, routesTo } from './traffic.js';

export const ROUTES = 'httproutes.gateway.networking.k8s.io';
export const GATEWAYS = 'gateways.gateway.networking.k8s.io';
const SYSTEM = /^(kube|openshift|gke|calico|tigera)-|-system$|^(monitoring|observability|logging|cert-manager|ingress-nginx|traefik|argocd|keda|external-dns|external-secrets|gatekeeper|velero)$/;
const here = (list, ns) => list.filter(o => o.metadata.namespace === ns);

/**
 * One lane per namespace. ways says how work reaches it: a route, a load balancer of its own, a queue, or a service inside the cluster.
 * Each way leads to exact workloads, because it follows the selector of a service or the settings of a consumer. The other workloads
 * are listed behind them, because Kubernetes does not record who calls whom.
 */
export function lanes({ routes, services, deployments, statefulsets, scalers = [] }) {
  return Object.entries(Object.groupBy(deployments.filter(d => containersOf(d).length), d => d.metadata.namespace))
    .map(([ns, workloads]) => {
      const answering = s => workloads.filter(d => s.spec?.selector && matches(s.spec.selector, d.spec.template?.metadata?.labels));
      const own = here(services, ns);
      const ways = here(routes, ns).map(route => ({ type: 'route', object: route, name: hostOf(route), fronts: workloads.filter(d => own.some(s => routesTo(route, [s]) && answering(s).includes(d))) }));
      if (!ways.length && SYSTEM.test(ns)) return null;
      own.filter(s => s.spec?.type === 'LoadBalancer').forEach(s => ways.push({ type: 'balancer', object: s, name: balancerAddress(s), fronts: answering(s) }));
      workloads.forEach(d => {
        const queue = queueOf(d, scalers);
        if (queue) ways.push({ type: 'queue', object: d, name: queue.topic || queue.group || queue.system, detail: queue.system, fronts: [d] });
      });
      // Services inside the cluster are only worth a place of their own when nothing comes in from outside.
      if (!ways.some(w => ['route', 'balancer'].includes(w.type) && w.fronts.length)) own.forEach(s => ways.push({ type: 'internal', object: s, name: s.metadata.name, fronts: answering(s) }));
      const links = ways.filter(w => w.type === 'route' || w.fronts.length);
      const fronts = workloads.filter(d => links.some(l => l.fronts.includes(d)));
      return { ns, links, fronts, behind: workloads.filter(d => !fronts.includes(d)), data: here(statefulsets, ns) };
    })
    .filter(l => l?.fronts.length)
    .toSorted((a, b) => a.ns.localeCompare(b.ns));
}
