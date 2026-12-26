import { describe, expect, it } from 'vitest';
import { createAccess } from './access.js';
import { diffLines } from './diff.js';
import { describeKind, podsFor } from './kinds.js';
import { parseCommand, revisions } from './kubectl.js';
import { filterLines, parseLine } from './logs.js';
import { lanes } from './serviceMap.js';
import { suggest } from '../pages/Onboard.jsx';
import { parseManifest } from './yaml.js';

const deployment = (name, labels = { app: name }, ns = 'shop') => ({ kind: 'Deployment', metadata: { name, namespace: ns, uid: name }, spec: { replicas: 1, selector: { matchLabels: labels }, template: { metadata: { labels }, spec: { containers: [{ name, image: `${name}:1` }] } } } });

describe('access', () => {
  const session = {
    roles: [{ id: 'dev', platform: [], permissions: { workloads: ['view', 'logs'] } }],
    grants: [{ id: '1', role: 'dev', scope: { sub: 's1', cluster: 'c1', ns: 'shop' } }],
  };
  const access = createAccess(session, [{ id: 'c1', subscription: 's1' }, { id: 'c2', subscription: 's1' }]);
  it('allows only the granted verb inside the granted scope', () => {
    expect(access.can('view', 'workloads', { cluster: 'c1', ns: 'shop' })).toBe(true);
    expect(access.can('delete', 'workloads', { cluster: 'c1', ns: 'shop' })).toBe(false);
    expect(access.can('view', 'workloads', { cluster: 'c1', ns: 'other' })).toBe(false);
    expect(access.can('view', 'workloads', { cluster: 'c2', ns: 'shop' })).toBe(false);
  });
  it('lets a grant on one deployment reach its pods', () => {
    const one = createAccess({ ...session, grants: [{ id: '2', role: 'dev', scope: { sub: 's1', cluster: 'c1', ns: 'shop', kind: 'Deployment', name: 'web' } }] }, [{ id: 'c1', subscription: 's1' }]);
    const pod = owner => ({ metadata: { name: `${owner}-abc-xyz`, namespace: 'shop', ownerReferences: [{ kind: 'ReplicaSet', name: `${owner}-abc` }] } });
    const kind = { kind: 'Pod', permissionGroup: 'workloads' };
    expect(one.object('logs', 'c1', kind, pod('web'))).toBe(true);
    expect(one.object('logs', 'c1', kind, pod('api'))).toBe(false);
  });
});

describe('kinds', () => {
  it('survives an object with none of the optional fields', () => {
    for (const kind of ['Pod', 'Service', 'Ingress', 'PersistentVolumeClaim', 'Certificate', 'SomethingNew']) {
      const k = describeKind({ kind, verbs: ['create', 'update', 'delete'] });
      const o = { kind, metadata: { name: 'x' } };
      expect(() => [...k.columns.map(c => c.value(o)), k.status?.(o)]).not.toThrow();
    }
  });
  it('finds the pods of a workload by its selector, in its namespace', () => {
    const pod = (app, namespace) => ({ metadata: { name: app, namespace, labels: { app } }, spec: {} });
    expect(podsFor(describeKind({ kind: 'Deployment', verbs: [] }), deployment('web'), [pod('web', 'shop'), pod('web', 'other'), pod('api', 'shop')])).toHaveLength(1);
  });
});

describe('kubectl', () => {
  it('reads flags in the forms people type', () => {
    expect(parseCommand('kubectl get pods -n shop -o yaml')).toMatchObject({ args: ['get', 'pods'], namespace: 'shop', output: 'yaml' });
    expect(parseCommand('k scale deploy/web --replicas=3')).toMatchObject({ args: ['scale', 'deploy/web'], flags: { replicas: '3' } });
    expect(parseCommand('kubectl exec -it web -- sh')).toMatchObject({ args: ['exec', 'web'], flags: { it: true }, command: ['sh'] });
    expect(parseCommand('kubectl get po -A -oyaml')).toMatchObject({ all: true, output: 'yaml' });
  });
  it('orders revisions newest first', () => {
    const rs = n => ({ metadata: { name: `r${n}`, annotations: { 'deployment.kubernetes.io/revision': String(n) }, ownerReferences: [{ uid: 'web' }] } });
    expect(revisions(deployment('web'), [rs(2), rs(10), rs(9)]).map(r => r.metadata.name)).toEqual(['r10', 'r9', 'r2']);
  });
});

describe('text', () => {
  it('splits a log line and filters by level', () => {
    const lines = ['2026-01-02T03:04:05.123Z ERROR boom', '2026-01-02T03:04:06Z INFO fine', 'no time or level'].map(l => parseLine('p', l));
    expect(lines[0]).toMatchObject({ level: 'ERROR', text: 'boom' });
    expect(lines[2]).toMatchObject({ level: '', time: null, text: 'no time or level' });
    expect(filterLines(lines, 'WARN', '')).toHaveLength(1);
  });
  it('shows only the changed line as changed', () => {
    expect(diffLines('a\nb\nc', 'a\nx\nc').filter(l => l[0] !== ' ')).toEqual([['-', 'b'], ['+', 'x']]);
  });
  it('points at the line of a YAML mistake', () => {
    expect(parseManifest('kind: Pod\nmetadata: [').error).toBeTruthy();
    expect(parseManifest('apiVersion: v1\nkind: Pod\nmetadata:\n  name: a').object.metadata.name).toBe('a');
  });
});

it('maps a route to the workload its service selects', () => {
  const route = { kind: 'HTTPRoute', metadata: { name: 'r', namespace: 'shop' }, spec: { rules: [{ backendRefs: [{ name: 'front' }] }] } };
  const service = { metadata: { name: 'front', namespace: 'shop' }, spec: { selector: { app: 'web' } } };
  const [lane] = lanes({ routes: [route], services: [service], deployments: [deployment('api'), deployment('web')], statefulsets: [] });
  expect(lane.fronts.map(d => d.metadata.name)).toEqual(['web']);
  expect(lane.behind.map(d => d.metadata.name)).toEqual(['api']);
});

it('suggests a cluster name from its address', () => {
  expect(suggest('https://shop-prod-dns-1a2b3c.hcp.centralindia.azmk8s.io:443')).toBe('shop-prod');
  expect(suggest('https://10.0.0.4:6443')).toBe('');
});
