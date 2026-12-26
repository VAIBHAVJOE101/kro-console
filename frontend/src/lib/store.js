import { useSyncExternalStore } from 'react';

/** A small store for state that several distant parts of the page share. */
export function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  const store = {
    get: () => state,
    set: change => {
      state = { ...state, ...(typeof change === 'function' ? change(state) : change) };
      listeners.forEach(l => l());
    },
    subscribe: l => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    /** Pick a part of the state. The selector must return stored values, not new objects. */
    use: (select = s => s) => useSyncExternalStore(store.subscribe, () => select(state)),
  };
  return store;
}

const read = (key, fallback) => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};

/** Looks, saved in this browser. Applied to the document so the stylesheet can react. */
export const prefs = createStore({
  theme: read('kro-theme-2', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  accent: read('kro-accent', 'indigo'),
  density: read('kro-density', 'cozy'),
  side: read('kro-side', ''),
});

const KEYS = { theme: 'kro-theme-2', accent: 'kro-accent', density: 'kro-density', side: 'kro-side' };
export function applyPrefs() {
  const p = prefs.get();
  Object.assign(document.documentElement.dataset, { theme: p.theme, accent: p.accent, density: p.density });
}
export function setPref(name, value) {
  prefs.set({ [name]: value });
  applyPrefs();
  try {
    localStorage.setItem(KEYS[name], value);
  } catch {
    // private windows may refuse to store it
  }
}
export const toggleTheme = () => setPref('theme', prefs.get().theme === 'dark' ? 'light' : 'dark');

/** Choices that should survive moving between pages, but not a reload. */
export const view = createStore({
  range: 3600,
  tabs: [], // open clusters, in order
  last: {}, // cluster -> last address inside it
  fleet: '/overview',
  namespace: {}, // cluster -> namespace filter
  explorer: {}, // cluster/kind -> filter, sort and selection
  openGroups: {}, // cluster -> sidebar categories
  closedBranches: [],
  scope: {}, // selected scope on the access page
  sideOpen: false,
});

export function toggleSide() {
  if (innerWidth <= 820) view.set(s => ({ sideOpen: !s.sideOpen }));
  else setPref('side', prefs.get().side === 'mini' ? '' : 'mini');
}
