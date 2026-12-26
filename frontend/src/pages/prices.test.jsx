import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import { Costs } from './prices.jsx';

const prices = { cpu: 0.03, memory: 0.004, gpu: 1, storage: 0.04, balancer: 18, nodes: { old: 2 }, pools: { 'gone/pool': 3 }, discount: 0, spotDiscount: 0, currency: 'USD' };
beforeEach(() => {
  vi.spyOn(api, 'get').mockResolvedValue({ prices, pools: [{ cluster: 'c1', name: 'general', type: 'D4', spot: false, nodes: 3, hourly: 0.2, priced: 'size' }], silent: [] });
  render(<QueryClientProvider client={new QueryClient()}><Costs /></QueryClientProvider>);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('saves a pool price and keeps prices of pools it cannot see', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue();
  fireEvent.change(await screen.findByLabelText('Price for general on c1'), { target: { value: '0.5' } });
  fireEvent.change(screen.getByLabelText('Price for old'), { target: { value: '' } });
  fireEvent.click(screen.getByText('Save prices'));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/optimize/prices', { ...prices, nodes: {}, pools: { 'gone/pool': 3, 'c1/general': 0.5 } }));
});
it('asks for a rate before changing the currency', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue();
  fireEvent.change(await screen.findByRole('combobox', { name: /Currency/ }), { target: { value: 'INR' } });
  fireEvent.change(screen.getByLabelText(/1 USD in INR/), { target: { value: '80' } });
  fireEvent.click(screen.getByText('Change to INR'));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/optimize/currency', { currency: 'INR', rate: 80, budgets: true }));
});
