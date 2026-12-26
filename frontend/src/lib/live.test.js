import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import { followLogs } from './follow.js';
import { lanes } from './serviceMap.js';
import { openShell } from './shell.js';
import { queueOf, reached } from './traffic.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('deletes with a POST, because Akamai refuses DELETE', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
  await api.delete('/access/grants/7');
  expect(fetch).toHaveBeenCalledWith('/api/access/grants/7/delete', expect.objectContaining({ method: 'POST' }));
});

it('polls logs from the last line of each pod and stops when told', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValueOnce({ lines: [{ pod: 'a', text: '2026-01-01T00:00:01Z one' }] }).mockResolvedValue({ lines: [] });
  const seen = [];
  const stop = followLogs({ live: 'poll', seconds: 2 }, '/x', { pod: ['a', 'b'] }, { opened() {}, line: (p, t) => seen.push(`${p} ${t}`), ended() {}, lost() {} });
  await vi.advanceTimersByTimeAsync(2100);
  expect(seen).toEqual(['a 2026-01-01T00:00:01Z one']);
  expect(get.mock.calls[1][0]).toBe('/x/since?pod=a&pod=b&after=2026-01-01T00%3A00%3A01Z&after=');
  stop();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(get).toHaveBeenCalledTimes(2);
});

it('sends keys of a polled shell in order, one request at a time', async () => {
  const sent = [];
  let finish;
  vi.spyOn(api, 'post').mockImplementation((path, body) => {
    if (path === '/shell') return Promise.resolve({ id: 's' });
    if (path.endsWith('/output')) return new Promise(() => {});
    sent.push(atob(body.bytes));
    return new Promise(done => { finish = done; });
  });
  const shell = openShell('poll', {}, { opened() {}, output() {}, ended() {} });
  shell.type('l');
  await vi.advanceTimersByTimeAsync(1);
  shell.type('s');
  shell.type('\r');
  expect(sent).toEqual(['l']);
  finish();
  await vi.advanceTimersByTimeAsync(1);
  expect(sent).toEqual(['l', 's\r']);
});

const workload = (name, env = [], ns = 'shop') => ({ kind: 'Deployment', metadata: { name, namespace: ns }, spec: { template: { metadata: { labels: { app: name } }, spec: { containers: [{ name, env }] } } } });
const service = (name, type = 'ClusterIP', ns = 'shop') => ({ metadata: { name, namespace: ns, annotations: { 'external-dns.alpha.kubernetes.io/hostname': `${name}.example.com` } }, spec: { type, selector: { app: name } } });

it('recognizes how work reaches a workload', () => {
  expect(queueOf(workload('w', [{ name: 'SPRING_KAFKA_BOOTSTRAP_SERVERS' }, { name: 'KAFKA_GROUP_ID', value: 'orders' }]))).toMatchObject({ system: 'Kafka', group: 'orders' });
  expect(queueOf(workload('w'))).toBeNull();
  const scaler = { metadata: { namespace: 'shop' }, spec: { scaleTargetRef: { name: 'w' }, triggers: [{ type: 'kafka', metadata: { consumerGroup: 'g', topic: 't' } }] } };
  expect(queueOf(workload('w'), [scaler])).toEqual({ system: 'Kafka', topic: 't', group: 'g' });
  expect(reached(workload('api'), { services: [service('api', 'LoadBalancer')], pods: [{ spec: { containers: [{ name: 'istio-proxy' }] } }] })).toMatchObject({ balancers: [{ address: 'api.example.com' }], mesh: true, queue: null });
});

it('maps namespaces that no gateway leads to', () => {
  const kafka = [{ name: 'KAFKA_BROKERS' }];
  const map = lanes({ routes: [], statefulsets: [], services: [service('img', 'LoadBalancer'), service('api', 'ClusterIP', 'inner'), service('dns', 'ClusterIP', 'kube-system')], deployments: [workload('img'), workload('worker', kafka), workload('api', [], 'inner'), workload('dns', [], 'kube-system')] });
  expect(map.map(l => [l.ns, ...l.links.map(w => w.type)])).toEqual([['inner', 'internal'], ['shop', 'balancer', 'queue']]);
});
