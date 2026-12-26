import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Overlays } from '../components/overlay.jsx';
import { Button } from '../components/ui.jsx';
import { describeKind } from '../lib/kinds.js';
import { select } from './Explorer.jsx';

const kind = { ...describeKind({ kind: 'Pod', verbs: [] }), namespaced: true };
const pod = (name, namespace, restartCount, phase = 'Running') => ({ metadata: { name, namespace, labels: { app: name }, creationTimestamp: '2026-01-01T00:00:00Z' }, spec: { containers: [] }, status: { phase, containerStatuses: [{ restartCount, ready: true }] } });
const pods = [pod('b', 'one', 2), pod('a', 'one', 10), pod('c', 'two', 0, 'Failed')];
const names = (state, ns) => select(kind, pods, { search: '', sort: 'Name', dir: 1, issues: false, ...state }, ns).map(o => o.metadata.name);

it('sorts numbers as numbers and names as names', () => {
  expect(names({})).toEqual(['a', 'b', 'c']);
  expect(names({ sort: 'Restarts', dir: -1 })).toEqual(['a', 'b', 'c']);
});
it('filters by label, namespace and problems', () => {
  expect(names({ search: 'app=b' })).toEqual(['b']);
  expect(names({}, 'two')).toEqual(['c']);
  expect(names({ issues: true })).toEqual(['c']);
});
it('explains a button the person may not use, and does not run it', () => {
  const run = vi.fn();
  render(<><Button deny="Your roles do not include this" onClick={run}>Delete</Button><Overlays /></>);
  fireEvent.click(screen.getByText('Delete'));
  expect(run).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('Your roles do not include this');
});
