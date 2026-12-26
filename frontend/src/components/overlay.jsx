import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createStore } from '../lib/store.js';
import { Icon } from './Icon.jsx';

/** Dialogs, menus and short messages. Any code may open one; <Overlays /> draws them once, on top of the page. */
const overlay = createStore({ modal: null, menu: null, toasts: [] });
let nextId = 1;
let returnFocus = null;
let offer = () => undefined;
/** f(text) may return {label, run}: a way forward that is shown with a message about something refused. */
export const offerWith = f => {
  offer = f;
};

/** tone is ok or bad. Pass recorded=true when the action is in the audit log. */
export function toast(tone, text, recorded = false) {
  const id = nextId++;
  overlay.set(s => ({ toasts: [...s.toasts.slice(-1), { id, tone, text, recorded, action: tone === 'bad' ? offer(text) : undefined }] }));
  setTimeout(() => dismiss(id), tone === 'bad' ? 7000 : 4200);
}

const dismiss = id => overlay.set(s => ({ toasts: s.toasts.filter(t => t.id !== id) }));

export function openModal(content, { size = '', label = 'Dialog' } = {}) {
  if (!overlay.get().modal) returnFocus = document.activeElement;
  overlay.set({ menu: null, modal: { id: nextId++, content, size, label } });
}
export function closeModal() {
  overlay.set({ modal: null });
  if (returnFocus?.isConnected) returnFocus.focus();
  returnFocus = null;
}
export const modalOpen = () => !!overlay.get().modal;

/** items: 'heading', '-', or {icon, label, small, run, deny, danger}. deny is the reason the item is unavailable. */
export function openMenu(anchor, items) {
  if (overlay.get().menu?.anchor === anchor) return closeMenu();
  overlay.set({ menu: { id: nextId++, anchor, items } });
}
/** A panel attached to a button, such as notifications. */
export function openPanel(anchor, content, label) {
  if (overlay.get().menu?.anchor === anchor) return closeMenu();
  overlay.set({ menu: { id: nextId++, anchor, content, label } });
}
export function closeMenu(refocus) {
  const { menu } = overlay.get();
  if (!menu) return;
  overlay.set({ menu: null });
  if (refocus && menu.anchor.isConnected) menu.anchor.focus();
}
export const menuOpen = () => !!overlay.get().menu;

/** Asks before doing something. type makes the person type a name first. run may return a promise; the dialog stays open if it fails. */
export const confirm = options => openModal(<Confirm {...options} />, { label: options.title });

function Confirm({ title, body, action, danger, type, run }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async e => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if ((await run(new FormData(e.target))) !== false) closeModal();
    } catch (x) {
      setError(x.message);
    }
    setBusy(false);
  };
  return (
    <form onSubmit={submit} style={{ display: 'contents' }}>
      <div className="mh"><h2>{title}</h2></div>
      <div className="mb">
        <div className="stack">{body}</div>
        {type && (
          <label className="f" style={{ margin: '1rem 0 0' }}>
            Type <span className="mono">{type}</span> to confirm
            <input className="in mono" value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" spellCheck="false" autoFocus />
          </label>
        )}
        {error && <div className="note bad" role="alert" style={{ marginTop: '1rem' }}><Icon name="bad" /><div>{error}</div></div>}
      </div>
      <div className="mf">
        <button type="button" className="btn" onClick={closeModal}>Cancel</button>
        <button type="submit" className={`btn ${danger ? 'badfill' : 'pri'}`} disabled={busy || (!!type && typed !== type)} autoFocus={!type}>
          {busy && <Icon name="spin" className="spin" />}{action}
        </button>
      </div>
    </form>
  );
}

export function ModalHead({ title, sub, children }) {
  return (
    <div className="mh row nw">
      <div className="sp"><h2>{title}</h2>{sub && <p className="dim">{sub}</p>}</div>
      {children}
      <button type="button" className="btn ghost ic sm" onClick={closeModal} aria-label="Close"><Icon name="x" /></button>
    </div>
  );
}

function Modal({ content, size, label }) {
  const box = useRef(null);
  useEffect(() => {
    if (!box.current.contains(document.activeElement)) box.current.querySelector('.in, .mf .btn, button')?.focus();
  }, []);
  const trap = e => {
    if (e.key !== 'Tab') return;
    const all = [...box.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea,a[href],[tabindex="0"]')];
    const i = all.indexOf(document.activeElement);
    if (e.shiftKey ? i <= 0 : i === all.length - 1) {
      e.preventDefault();
      all.at(e.shiftKey ? -1 : 0)?.focus();
    }
  };
  return (
    <div className="scrim" onPointerDown={e => e.target === e.currentTarget && closeModal()} onKeyDown={trap}>
      <div className={`modal ${size}`} ref={box} role="dialog" aria-modal="true" aria-label={label}>{content}</div>
    </div>
  );
}

function Menu({ anchor, items, content, label }) {
  const box = useRef(null);
  const [place, setPlace] = useState({ visibility: 'hidden' });
  useLayoutEffect(() => {
    const a = anchor.getBoundingClientRect();
    const w = box.current.offsetWidth;
    const h = box.current.offsetHeight;
    const clampY = y => Math.max(8, Math.min(y, innerHeight - h - 8));
    setPlace(
      anchor.closest('.rail')
        ? { left: a.right + 10, top: clampY(a.top) }
        : { left: Math.max(8, Math.min(innerWidth - w - 8, a.right - w < 8 ? a.left : a.right - w)), top: a.bottom + h + 8 > innerHeight ? clampY(a.top - h - 4) : a.bottom + 4 },
    );
  }, [anchor]);
  useEffect(() => {
    box.current.querySelector('button')?.focus({ preventScroll: true });
    const outside = e => !box.current?.contains(e.target) && !anchor.contains(e.target) && closeMenu();
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [anchor]);
  if (content) return <div className="menu notif" ref={box} style={place} role="dialog" aria-label={label}>{content}</div>;
  const move = e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...box.current.querySelectorAll('button')];
    all[(all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
  };
  return (
    <div className="menu" ref={box} style={place} role="menu" onKeyDown={move}>
      {items.filter(Boolean).map((x, i) =>
        x === '-' ? <hr key={i} /> : typeof x === 'string' ? <div className="mt" key={i}>{x}</div> : (
          <button
            key={i} type="button" role="menuitem" className={x.danger ? 'danger' : ''} aria-disabled={x.deny ? true : undefined} title={x.deny || undefined}
            onClick={() => {
              if (x.deny) return toast('bad', x.deny);
              closeMenu();
              x.run();
            }}
          >
            {x.icon && <Icon name={x.icon} />}<span>{x.label}{x.small && <small>{x.small}</small>}</span>
          </button>
        ),
      )}
    </div>
  );
}

export function Overlays() {
  const { modal, menu, toasts } = overlay.use();
  return (
    <>
      <div id="overlay">{modal && <Modal key={modal.id} {...modal} />}</div>
      {menu && <Menu key={menu.id} {...menu} />}
      <div id="toasts">
        {toasts.map(t => (
          <div key={t.id} className={`toast ${t.tone}`} role={t.tone === 'bad' ? 'alert' : 'status'}>
            <Icon name={t.tone === 'bad' ? 'bad' : 'ok'} /><div>{t.text}{t.recorded && <small>Recorded in the audit log</small>}{t.action && <button type="button" onClick={() => { dismiss(t.id); t.action.run(); }}>{t.action.label}</button>}</div>
          </div>
        ))}
      </div>
    </>
  );
}
