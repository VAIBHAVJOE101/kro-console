import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import { offerWith, Overlays } from '../components/overlay.jsx';
import { Button } from '../components/ui.jsx';
import { notAllowed, suggestRole, whyNot } from '../lib/access.js';
import { forHow, offerRequest } from './requests.jsx';

const roles = [
  { id: 'admin', name: 'Admin', platform: ['iam', 'onboard'], permissions: { workloads: ['view', 'restart', 'delete'] } },
  { id: 'viewer', name: 'Viewer', platform: [], permissions: { workloads: ['view'] } },
  { id: 'operator', name: 'Operator', platform: [], permissions: { workloads: ['view', 'restart'] } },
];
const fleet = { tenants: [], subscriptions: [], clusters: [{ id: 'c1', subscription: 's1' }] };
afterEach(() => { vi.restoreAllMocks(); offerWith(() => undefined); location.hash = ''; });

it('suggests the smallest role that allows it', () => {
  expect(suggestRole(roles, { verb: 'restart', group: 'workloads' }).id).toBe('operator');
  expect(suggestRole(roles, { verb: 'iam' }).id).toBe('admin');
  expect(suggestRole(roles).id).toBe('viewer');
});
it('describes how long access lasts', () => expect([null, 4, 24, 168].map(forHow)).toEqual(['No end date', '4 hours', '1 day', '7 days']));

it('turns a refused button into a request for that place', async () => {
  vi.spyOn(api, 'get').mockImplementation(async p => ({ '/requests': { mayRequest: true, requests: [], roles, subscriptions: [{ id: 's1', name: 'Retail' }] }, '/fleet': fleet, '/clusters/c1': { kinds: [], namespaces: ['shop'] } })[p]);
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  location.hash = '#/c/c1/r/deployments/shop/web';
  offerWith(offerRequest);
  const client = new QueryClient();
  client.setQueryData(['fleet'], fleet);
  render(<QueryClientProvider client={client}><Button deny={whyNot('restart', { kind: 'Deployment', permissionGroup: 'workloads' })}>Restart</Button><Overlays /></QueryClientProvider>);
  fireEvent.click(screen.getByText('Restart'));
  fireEvent.click(screen.getByText('Request access'));
  fireEvent.change(await screen.findByLabelText('Reason'), { target: { value: 'On call' } });
  fireEvent.click(screen.getByText('Send request'));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/requests', { role: 'operator', scope: { sub: 's1', cluster: 'c1', ns: 'shop' }, hours: 24, wanted: 'restart Deployment on web', reason: 'On call' }));
});
it('asks for platform permissions on the whole organization', () => {
  location.hash = '#/c/c1/r/deployments/shop/web';
  expect(offerRequest(notAllowed('onboard')).label).toBe('Request access');
  expect(offerRequest('Something else')).toBeUndefined();
});
