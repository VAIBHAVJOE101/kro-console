import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { clock, DAY, dayAndTime } from '../lib/format.js';
import { TONES } from '../lib/kinds.js';
import { prefs } from '../lib/store.js';
import { Icon } from './Icon.jsx';

export const loadColor = v => (v >= 90 ? 'var(--bad)' : v >= 75 ? 'var(--warn)' : 'var(--s1)');

/** Each cluster keeps its colour everywhere. Order of connection decides it, so a filter never repaints a line. */
export function clusterColor(clusters, id) {
  const i = clusters.toSorted((a, b) => a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id)).findIndex(c => c.id === id);
  return i >= 0 && i < 8 ? `var(--s${i + 1})` : 'var(--idle)';
}

/** Small filled trend line that stretches to its box. data: [[time, value]] */
export function Trend({ data, color = 'var(--s1)' }) {
  const id = useId();
  if (!data || data.length < 2) return null;
  const v = data.map(d => d[1]);
  const top = Math.max(...v);
  const low = Math.min(...v) * 0.94;
  const line = v.map((y, i) => `${i ? 'L' : 'M'}${((i * 200) / (v.length - 1)).toFixed(1)} ${(33 - (28 * (y - low)) / (top - low || 1)).toFixed(1)}`).join('');
  return (
    <svg className="area" viewBox="0 0 200 36" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop stopColor={color} stopOpacity=".24" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <path d={`${line}L200 36L0 36Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** One stacked bar. parts: [value, colour, name] */
export function Stack({ parts }) {
  const shown = parts.filter(p => p[0]);
  return <div className="sevbar" role="img" aria-label={shown.map(p => `${p[0]} ${p[2]}`).join(', ')}>{shown.map(([n, color, name]) => <i key={name} style={{ flex: n, background: color }} title={`${n} ${name}`} />)}</div>;
}
export const ToneStack = ({ counts }) => <Stack parts={Object.entries(TONES).map(([t, { color, name }]) => [counts?.[t] || 0, color, name])} />;

export const Ring = ({ value, label, color }) => (
  <div className="ring" role="img" aria-label={`${label}: ${Math.round(value)} percent`}>
    <svg viewBox="0 0 60 60" aria-hidden="true">
      <circle cx="30" cy="30" r="25" fill="none" stroke="var(--zone2)" strokeWidth="6" />
      <circle cx="30" cy="30" r="25" fill="none" stroke={color || loadColor(value)} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${(Math.min(100, value) * 1.5708).toFixed(1)} 200`} transform="rotate(-90 30 30)" />
    </svg>
    <b className="num">{Math.round(value)}<small>%</small></b><span>{label}</span>
  </div>
);

/** Columns, the last one highlighted. bars: [label, value, tooltip] */
export function Columns({ bars, label }) {
  if (!bars.length) return null;
  const top = Math.max(...bars.map(b => b[1])) || 1;
  return (
    <>
      <div className="cols" role="img" aria-label={label}>{bars.map((b, i) => <div key={i} title={b[2]}><i className={i === bars.length - 1 ? 'hi' : ''} style={{ height: `${Math.max(3, (b[1] / top) * 100)}%` }} /></div>)}</div>
      <div className="row nw dim3 colx"><span>{bars[0][0]}</span><span className="sp" /><span>{bars[Math.floor(bars.length / 2)][0]}</span><span className="sp" /><span>{bars.at(-1)[0]}</span></div>
    </>
  );
}

/** Horizontal bars. rows: {key, label, sub, value, percent, color} */
export const Bars = ({ rows }) => (
  <div className="hbars">
    {rows.map(r => (
      <div key={r.key}>
        <div className="row nw"><span className="trunc">{r.label}{r.sub && <span className="dim3"> {r.sub}</span>}</span><span className="sp" /><b className="num nowrap">{r.value}</b></div>
        <i><b style={{ width: `${Math.max(1.5, Math.min(100, r.percent))}%`, background: r.color || 'var(--s1)' }} /></i>
      </div>
    ))}
  </div>
);

/** A value with a thin bar under it, for table cells. */
export const Use = ({ text, percent, title }) => <div className="use" title={title}><span className="num">{text}</span><i><b style={{ width: `${Math.max(2, Math.min(100, percent))}%`, background: loadColor(percent) }} /></i></div>;
export const Meter = ({ value }) => <span className="meter" style={{ '--m': loadColor(value) }}><i><b style={{ width: `${Math.min(100, value)}%` }} /></i><span>{Math.round(value)}%</span></span>;
export const Pips = ({ ready, total }) => (
  <div className="pips">
    {total <= 8 ? Array.from({ length: total }, (_, i) => <i key={i} className={i < ready ? 'on' : ready ? 'mid' : 'off'} />) : <i className="bar"><b style={{ width: `${(ready / total) * 100}%` }} /></i>}
    <span className="num">{ready}/{total}</span>
  </div>
);

function arc(radius, from, to) {
  const at = t => `${(88 + radius * Math.sin(t)).toFixed(2)} ${(88 - radius * Math.cos(t)).toFixed(2)}`;
  return `M${at(from)}A${radius} ${radius} 0 ${to - from > Math.PI ? 1 : 0} 1 ${at(to)}`;
}
/** parts: [label, value, colour] */
export function Donut({ parts, label }) {
  const total = parts.reduce((n, p) => n + p[1], 0);
  const gap = parts.length > 1 ? 0.06 : 0;
  let angle = 0;
  return (
    <>
      <div className="don">
        <svg viewBox="0 0 176 176" aria-hidden="true">
          {!total && <path d={arc(76, 0, Math.PI * 1.9999)} fill="none" stroke="var(--zone2)" strokeWidth="15" />}
          {parts.filter(p => p[1]).map(([name, value, color]) => {
            const from = angle;
            angle += (value / total) * Math.PI * 2;
            return <path key={name} d={arc(76, from + gap / 2, Math.max(from + gap / 2 + 0.015, Math.min(angle - gap / 2, from + Math.PI * 1.9999)))} fill="none" stroke={color} strokeWidth="15"><title>{`${value} ${name}`}</title></path>;
          })}
        </svg>
        <div><span>{label}</span><b className="num">{total.toLocaleString('en-US')}</b></div>
      </div>
      <div className="leg">{parts.map(([name, value, color]) => <div key={name}><i style={{ background: color }} /><span className="trunc sp">{name}</span><span className="dim3 num">{value}</span><b>{Math.round((value / (total || 1)) * 100)}%</b></div>)}</div>
    </>
  );
}

const TICKS = 36;
export const Gauge = ({ value, label }) => (
  <div className="gau" role="img" aria-label={`${label}: ${Math.round(value)} percent`}>
    <svg viewBox="0 0 220 122" aria-hidden="true">
      {Array.from({ length: TICKS }, (_, i) => {
        const x = Math.cos((Math.PI * i) / (TICKS - 1));
        const y = Math.sin((Math.PI * i) / (TICKS - 1));
        return <path key={i} d={`M${110 - 82 * x} ${114 - 82 * y}L${110 - 104 * x} ${114 - 104 * y}`} stroke={((i + 0.5) / TICKS) * 100 <= value ? loadColor(value) : 'var(--zone2)'} strokeWidth="5" strokeLinecap="round" />;
      })}
    </svg>
    <div><b className="num">{Math.round(value)}%</b><span>{label}</span></div>
  </div>
);

const RAMP = ['#e6e8ff', '#cbd0ff', '#a9b1fe', '#838dfa', '#5663f0', '#434dd0', '#2e359c'];
/** One hue from light to dark, turned around on dark surfaces. */
export function heat(value, theme) {
  const step = Math.max(0, Math.min(6, Math.floor((value / 100) * 7)));
  const i = theme === 'dark' ? 6 - step : step;
  return { background: RAMP[i], color: i > 3 ? '#fff' : '#0b1220' };
}
export function HeatKey() {
  const theme = prefs.use(p => p.theme);
  return (
    <span className="row nw dim3" style={{ fontSize: 'max(10.5px,.75rem)', gap: '.3125rem' }}>
      0%<span className="row nw" style={{ gap: 1 }}>{[5, 20, 35, 50, 65, 80, 95].map(v => <i key={v} style={{ width: '.9375rem', height: '.625rem', borderRadius: '.1875rem', display: 'block', ...heat(v, theme) }} />)}</span>100%
    </span>
  );
}

/* ---------- line chart ---------- */
const niceTop = m => {
  const p = 10 ** Math.floor(Math.log10(m || 1));
  return [1, 1.5, 2, 3, 4, 5, 8, 10].map(x => x * p).find(x => x >= m) || m;
};
/** A smooth line that never rises above or falls below its points. */
function smooth(points) {
  const f = n => n.toFixed(1);
  const dx = points[1][0] - points[0][0];
  const slope = points.slice(1).map((p, i) => (p[1] - points[i][1]) / dx);
  const tangent = points.map((_, i) => {
    const a = slope[i - 1] ?? slope[i];
    const b = slope[i] ?? a;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return points.map(([x, y], i) => (i ? `C${f(x - (dx * 2) / 3)} ${f(points[i - 1][1] + (tangent[i - 1] * dx) / 3)} ${f(x - dx / 3)} ${f(y - (tangent[i] * dx) / 3)} ${f(x)} ${f(y)}` : `M${f(x)} ${f(y)}`)).join('');
}

/** series: [{name, color, data: [[time, value]]}]. floor is the smallest top of the scale. The table button in the corner shows the same values as text. */
export function LineChart({ title, series, format, height = 190, max, threshold, loading, floor = 0.1 }) {
  const box = useRef(null);
  const tip = useRef(null);
  const id = useId();
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  const shown = series.filter(s => s.data?.length > 1);
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;
  const n = shown.length ? Math.min(...shown.map(s => s.data.length)) : 0;
  const times = shown[0]?.data.map(d => d[0]) || [];
  const long = n && times[n - 1] - times[0] > 2 * DAY * 1000;
  const time = t => (long ? dayAndTime(t) : clock(t));
  const font = Math.max(10.5, 12 * rem);
  const H = height * rem;
  const top = max || niceTop(Math.max(floor, ...shown.flatMap(s => s.data.map(d => d[1])), threshold?.value || 0) * 1.08);
  const lead = +(top / 10 ** Math.floor(Math.log10(top) + 1e-9)).toFixed(2);
  const steps = lead === 3 || lead === 1.5 ? 3 : lead === 5 ? 5 : 4;
  const ticks = Array.from({ length: steps + 1 }, (_, i) => (i / steps) * top);
  const left = Math.max(...ticks.map(t => format(t).length)) * font * 0.6 + 10;
  const plot = { w: Math.max(1, width - left - 8), h: H - 8 - (font + 9) };
  const X = i => left + (plot.w * i) / (n - 1);
  const Y = v => 8 + plot.h - (plot.h * Math.min(v, top)) / top;
  const labels = Math.max(2, Math.min(6, Math.floor(plot.w / (long ? 110 : 90))));

  useLayoutEffect(() => {
    if (at === null || !tip.current) return;
    const w = tip.current.offsetWidth;
    tip.current.style.left = `${X(at) + w + 16 > width ? Math.max(0, X(at) - w - 12) : X(at) + 12}px`;
  });
  const point = i => setAt(Math.max(0, Math.min(n - 1, i)));
  const keys = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    point((at ?? n) + (e.key === 'ArrowLeft' ? -1 : 1));
  };
  return (
    <div className="lc">
      <div className="lg">
        {series.length > 1 && series.map(s => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}
        <button type="button" className="btn ghost ic sm" onClick={() => setTable(!table)} aria-pressed={table} title="Show as table" aria-label={`Show ${title} as table`}><Icon name="table" /></button>
      </div>
      <div
        className="chart" ref={box} style={{ minHeight: H }} tabIndex={table ? undefined : 0} role={table ? undefined : 'img'} aria-label={table ? undefined : `${title}. Use the table button for values.`}
        onPointerMove={e => !table && n > 1 && point(Math.round(((e.clientX - box.current.getBoundingClientRect().left - left) / plot.w) * (n - 1)))} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={table ? undefined : keys}
      >
        {n < 2 ? <div className="empty" style={{ height: H }}>{loading ? 'Loading' : 'No measurements for this time'}</div> : table ? (
          <div className="tw" style={{ maxHeight: H + 32, overflow: 'auto' }}>
            <table>
              <thead><tr><th><span>Time</span></th>{shown.map(s => <th className="r" key={s.name}><span>{s.name}</span></th>)}</tr></thead>
              <tbody>{Array.from({ length: 8 }, (_, i) => Math.round(((n - 1) * (7 - i)) / 7)).map(i => <tr key={i}><td className="num">{time(times[i])}</td>{shown.map(s => <td className="r" key={s.name}>{format(s.data[i][1])}</td>)}</tr>)}</tbody>
            </table>
          </div>
        ) : width > 0 && (
          <>
            <svg height={H} viewBox={`0 0 ${width} ${H}`} aria-hidden="true">
              {ticks.map((t, i) => <g key={i}><line x1={left} x2={width - 8} y1={Y(t)} y2={Y(t)} stroke={i ? 'var(--grid)' : 'var(--axis)'} strokeDasharray={i ? '4 5' : undefined} /><text x={left - 7} y={Y(t) + 4} textAnchor="end">{format(t)}</text></g>)}
              {Array.from({ length: labels }, (_, i) => Math.round(((n - 1) * i) / (labels - 1))).map((k, i) => <text key={i} x={X(k)} y={H - 4} textAnchor={i === 0 ? 'start' : i === labels - 1 ? 'end' : 'middle'}>{time(times[k])}</text>)}
              {shown.map((s, i) => {
                const line = smooth(s.data.slice(0, n).map((d, j) => [X(j), Y(d[1])]));
                return (
                  <g key={s.name}>
                    {shown.length < 3 && <><defs><linearGradient id={`${id}${i}`} x1="0" y1="0" x2="0" y2="1"><stop stopColor={s.color} stopOpacity={shown.length > 1 ? 0.13 : 0.26} /><stop offset="1" stopColor={s.color} stopOpacity="0" /></linearGradient></defs><path d={`${line}L${X(n - 1)} ${Y(0)}L${X(0)} ${Y(0)}Z`} fill={`url(#${id}${i})`} /></>}
                    <path d={line} fill="none" stroke={s.color} strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" />
                  </g>
                );
              })}
              {threshold && <><line x1={left} x2={width - 8} y1={Y(threshold.value)} y2={Y(threshold.value)} stroke="var(--ink2)" strokeWidth="1.5" strokeDasharray="6 4" /><text x={left + 4} y={Y(threshold.value) - 5} style={{ fill: 'var(--ink2)' }}>{threshold.label}</text></>}
              {at !== null && at < n && <><line x1={X(at)} x2={X(at)} y1="8" y2={8 + plot.h} stroke="var(--axis)" />{shown.map(s => <circle key={s.name} cx={X(at)} cy={Y(s.data[at][1])} r="5" fill={s.color} stroke="var(--panel)" strokeWidth="2" />)}</>}
            </svg>
            {at !== null && at < n && (
              <div className="tip" ref={tip} style={{ top: '.25rem' }}>
                <b>{time(times[at])}</b>
                {shown.toSorted((a, b) => b.data[at][1] - a.data[at][1]).map(s => <div key={s.name}><i style={{ background: s.color }} /><span>{s.name}</span><strong>{format(s.data[at][1])}</strong></div>)}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
