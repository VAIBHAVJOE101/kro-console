import { containersOf, matches } from './kinds.js';

export const ROUTES = 'httproutes.gateway.networking.k8s.io';
export const GATEWAYS = 'gateways.gateway.networking.k8s.io';
const here = (list, ns) => list.filter(o => o.metadata.namespace === ns);

function backendsOf(route) {
  if (route.kind === 'Ingress') return (route.spec.rules || []).flatMap(r => r.http?.paths || []).map(p => p.backend?.service?.name).filter(Boolean);
  return (route.spec.rules || []).flatMap(r => r.backendRefs || []).map(b => b.name);
}
export const hostOf = route => (route.kind === 'Ingress' ? route.spec.rules?.[0]?.host : route.spec.hostnames?.[0]) || route.metadata.name;

/**
 * One lane per namespace that receives traffic. Route to workload is exact: it follows the service's selector.
 * The other workloads of the namespace are listed behind it, because Kubernetes does not record who calls whom.
 */
export function lanes({ routes, services, deployments, statefulsets }) {
  return Object.entries(Object.groupBy(routes, r => r.metadata.namespace))
    .map(([ns, list]) => {
      const workloads = here(deployments, ns);
      const links = list.map(route => {
        const chosen = here(services, ns).filter(s => backendsOf(route).includes(s.metadata.name) && s.spec.selector);
        return { route, fronts: workloads.filter(d => chosen.some(s => matches(s.spec.selector, d.spec.template?.metadata?.labels))) };
      });
      const fronts = workloads.filter(d => links.some(l => l.fronts.includes(d)));
      return { ns, links, fronts, behind: workloads.filter(d => !fronts.includes(d) && containersOf(d).length), data: here(statefulsets, ns) };
    })
    .filter(l => l.fronts.length)
    .toSorted((a, b) => a.ns.localeCompare(b.ns));
}
