import { api, query, resourcePath } from '../api/client.js';
import { age, words } from './format.js';
import { eventTime, podsFor, readyOf } from './kinds.js';
import { toYaml } from './yaml.js';

/**
 * The kubectl commands people use most, answered through the console's API.
 * No kubectl runs anywhere: every command goes through the same permission checks and audit log as the rest of the console.
 */
const TERMINAL = { 'X-Kro-Client': 'terminal' };
const HELP = `kubectl get | describe | logs | delete | scale | rollout restart|status|undo | cordon | uncordon | drain | top | exec -it | api-resources | auth can-i | config | version
Also: clear, history, exit. Use Tab to complete, Up and Down for history.`;
export const COMMANDS = ['get', 'describe', 'logs', 'delete', 'scale', 'rollout', 'cordon', 'uncordon', 'drain', 'top', 'exec', 'api-resources', 'auth', 'config', 'version'];
const MOST_ROWS = 200;

class Refusal extends Error {}
const fail = message => {
  throw new Refusal(message);
};

/** Splits a command line into positions and flags. */
export function parseCommand(line) {
  const words = (line.match(/"[^"]*"|'[^']*'|\S+/g) || []).map(w => w.replace(/^(["'])(.*)\1$/, '$2'));
  const out = { program: words[0], args: [], flags: {}, namespace: null, all: false, output: '', command: null };
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (w === '--') {
      out.command = words.slice(i + 1);
      break;
    } else if (w === '-n' || w === '--namespace') out.namespace = words[++i];
    else if (w.startsWith('--namespace=')) out.namespace = w.slice(12);
    else if (w === '-A' || w === '--all-namespaces') out.all = true;
    else if (w === '-o' || w === '--output') out.output = words[++i] || '';
    else if (w.startsWith('-o')) out.output = w.slice(2).replace(/^=/, '');
    else if (w === '-l') out.flags.l = words[++i];
    else if (w.startsWith('--')) {
      const [k, v] = w.slice(2).split('=');
      out.flags[k] = v ?? (['tail', 'replicas', 'selector', 'container'].includes(k) ? words[++i] : true);
    } else if (/^-[a-z]+$/.test(w)) out.flags[w.slice(1)] = true;
    else out.args.push(w);
  }
  return out;
}

export function table(lines) {
  const width = lines[0].map((_, i) => Math.max(...lines.map(l => String(l[i]).length)));
  return lines.map(l => l.map((v, i) => String(v).padEnd(width[i] + 3)).join('').trimEnd()).join('\n');
}

/** context: {cluster, kinds, namespace, clusters, mail, access}. Returns {text} or {error} or {shell: pod}. */
export async function kubectl(line, context) {
  try {
    return await run(parseCommand(line), context);
  } catch (e) {
    if (e instanceof Refusal) return { error: e.message };
    const name = { 403: 'Forbidden', 404: 'NotFound', 409: 'Conflict' }[e.status];
    return { error: `Error from server${name ? ` (${name})` : ''}: ${e.message}` };
  }
}

async function run(c, context) {
  if (c.program === 'help') return { text: HELP };
  if (c.program !== 'kubectl' && c.program !== 'k') fail(`${c.program}: command not found. This terminal answers kubectl commands; type "help" for the ones it knows.`);
  const { cluster, kinds } = context;
  const ns = c.namespace || context.namespace;
  const [verb, ...args] = c.args;
  const kindBy = word => {
    const w = (word || '').toLowerCase();
    return kinds.find(k => [k.plural, k.kind.toLowerCase(), k.shortName, k.key].includes(w)) || fail(`error: the server doesn't have a resource type "${word || ''}"`);
  };
  const list = async kind => (await api.get(resourcePath(cluster, kind.key), TERMINAL)).filter(o => !kind.namespaced || c.all || o.metadata.namespace === ns);
  const path = (kind, name) => resourcePath(cluster, kind.key, kind.namespaced ? ns : '', name);
  const get = (kind, name) => api.get(path(kind, name), TERMINAL);
  /** Reads "pod name" or "pod/name" from the given position. */
  const target = i => {
    const [k, joined] = (args[i] || '').split('/');
    return { kind: kindBy(k), name: joined || args[i + 1] };
  };
  const named = i => {
    const t = target(i);
    return t.name ? t : fail('error: resource name is required');
  };
  const act = (t, action, body) => api.post(`${path(t.kind, t.name)}/actions/${action}`, body, TERMINAL);
  const usage = () => api.get(`/clusters/${cluster}/usage`, TERMINAL);

  switch (verb) {
    case 'get': {
      if (!args[0]) fail('error: you must specify the type of resource to get');
      const { kind, name } = args[0] === 'all' ? { kind: kindBy('pods') } : target(0);
      let found = name ? [await get(kind, name)] : await list(kind);
      const selector = c.flags.l || c.flags.selector;
      if (selector) found = found.filter(o => selector.split(',').every(p => o.metadata.labels?.[p.split('=')[0]] === p.split('=').at(-1)));
      if (!found.length) return { text: kind.namespaced && !c.all ? `No resources found in ${ns} namespace.` : 'No resources found' };
      const value = found.length === 1 && name ? found[0] : { apiVersion: 'v1', kind: 'List', items: found };
      if (c.output === 'yaml') return { text: toYaml(value).trimEnd() };
      if (c.output === 'json') return { text: JSON.stringify(value, null, 2) };
      if (c.output === 'name') return { text: found.map(o => `${kind.kind.toLowerCase()}/${o.metadata.name}`).join('\n') };
      const columns = kind.columns.filter(x => !['CPU', 'Memory'].includes(x.label) && (c.output === 'wide' || !['Node', 'Images'].includes(x.label)));
      const lines = found.slice(0, MOST_ROWS).map(o => [
        ...(c.all && kind.namespaced ? [o.metadata.namespace] : []), o.metadata.name, ...(kind.status ? [kind.status(o)[1]] : []), ...columns.map(x => x.value(o)), age(o.metadata.creationTimestamp),
      ]);
      const head = [...(c.all && kind.namespaced ? ['NAMESPACE'] : []), 'NAME', ...(kind.status ? ['STATUS'] : []), ...columns.map(x => x.label.toUpperCase()), 'AGE'];
      return { text: table([head, ...lines]) + (found.length > MOST_ROWS ? `\n… ${found.length - MOST_ROWS} more. Add -n <namespace> to narrow the list.` : '') };
    }
    case 'describe': {
      const { kind, name } = named(0);
      const o = await get(kind, name);
      const events = kinds.some(k => k.key === 'events') ? (await list(kindBy('events')).catch(() => [])).filter(e => e.involvedObject?.name === name && e.involvedObject.kind === kind.kind) : [];
      const facts = [
        ['Name', name], ['Namespace', o.metadata.namespace], ['Labels', Object.entries(o.metadata.labels || {}).map(l => l.join('=')).join('\n              ') || '<none>'],
        ['Created', o.metadata.creationTimestamp], ['Status', kind.status?.(o)[1]], ...kind.columns.filter(x => !['CPU', 'Memory'].includes(x.label)).map(x => [x.label, x.value(o)]),
      ];
      return {
        text: `${facts.filter(f => f[1] !== undefined && f[1] !== '').map(([k, v]) => `${`${k}:`.padEnd(14)}${v}`).join('\n')}\nEvents:${events.length ? `\n${table([['  TYPE', 'REASON', 'AGE', 'MESSAGE'], ...events.slice(0, 10).map(e => [`  ${e.type}`, e.reason, age(eventTime(e)), e.message])])}` : '       <none>'}`,
      };
    }
    case 'logs': {
      const [type, joined] = (args[0] || fail('error: expected a pod name')).split('/');
      let pod = joined || type;
      if (joined && !/^po(ds?)?$/.test(type)) {
        const kind = kindBy(type);
        pod = podsFor(kind, await get(kind, joined), await list(kindBy('pods')))[0]?.metadata.name || fail(`error: no pods found for ${args[0]}`);
      }
      const text = await api.get(`/clusters/${cluster}/logs/${ns}/text${query({ pod, tail: c.flags.tail || 50, previous: !!(c.flags.previous || c.flags.p), container: c.flags.container })}`, TERMINAL);
      return { text: String(text || '').trimEnd() || 'This container has written no logs.' };
    }
    case 'delete': {
      const t = named(0);
      await api.delete(path(t.kind, t.name), TERMINAL);
      return { text: `${t.kind.kind.toLowerCase()} "${t.name}" deleted`, changed: true };
    }
    case 'scale': {
      const replicas = Number.parseInt(c.flags.replicas, 10);
      if (!(replicas >= 0)) fail('error: --replicas=<number> is required');
      const t = named(0);
      await act(t, 'scale', { replicas });
      return { text: `${t.kind.kind.toLowerCase()}/${t.name} scaled`, changed: true };
    }
    case 'rollout': {
      const what = args.shift();
      const t = named(0);
      const label = `${t.kind.kind.toLowerCase()}/${t.name}`;
      if (what === 'restart') {
        await act(t, 'restart');
        return { text: `${label} restarted`, changed: true };
      }
      if (what === 'undo') {
        const o = await get(t.kind, t.name);
        const history = revisions(o, await list(kindBy('replicasets')));
        await act(t, 'rollback', { replicaSet: history[1]?.metadata.name || fail(`error: no rollout history found for ${label}`) });
        return { text: `${label} rolled back`, changed: true };
      }
      if (what !== 'status') fail('error: use "rollout restart", "rollout status" or "rollout undo"');
      const [ready, wanted] = readyOf(await get(t.kind, t.name));
      return { text: ready >= wanted ? `${words(t.kind.kind).toLowerCase()} "${t.name}" successfully rolled out` : `Waiting for rollout to finish: ${ready} of ${wanted} updated replicas are available...` };
    }
    case 'cordon':
    case 'uncordon':
    case 'drain': {
      const name = (args[0] || fail('error: node name is required')).replace(/^nodes?\//, '');
      await act({ kind: kindBy('nodes'), name }, verb);
      return { text: `node/${name} ${verb === 'drain' ? 'drained' : `${verb}ed`}`, changed: true };
    }
    case 'top': {
      const nodes = /^no/.test(args[0] || '');
      const kind = kindBy(nodes ? 'nodes' : 'pods');
      const [found, used] = await Promise.all([list(kind), usage()]);
      if (!found.length) return { text: nodes ? 'No resources found' : `No resources found in ${ns} namespace.` };
      const lines = found.slice(0, MOST_ROWS).map(o => {
        const u = nodes ? used.nodes[o.metadata.name] : used.pods[`${o.metadata.namespace}/${o.metadata.name}`];
        return [...(c.all && !nodes ? [o.metadata.namespace] : []), o.metadata.name, u ? `${Math.round(u.cpu)}${nodes ? '%' : 'm'}` : '<unknown>', u ? `${Math.round(u.mem)}${nodes ? '%' : 'Mi'}` : '<unknown>'];
      });
      return { text: table([[...(c.all && !nodes ? ['NAMESPACE'] : []), 'NAME', 'CPU', 'MEMORY'], ...lines]) };
    }
    case 'exec': {
      const pod = await get(kindBy('pods'), (args[0] || fail('error: pod name is required')).replace(/^pods?\//, ''));
      if (c.command && !/^(\/bin\/)?(ba)?sh$/.test(c.command[0])) fail('error: this terminal opens interactive shells only. Leave out the command, then run it in the shell.');
      return { shell: pod, text: `Opening a shell in ${pod.metadata.name}` };
    }
    case 'api-resources':
      return { text: table([['NAME', 'SHORTNAMES', 'APIVERSION', 'NAMESPACED', 'KIND'], ...kinds.map(k => [k.plural, k.shortName, k.group ? `${k.group}/${k.version}` : k.version, k.namespaced, k.kind])]) };
    case 'auth': {
      if (args[0] !== 'can-i' || !args[2]) fail('error: use "auth can-i <verb> <resource>"');
      const kind = kindBy(args[2]);
      const wanted = { get: 'view', list: 'view', watch: 'view', update: 'edit', patch: 'edit' }[args[1]] || args[1];
      return { text: context.access.can(wanted, kind.permissionGroup, { cluster, ns: kind.namespaced ? ns : '', kind: kind.kind }) ? 'yes' : 'no' };
    }
    case 'config':
      return { text: args[0] === 'current-context' ? cluster : table([['CURRENT', 'NAME', 'NAMESPACE'], ...context.clusters.map(x => [x === cluster ? '*' : '', x, x === cluster ? ns : 'default'])]) };
    case 'version':
      return { text: `Server Version: v${String(context.version).replace(/^v/, '')}` };
    case 'apply':
    case 'create':
    case 'edit':
      return fail('Use Create resource or Edit YAML for manifests, so the change is checked and shown as a diff first.');
    default:
      return fail(verb ? `error: unknown command "${verb}". Type "help" for the commands this terminal knows.` : 'kubectl controls the Kubernetes cluster manager. Type "help" for commands.');
  }
}

/** Replica sets of a deployment, newest revision first. */
export const revisions = (deployment, replicaSets) =>
  replicaSets
    .filter(r => r.metadata.ownerReferences?.some(x => x.uid === deployment.metadata.uid))
    .toSorted((a, b) => revisionOf(b) - revisionOf(a));
export const revisionOf = r => Number(r.metadata.annotations?.['deployment.kubernetes.io/revision']) || 0;
