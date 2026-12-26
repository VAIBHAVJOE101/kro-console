import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import { Overlays } from '../components/overlay.jsx';
import { Audit } from './Audit.jsx';

vi.mock('react-router', async original => ({ ...(await original()), useNavigate: () => () => {}, useParams: () => ({}), useSearchParams: () => [new URLSearchParams(), () => {}] }));
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

const answers = { '/session': { user: { id: 'a', name: 'A', groups: [] }, roles: [{ id: 'admin', platform: ['audit'], permissions: {} }], grants: [{ id: '1', role: 'admin', scope: { sub: '', cluster: '', ns: '', kind: '', name: '' } }] }, '/fleet': { tenants: [], subscriptions: [], clusters: [] } };
const check = async (broken, words) => {
  vi.spyOn(api, 'get').mockImplementation(async p => answers[p] ?? (p.startsWith('/audit/summary') ? { everyone: true, total: 0, changes: 0, denied: 0, people: 0, types: [], bars: [{ from: '2026-01-01T00:00:00Z', succeeded: 0, denied: 0 }], names: [] } : []));
  vi.spyOn(api, 'post').mockResolvedValue({ entries: 7, broken });
  const client = new QueryClient();
  for (const [path, value] of Object.entries(answers)) client.setQueryData([path.slice(1)], value);
  render(<QueryClientProvider client={client}><Audit /><Overlays /></QueryClientProvider>);
  fireEvent.click(await screen.findByText('Verify integrity'));
  expect(await screen.findByText(words)).toBeTruthy();
};
it('reports an intact audit log as intact', () => check([], /7 entries checked/));
it('names the first entry that was changed', () => check([5, 6], /Entry 5 does not match/));
