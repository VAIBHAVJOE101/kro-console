// Builds src/main/resources/sample/estate.json.gz from the design prototype in ../../js.
// Run it only when the prototype's sample data changes: node tools/export-sample.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = ['core', 'data', 'ops'].map(f => fs.readFileSync(path.join(here, '../../js', f + '.js'), 'utf8')).join('\n');

// Runs inside the prototype's scope. Epoch numbers become ISO strings so the backend can shift every date the same way.
const collect = `
;(() => {
  const at = t => (t ? new Date(t).toISOString() : null);
  const bare = ({ added, clusters, agent, ...rest }) => ({ ...rest, addedAt: at(added || BOOT) });
  const extra = NEWSUBS.flatMap(s => s.clusters.filter(c => !c.old).map(c => ({ cpu: 35, mem: 44, rps: 240, ...c, sub: s.id })));
  CLUSTERS.push(...extra); SUBS.push(...NEWSUBS);
  const objects = {};
  for (const c of CLUSTERS) {
    gen(c.id);
    // The release that broke checkout lowered this limit, so the older revision keeps the higher one.
    DB[c.id].replicasets.filter(r => /checkout-api:4.17.6/.test(r.spec.template.spec.containers[0].image)).forEach(r => { r.spec.template.spec.containers[0].resources.limits.memory = "512Mi"; });
    // Kubernetes numbers the revisions of a deployment. The prototype did not need to.
    const note = (o, n) => { (o.metadata.annotations ||= {})["deployment.kubernetes.io/revision"] = String(n); };
    for (const d of DB[c.id].deployments) {
      const own = DB[c.id].replicasets.filter(r => r.metadata.ownerReferences?.[0]?.uid === d.metadata.uid || (r.metadata.namespace === d.metadata.namespace && r.metadata.ownerReferences?.[0]?.name === d.metadata.name));
      own.sort((a, b) => new Date(a.metadata.creationTimestamp) - new Date(b.metadata.creationTimestamp)).forEach((r, i) => note(r, i + 1));
      note(d, own.length || 1);
    }
    objects[c.id] = {};
    for (const [key, list] of Object.entries(DB[c.id]))
      objects[c.id][key] = list.map(o => (o._ || o._h ? { ...o, _sim: { ...(o._ || {}), ...(o._h ? { hash: o._h.hash } : {}) } } : o));
  }
  globalThis.OUT = {
    boot: at(BOOT), tenants: TENANTS,
    subscriptions: SUBS.filter(s => !NEWSUBS.includes(s)).map(bare),
    clusters: CLUSTERS.filter(c => !extra.includes(c)).map(bare),
    discoverable: NEWSUBS.map(s => ({ ...bare(s), clusters: s.clusters.map(c => extra.find(e => e.id === c.id) || c) })),
    users: USERS.map(({ seen, ...u }) => ({ ...u, lastSeen: at(BOOT - seen) })), roles: ROLES,
    grants: BINDINGS.map(({ at: t, exp, ...b }) => ({ ...b, at: at(t), expires: at(exp) })),
    audit: AUDIT.slice().reverse().map(({ id, hash, prev, at: t, ...e }) => ({ ...e, at: at(t) })),
    alerts: ALERTS.map(({ since, ended, ...a }) => ({ ...a, sum: a.sum.replace(" for 38 minutes", " since the last release"), since: at(since) })),
    kinds: KINDS.map(k => ({ kind: k.kind, plural: k.plural, group: k.group, version: k.version, namespaced: !!k.ns, category: k.cat, shortName: k.short || '', permissionGroup: k.grp, key: k.key, verbs: k.verbs })),
    objects
  };
})();`;
const box = vm.createContext({ console, setTimeout, setInterval() {}, document: { addEventListener() {} }, structuredClone, btoa, atob, TextEncoder });
vm.runInContext(source + collect, box);
const out = path.join(here, '../src/main/resources/sample/estate.json.gz');
fs.writeFileSync(out, zlib.gzipSync(JSON.stringify(box.OUT), { level: 9 }));
const o = box.OUT;
console.log(`${Object.keys(o.objects).length} clusters, ${o.kinds.length} kinds, ${o.audit.length} audit events, ${Math.round(fs.statSync(out).size / 1024)} KB`);
