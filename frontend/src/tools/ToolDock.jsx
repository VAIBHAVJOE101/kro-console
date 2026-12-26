import { lazy, Suspense, useEffect, useRef } from 'react';
import { Icon } from '../components/Icon.jsx';
import { confirm } from '../components/overlay.jsx';
import { Empty } from '../components/ui.jsx';
import Editor from './Editor.jsx';
import Kubectl from './Kubectl.jsx';
import Logs from './Logs.jsx';
import { closeTool, tools, unsaved } from './tools.js';

const Shell = lazy(() => import('./Shell.jsx')); // the terminal emulator is large, so it loads on first use
const VIEWS = { logs: Logs, shell: Shell, kubectl: Kubectl, editor: Editor };
const ICONS = { logs: 'logs', shell: 'term', kubectl: 'term', editor: 'edit' };

export function askAndClose(tab) {
  if (!unsaved.has(tab.id)) return closeTool(tab.id);
  confirm({ title: 'Discard your changes?', danger: true, action: 'Discard', body: <p>{tab.title} has edits that are not applied.</p>, run: () => closeTool(tab.id) });
}

export function ToolDock() {
  const { tabs, active, minimized, docked, large, height } = tools.use();
  const box = useRef(null);
  useEffect(() => {
    document.documentElement.style.setProperty('--dk', minimized ? '3.5rem' : `${height + 10}px`);
  }, [minimized, height]);
  if (!tabs.length) return <section id="dock" aria-label="Tools" />;
  const big = docked ? height > 600 : large;
  const drag = e => {
    const y = e.clientY;
    const from = box.current.offsetHeight;
    const most = box.current.parentElement.clientHeight - 60;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.onpointermove = m => tools.set({ minimized: false, height: Math.max(120, Math.min(most, from + y - m.clientY)) });
    e.currentTarget.onpointerup = u => (u.currentTarget.onpointermove = null);
  };
  const control = (icon, label, change) => <button type="button" className="btn ghost ic sm" onClick={() => tools.set(change)} title={label} aria-label={label}><Icon name={icon} /></button>;
  return (
    <>
      <section id="dock" ref={box} className={minimized || docked ? 'low' : `ctr ${large ? 'max' : ''}`} style={{ height: minimized ? '2.875rem' : docked ? height : undefined }} aria-label="Tools">
        <div className="grip" aria-hidden="true" onPointerDown={drag} />
        <div className="dtabs">
          <div className="list" role="tablist" aria-label="Open tools">
            {tabs.map(t => (
              <div className={`dt ${t.id === active ? 'on' : ''}`} key={t.id}>
                <button type="button" role="tab" aria-selected={t.id === active} onClick={() => tools.set({ active: t.id, minimized: false })}><Icon name={ICONS[t.type]} /><span className="trunc">{t.title}</span></button>
                <button type="button" className="x" onClick={() => askAndClose(t)} aria-label={`Close ${t.title}`}><Icon name="x" /></button>
              </div>
            ))}
          </div>
          {control(docked ? 'win' : 'dockb', docked ? 'Open in the center' : 'Dock to the bottom', { docked: !docked, minimized: false, height: 320 })}
          {control('max', big ? 'Restore size' : 'Enlarge', docked ? { height: big ? 320 : 2000, minimized: false } : { large: !large, minimized: false })}
          {control(minimized ? 'up' : 'down', minimized ? 'Expand' : 'Minimize', { minimized: !minimized })}
        </div>
        {tabs.map(t => {
          const View = VIEWS[t.type];
          return <div className="dp" key={t.id} hidden={t.id !== active || minimized}><Suspense fallback={<Empty title="Opening" />}><View tab={t} visible={t.id === active && !minimized} close={() => closeTool(t.id)} /></Suspense></div>;
        })}
      </section>
      <div className="kscrim" onClick={() => tools.set({ minimized: true })} />
    </>
  );
}
