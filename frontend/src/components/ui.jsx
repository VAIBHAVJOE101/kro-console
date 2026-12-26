import { useMemo } from 'react';
import { diffLines, foldDiff } from '../lib/diff.js';
import { highlight } from '../lib/yaml.js';
import { Icon } from './Icon.jsx';
import { toast } from './overlay.jsx';

/** Small pieces used on every page. Class names come from styles/app.css. */

/** deny is the reason the action is unavailable. The button stays focusable and explains itself when pressed. */
export function Button({ icon, children, className = '', deny, onClick, title, ...rest }) {
  return (
    <button type="button" className={`btn ${className}`} aria-disabled={deny ? true : undefined} title={deny || title} onClick={e => (deny ? toast('bad', deny) : onClick?.(e))} {...rest}>
      {icon && <Icon name={icon} />}{children}
    </button>
  );
}

export const Segments = ({ value, options, onChange, label }) => (
  <div className="seg" role="group" aria-label={label}>
    {options.map(([v, text]) => (
      <button key={v} type="button" className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>
    ))}
  </div>
);
export const RANGES = [[900, '15m'], [3600, '1h'], [21600, '6h'], [86400, '24h'], [604800, '7d']];
export const RangePicker = ({ value, onChange }) => <Segments value={value} options={RANGES} onChange={onChange} label="Time range" />;

export const Select = ({ value, options, onChange, label, ...rest }) => (
  <select className="in" value={value} onChange={e => onChange(e.target.value)} aria-label={label} {...rest}>
    {options.map(o => {
      const [v, text] = Array.isArray(o) ? o : [o, o];
      return <option key={v} value={v}>{text}</option>;
    })}
  </select>
);

export const Search = ({ value, onChange, placeholder }) => (
  <span className="search">
    <Icon name="search" />
    <input className="in" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} autoComplete="off" spellCheck="false" />
  </span>
);

export const Card = ({ icon, title, sub, right, className = '', children }) => (
  <section className={`card ${className}`}>
    <div className="ch">{icon && <Icon name={icon} />}<h2>{title}</h2>{sub && <span className="sub">{sub}</span>}<span className="sp" />{right}</div>
    <div className="cb">{children}</div>
  </section>
);

/** Tinted icon tile. tint is one of ind, grn, amb, red, vio, sky, pnk, gry. */
export const Tile = ({ icon, tint = 'ind', className = '' }) => <span className={`tile c-${tint} ${className}`} aria-hidden="true"><Icon name={icon} /></span>;

export const Kpi = ({ label, value, detail, icon = 'chart', tint = 'ind', children }) => (
  <div className={`kpi c-${tint}`}>
    <div className="kt"><Tile icon={icon} tint={tint} /><div><div className="l">{label}</div><div className="v">{value}</div><div className="d">{detail}</div></div></div>
    {children && <div className="kz">{children}</div>}
  </div>
);

const TONE_ICONS = { ok: 'ok', warn: 'warn', bad: 'bad', info: 'spin', idle: 'idle' };
/** Status is always an icon and a word, never colour alone. */
export const Status = ({ tone, children, plate }) => <span className={`st ${tone} ${plate ? 'stp' : ''}`}><Icon name={TONE_ICONS[tone]} />{children}</span>;

export const Tabs = ({ value, tabs, onChange }) => (
  <div className="tabbar" role="tablist">
    {tabs.map(([v, text, icon]) => (
      <button key={v} type="button" role="tab" aria-selected={v === value} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{icon && <Icon name={icon} />}<span>{text}</span></button>
    ))}
  </div>
);

export const Empty = ({ title, children, action }) => <div className="empty"><b>{title}</b>{children}{action && <><br />{action}</>}</div>;
export const Failed = ({ error, retry }) => (
  <Empty title={error.status === 403 ? 'You do not have access to this' : 'This could not be loaded'} action={error.status !== 403 && retry && <Button icon="restart" onClick={() => retry()}>Try again</Button>}>{error.message}</Empty>
);
export const Note = ({ tone = '', icon, children }) => <div className={`note ${tone}`}><Icon name={icon || (tone === 'bad' ? 'bad' : tone === 'warn' ? 'warn' : 'info')} /><div>{children}</div></div>;

/** Grey shapes in the place of content that is on its way. */
export const Skeleton = ({ height = '1rem', width = '100%', className = '' }) => <div className={`skel ${className}`} style={{ height, width }} aria-hidden="true" />;
export const PageSkeleton = () => (
  <div className="page" aria-busy="true">
    <span className="sr" role="status">Loading</span>
    <Skeleton height="9rem" className="r" />
    <div className="kpis" style={{ margin: '1.125rem 0' }}>{[1, 2, 3, 4].map(i => <Skeleton key={i} height="8.5rem" className="r" />)}</div>
    <div className="grid g21"><Skeleton height="20rem" className="r" /><Skeleton height="20rem" className="r" /></div>
  </div>
);
export const RowsSkeleton = ({ rows = 8 }) => (
  <div style={{ padding: '1rem' }} aria-busy="true"><span className="sr" role="status">Loading</span>{Array.from({ length: rows }, (_, i) => <Skeleton key={i} height="2.5rem" className="line" />)}</div>
);

const TINTS = ['ind', 'pnk', 'sky', 'amb', 'vio', 'grn', 'red'];
export const Avatar = ({ person }) => {
  const tint = TINTS[[...person.id].reduce((n, c) => n + c.charCodeAt(0), 0) % TINTS.length];
  return <span className={`avatar c-${tint}`} aria-hidden="true">{person.service ? 'CI' : person.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()}</span>;
};

/**
 * A table that never scrolls sideways.
 * columns: {head, width (rem), right, priority (2 hides when narrow, 3 hides sooner), className}. rows: {key, cells, ...tr props}
 */
export function Table({ columns, rows }) {
  const cls = c => [c.right && 'r', c.className, c.priority && `p${c.priority}`].filter(Boolean).join(' ') || undefined;
  return (
    <div className="tw">
      <table className="tf">
        <thead><tr>{columns.map((c, i) => <th key={i} className={cls(c)} style={c.width ? { width: `${c.width}rem` } : undefined} aria-sort={c.sort}>{c.raw || <span>{c.head}</span>}</th>)}</tr></thead>
        <tbody>{rows.map(({ key, cells, ...props }) => <tr key={key} {...props}>{cells.map((cell, i) => <td key={i} className={cls(columns[i])}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Open a row by clicking anywhere on it, unless the click was on a control or selected text. */
export const rowClick = open => ({ onClick: e => !e.target.closest('input,a,button,label,select') && !String(getSelection()) && open() });

export const Facts = ({ items }) => <dl className="kv">{items.filter(Boolean).map(([k, v]) => <FactRow key={k} name={k}>{v}</FactRow>)}</dl>;
const FactRow = ({ name, children }) => <><dt>{name}</dt><dd>{children}</dd></>;
export const Chips = ({ map }) => (map && Object.keys(map).length ? Object.entries(map).map(([k, v]) => <span className="chip" key={k}>{k}={v}</span>) : 'None');

export const Code = ({ text }) => {
  const lines = useMemo(() => text.split('\n').map(highlight), [text]);
  return lines.map((parts, i) => <span key={i}>{parts.map(([c, t], j) => (c ? <span className={c} key={j}>{t}</span> : t))}{'\n'}</span>);
};

export function Diff({ before, after }) {
  const lines = useMemo(() => foldDiff(diffLines(before || '', after || '')), [before, after]);
  return <div className="diff">{lines.map(([op, text], i) => <div key={i} className={{ '+': 'a', '-': 'd', g: 'g' }[op]}>{op === 'g' ? text : `${op} ${text}`}</div>)}</div>;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('ok', 'Copied');
  } catch {
    toast('bad', 'The browser blocked copying. Select the text and copy it instead.');
  }
}
export function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
