/**
 * The same rules as AccessPolicy on the backend, so buttons can be disabled with a reason.
 * This is a convenience only: the backend decides again on every request.
 */
export const VERBS = ['view', 'create', 'edit', 'delete', 'scale', 'restart', 'logs', 'exec'];
export const PLATFORM = [['onboard', 'Onboard clusters'], ['iam', 'Manage access'], ['audit', 'Read the audit log'], ['alerts', 'Acknowledge and silence alerts'], ['settings', 'Change settings']];
const PLATFORM_VERBS = PLATFORM.map(p => p[0]);
export const LEVELS = ['Organization', 'Subscription', 'Cluster', 'Namespace', 'Resource'];

export const levelOf = s => (s.kind ? 4 : s.ns ? 3 : s.cluster ? 2 : s.sub ? 1 : 0);
export const sameScope = (a, b) => ['sub', 'cluster', 'ns', 'kind', 'name'].every(k => (a[k] || '') === (b[k] || ''));

export function covers(scope, t) {
  const differs = k => scope[k] && scope[k] !== t[k];
  if (differs('sub') || differs('cluster') || differs('ns')) return false;
  if (differs('kind')) return t.kind === 'Pod' && !!scope.name && scope.name === t.owner;
  return !differs('name');
}

export const scopeText = (s, subscriptions = []) =>
  [s.sub && (subscriptions.find(x => x.id === s.sub)?.name || s.sub), s.cluster, s.ns, s.kind && s.kind + (s.name ? `/${s.name}` : ' (all)')].filter(Boolean).join(' › ') || 'Whole organization';

/** The workload that owns a pod, without the parts Kubernetes adds to the name. */
export function ownerOf(pod) {
  const ref = pod.metadata.ownerReferences?.[0];
  return !ref ? '' : ref.kind === 'ReplicaSet' ? ref.name.replace(/-[a-z0-9]+$/, '') : ref.name;
}

export function createAccess(session, clusters = []) {
  const roles = Object.fromEntries((session?.roles || []).map(r => [r.id, r]));
  const grants = (session?.grants || []).filter(g => roles[g.role]);
  const allows = (role, verb, group) => (PLATFORM_VERBS.includes(verb) ? role.platform.includes(verb) : (role.permissions[group] || []).includes(verb));
  const subOf = id => clusters.find(c => c.id === id)?.subscription;
  const can = (verb, group, target = {}) => grants.some(g => allows(roles[g.role], verb, group) && covers(g.scope, { sub: subOf(target.cluster), ...target }));
  return {
    can,
    /** Has the platform permission at some scope. */
    platform: verb => grants.some(g => roles[g.role].platform.includes(verb)),
    /** Can do this to one object. */
    object: (verb, cluster, kind, o) =>
      can(verb, kind.permissionGroup, { cluster, ns: kind.kind === 'Namespace' ? o.metadata.name : o.metadata.namespace || '', kind: kind.kind, name: o.metadata.name, owner: kind.kind === 'Pod' ? ownerOf(o) : '' }),
    grants,
    roles,
  };
}

/** What each refusal was about, so that the message can offer to request exactly that. */
const needs = new Map();
const refusal = (text, need) => {
  needs.set(text, need);
  return text;
};
export const needOf = text => needs.get(text);
export const whyNot = (verb, kind) => refusal(`Your roles do not include “${verb}” on ${kind.kind} here`, { verb, group: kind.permissionGroup, label: `${verb} ${kind.kind}` });
export const notAllowed = verb => {
  const label = PLATFORM.find(p => p[0] === verb)[1];
  return refusal(`Your roles do not include “${label}”`, { verb, label, everywhere: verb !== 'alerts' });
};

/** The smallest role that allows what was refused. */
export function suggestRole(roles, need) {
  const size = r => r.platform.length * 100 + Object.values(r.permissions).flat().length;
  const sorted = roles.toSorted((a, b) => size(a) - size(b));
  return (need && sorted.find(r => (PLATFORM_VERBS.includes(need.verb) ? r.platform : r.permissions[need.group] || []).includes(need.verb))) || sorted[0];
}
