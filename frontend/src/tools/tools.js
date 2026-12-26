import { createStore } from '../lib/store.js';

/** Open tool windows: logs, shells, kubectl and editors. They stay open while the person moves between pages. */
export const tools = createStore({ tabs: [], active: null, minimized: false, docked: false, large: false, height: 320 });

/** Tabs with unsaved text register here, so closing one can ask first. */
export const unsaved = new Set();

export function openTool(tab) {
  tools.set(s => ({ tabs: s.tabs.some(t => t.id === tab.id) ? s.tabs : [...s.tabs, tab], active: tab.id, minimized: false }));
}
export function closeTool(id) {
  unsaved.delete(id);
  tools.set(s => {
    const tabs = s.tabs.filter(t => t.id !== id);
    return { tabs, active: s.active === id ? tabs.at(-1)?.id ?? null : s.active };
  });
}
export const closeAllTools = () => {
  unsaved.clear();
  tools.set({ tabs: [], active: null });
};
/** A centred window would cover the next page, so it steps aside. A docked one stays. */
export const stepAside = () => {
  const { tabs, docked, minimized } = tools.get();
  if (tabs.length && !docked && !minimized) tools.set({ minimized: true });
};
export const openKubectl = cluster => openTool({ type: 'kubectl', id: `kubectl/${cluster}`, title: `kubectl on ${cluster}`, cluster });
