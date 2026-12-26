export const PAGES = [['/overview', 'Overview', 'home'], ['/clusters', 'Subscriptions', 'cluster'], ['/monitoring', 'Monitoring', 'chart'], ['/optimize', 'Optimize', 'wallet'], ['/access', 'Access', 'key'], ['/audit', 'Audit log', 'list'], ['/settings', 'Settings', 'conf']];
/** Settings are only listed for people who may change them. */
export const pagesFor = access => PAGES.filter(p => p[0] !== '/settings' || access.platform('settings'));

/** What the address points at: {page, tab} for the platform, {page: 'cluster', cluster, area, key, ns, name} inside a cluster. */
export function parsePath(pathname) {
  const p = pathname.split('/').slice(1).map(x => {
    try {
      return decodeURIComponent(x);
    } catch {
      return x;
    }
  });
  if (p[0] === 'c' && p[1]) return { page: 'cluster', cluster: p[1], area: p[2] || '', key: p[3], ns: p[4] === '-' ? '' : p[4], name: p.slice(5).join('/') || undefined };
  return { page: p[0] || 'overview', tab: p[1] };
}

const RANK = { bad: 0, warn: 1, ok: 2, idle: 3 };
export const worst = clusters => clusters.reduce((w, c) => (RANK[c.health] < RANK[w] ? c.health : w), 'idle');

/** Tenants, their subscriptions and the clusters a person may see. Empty branches are left out, unless empty is true. */
export const estate = (fleet, empty = false) =>
  fleet.tenants
    .map(tenant => ({ tenant, subscriptions: fleet.subscriptions.filter(s => s.tenant === tenant.id).map(s => ({ ...s, clusters: fleet.clusters.filter(c => c.subscription === s.id) })).filter(s => empty || s.clusters.length) }))
    .filter(t => t.subscriptions.length);
