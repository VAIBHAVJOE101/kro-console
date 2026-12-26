import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import { closeModal, Overlays } from '../components/overlay.jsx';
import { cost, setCurrency } from '../lib/format.js';
import { adviceText, changeText, Optimize, totals, trend } from './Optimize.jsx';
import { daysText, openPolicy, rulesText, START } from './policy.jsx';

const size = (cpu, memory) => ({ cpu, memory, cpuLimit: 0, memoryLimit: 1024 });
const workload = { cluster: 'c1', key: 'deployments', kind: 'Deployment', ns: 'shop', name: 'web', replicas: 2, cost: 40, wasted: 20, hours: 96, advice: 'requests', saving: 22, notes: [], blocked: null, policy: null, mode: 'recommend', asleep: false, healthy: true, parts: [{ name: 'web', now: size(1000, 1024), cpuPeak: 200, memoryPeak: 300, killed: false, next: size(230, 360) }] };
const overview = {
  clusters: [{ id: 'c1', problem: null, bill: 900, reserved: 400, used: 200, storage: 100, pools: [{ name: 'general', type: 'D4', nodes: 6, enough: 4, enoughAfter: 3, nodeCost: 150 }], nodesSaved: 450, freed: 22, asleep: 0, couldSleep: 0, workloads: 1, hours: 96 }],
  rows: [{ workload, waiting: null }], more: 0, namespaces: [], unused: [{ cluster: 'c1', key: 'persistentvolumeclaims', kind: 'PersistentVolumeClaim', ns: 'shop', name: 'old', why: 'No pod mounts it', cost: 50 }], days: [], budgets: [], saved: 0,
};
const role = verbs => ({ roles: [{ id: 'r', name: 'R', platform: [], permissions: { workloads: verbs } }], grants: [{ role: 'r', scope: {} }] });
function show(ui, verbs) {
  vi.spyOn(api, 'get').mockImplementation(async p => ({ '/optimize': overview, '/optimize/policies': [], '/session': role(verbs), '/fleet': { tenants: [], subscriptions: [], clusters: [{ id: 'c1', subscription: 's1' }] } })[p]);
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{ui}<Overlays /></MemoryRouter></QueryClientProvider>);
}
afterEach(() => {
  closeModal();
  cleanup();
  vi.restoreAllMocks();
});

it('counts only nodes and unused things as savings', () => expect(totals(overview)).toEqual({ bill: 1000, nodes: 450, unused: 50, freed: 22 }));
it('writes amounts', () => expect([1234.4, 0.42, 0, -12].map(cost)).toEqual(['$1,234', '$0.42', '$0', '-$12']));
it('writes other currencies', () => {
  setCurrency('INR');
  expect([1234567, 2.654].map(cost)).toEqual(['₹12,34,567', '₹2.65']);
  setCurrency('EUR');
  expect(cost(1234)).toBe('€1,234');
  setCurrency();
});
it('explains recommendations and changes', () => {
  expect(adviceText(workload)).toEqual(['1 cores, 1.0 GiB', '230m, 360 MiB'].map(t => t.replace('1 cores', '1 core')));
  expect(adviceText({ ...workload, advice: 'idle' })).toEqual(['No work for 4 days', 'Scale to zero']);
  expect(changeText({ type: 'idle', before: { replicas: 1 }, after: { replicas: 0 } })).toBe('1 replica to 0');
});
it('describes policies', () => {
  expect([[1, 2, 3, 4, 5], [6, 7], [1, 2, 3, 4, 5, 6, 7], [1, 3, 5]].map(daysText)).toEqual(['Mon to Fri', 'Sat, Sun', 'every day', 'Mon, Wed, Fri']);
  expect(rulesText({ ...START, mode: 'automatic', requests: false, sleep: { days: [1, 2, 3, 4, 5], from: '08:00', to: '20:00', zone: 'UTC' } })).toBe('awake Mon to Fri, 08:00 to 20:00');
});
it('leaves out days on which a cluster is missing', () => {
  const day = (d, cluster) => ({ day: d, cluster, nodes: 10, reserved: 5, used: 2 });
  expect(trend([day('2026-01-02', 'a'), day('2026-01-02', 'b'), day('2026-01-01', 'a')]).map(p => p.slice(1))).toEqual([[20, 10, 4]]);
});
it('applies the chosen recommendation after asking', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ done: 1, failed: [] });
  show(<Optimize tab="savings" />, ['view', 'edit', 'scale']);
  fireEvent.click(await screen.findByLabelText('Select web'));
  fireEvent.click(screen.getByText('Apply 1'));
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByText('Apply'));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/optimize/apply', { items: [{ cluster: 'c1', key: 'deployments', ns: 'shop', name: 'web' }] }));
});
it('does not let people without edit select anything', async () => {
  show(<Optimize tab="savings" />, ['view']);
  expect((await screen.findByLabelText('Select web')).disabled).toBe(true);
});
it('saves a policy for one deployment', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  show(null, ['view', 'edit', 'scale']);
  openPolicy({ cluster: 'c1', ns: 'shop', kind: 'Deployment', name: 'web' });
  fireEvent.click(await screen.findByText('Automatic'));
  fireEvent.click(screen.getByText('Sleep outside working hours'));
  fireEvent.click(screen.getByText('Save policy'));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/optimize/policies', expect.objectContaining({ cluster: 'c1', ns: 'shop', kind: 'Deployment', name: 'web', rules: expect.objectContaining({ mode: 'automatic', sleep: expect.objectContaining({ from: '08:00' }) }) })));
});
