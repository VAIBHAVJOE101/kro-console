/* Reusable interface pieces: charts, overlays, toasts, buttons. */
const U = { range: HR, open: {}, ex: {}, mon: { env: 'prod', off: new Set() }, aud: { q: '', who: '', c: '', cls: '', res: '', range: DAY, n: 60 }, acc: { scope: {}, role: 'operator', chk: { who: 'mei', verb: 'delete', c: 'aks-retail-prod-cin', ns: 'checkout', kind: 'Pod', name: '' } }, wiz: null, api: { q: '', src: '' } };

/* ---------- toasts ---------- */
function toast(tone, msg, audited) {
  const d = document.createElement('div'); d.className = 'toast ' + tone; d.setAttribute('role', tone === 'bad' ? 'alert' : 'status');
  d.innerHTML = I(tone === 'bad' ? 'bad' : 'ok') + `<div>${esc(msg)}${audited ? '<small>Recorded in the audit log</small>' : ''}</div>`;
  const box = $('#toasts'); box.append(d); while (box.children.length > 2) box.firstChild.remove(); setTimeout(() => d.remove(), tone === 'bad' ? 7000 : 4200);
}

/* ---------- buttons that know about permissions ---------- */
const data = o => Object.entries(o || {}).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
/** ok=false renders a disabled-looking button that still explains itself on click. */
const btn = (act, label, o = {}) => `<button type="button" class="btn ${o.cls || ''}" data-act="${act}"${data(o.d)}${o.ok === false ? ` aria-disabled="true" title="${esc(o.why || 'You do not have permission for this')}"` : o.title ? ` title="${esc(o.title)}"` : ''}${o.aria ? ` aria-label="${esc(o.aria)}"` : ''}>${o.i ? I(o.i) : ''}${esc(label)}</button>`;
const seg = (act, val, opts, label) => `<div class="seg" role="group" aria-label="${esc(label)}">${opts.map(([v, l]) => `<button type="button" data-act="${act}" data-v="${esc(v)}" class="${String(v) === String(val) ? 'on' : ''}" aria-pressed="${String(v) === String(val)}">${esc(l)}</button>`).join('')}</div>`;
const sel = (id, val, opts, label, extra = '') => `<select class="in" id="${id}" data-ch="${id}" aria-label="${esc(label)}" ${extra}>${opts.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(val) ? ' selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`;
const searchBox = (id, val, ph) => `<span class="search">${I('search')}<input class="in" id="${id}" data-in="${id}" value="${esc(val)}" placeholder="${esc(ph)}" aria-label="${esc(ph)}" autocomplete="off" spellcheck="false"></span>`;
const CARD_ICONS = { Availability: 'pulse', 'Pod map': 'grid', 'Requests today': 'net', 'Workload health': 'work', 'Memory by namespace': 'disk', 'Pod status': 'pie', 'Requests by cluster': 'net', 'Activity this week': 'clock', 'Roles in use': 'shield', 'Error rate in production': 'pulse', 'Needs attention': 'bell', Clusters: 'cluster', 'Pods by cluster': 'pie', 'Spend against budget': 'wallet', 'Recent changes': 'clock', 'CPU and memory': 'chart', 'Error rate': 'pulse', Capacity: 'pie', Workloads: 'work', 'Nodes by CPU': 'node', 'Latest events': 'list', Connection: 'link', 'Your access here': 'key', 'p95 latency': 'clock', 'CPU used': 'chart', 'Memory used': 'disk', 'Requests per second': 'net', 'Network out': 'out', 'CPU by cluster, last 24 hours': 'table', 'Namespaces using the most memory': 'disk', People: 'user', Grants: 'key', 'Ask a question': 'search', 'Grants considered': 'list', Sessions: 'clock', Inherited: 'down', 'Granted further down': 'work', GitHub: 'link', 'Azure DevOps': 'link', 'Email and password': 'key' };
const card = (title, sub, body, right = '', cls = '') => `<section class="card ${cls}"><div class="ch">${CARD_ICONS[title] ? I(CARD_ICONS[title]) : ''}<h2>${title}</h2>${sub ? `<span class="sub">${sub}</span>` : ''}<span class="sp"></span>${right}</div><div class="cb">${body}</div></section>`;
/** Tinted icon tile. c is one of ind, grn, amb, red, vio, sky, pnk, gry. */
const tile = (i, c = 'ind', cls = '') => `<span class="tile c-${c} ${cls}" aria-hidden="true">${I(i)}</span>`;
const kpi = (l, v, d = '', i = 'chart', c = 'ind', viz = '') => `<div class="kpi c-${c}"><div class="kt">${tile(i, c)}<div><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d}</div></div></div>${viz ? `<div class="kz">${viz}</div>` : ''}</div>`;
/** Small filled trend line that stretches to its box. */
let areaN = 0;
const area = (f, color = 'var(--s1)', range = HR) => { const d = series(f, range, 32).map(x => x[1]), mx = Math.max(...d), mn = Math.min(...d) * .94, id = 'ar' + ++areaN, p = d.map((v, i) => (i ? 'L' : 'M') + (i * 200 / 31).toFixed(1) + ' ' + (33 - 28 * (v - mn) / (mx - mn || 1)).toFixed(1)).join(''); return `<svg class="area" viewBox="0 0 200 36" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".24"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><path d="${p}L200 36L0 36Z" fill="url(#${id})"/><path d="${p}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`; };
/** One stacked bar. parts: [value, color, name] */
const stack = parts => { const l = parts.filter(p => p[0]); return `<div class="sevbar" role="img" aria-label="${l.map(p => p[0] + ' ' + p[2]).join(', ')}">${l.map(p => `<i style="flex:${p[0]};background:${p[1]}" title="${p[0]} ${p[2]}"></i>`).join('')}</div>`; };
const TONE = { ok: 'var(--ok)', warn: 'var(--warn)', bad: 'var(--bad)', idle: 'var(--idle)', info: 'var(--s1)' };
const toneOf = v => v >= 90 ? 'var(--bad)' : v >= 75 ? 'var(--warn)' : 'var(--s1)';
/** Progress ring with the value inside. */
const ring = (v, label, c) => `<div class="ring" role="img" aria-label="${label}: ${Math.round(v)} percent"><svg viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="25" fill="none" stroke="var(--zone2)" stroke-width="6"/><circle cx="30" cy="30" r="25" fill="none" stroke="${c || toneOf(v)}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${(Math.min(100, v) * 1.5708).toFixed(1)} 200" transform="rotate(-90 30 30)"/></svg><b class="num">${Math.round(v)}<small>%</small></b><span>${label}</span></div>`;
/** Column bars. vals: [label, value, tooltip]; the last one is highlighted. */
const colbars = (vals, label) => { const mx = Math.max(...vals.map(x => x[1])) || 1; return `<div class="cols" role="img" aria-label="${esc(label)}">${vals.map((x, i) => `<div title="${esc(x[2])}"><i class="${i === vals.length - 1 ? 'hi' : ''}" style="height:${Math.max(3, x[1] / mx * 100)}%"></i></div>`).join('')}</div><div class="row nw dim3 colx"><span>${vals[0][0]}</span><span class="sp"></span><span>${vals[Math.floor(vals.length / 2)][0]}</span><span class="sp"></span><span>${vals.at(-1)[0]}</span></div>`; };
/** Horizontal bars. rows: [label html, sub, value text, percent, color] */
const hbars = rows => `<div class="hbars">${rows.map(([l, s, v, p, c]) => `<div><div class="row nw"><span class="trunc">${l}${s ? ` <span class="dim3">${s}</span>` : ''}</span><span class="sp"></span><b class="num nowrap">${v}</b></div><i><b style="width:${Math.max(1.5, Math.min(100, p))}%;background:${c || 'var(--s1)'}"></b></i></div>`).join('')}</div>`;
/** Value with a thin bar under it, for table cells. */
const use = (t, p, title) => `<div class="use" title="${esc(title)}"><span class="num">${esc(t)}</span><i><b style="width:${Math.max(2, Math.min(100, p))}%;background:${toneOf(p)}"></b></i></div>`;
const pips = (a, b) => `<div class="pips">${b <= 8 ? Array.from({ length: b }, (_, i) => `<i class="${i < a ? 'on' : a ? 'mid' : 'off'}"></i>`).join('') : `<i class="bar"><b style="width:${a / b * 100}%"></b></i>`}<span class="num">${a}/${b}</span></div>`;
/** Table that never scrolls sideways. cols: {h, w (px at 100%), r, p: 2 hides on narrow, 3 hides sooner, c}. rows: [cells, attrs] */
const tbl = (cols, rows) => { const k = x => `${x.r ? 'r ' : ''}${x.c || ''}${x.p ? ' p' + x.p : ''}`; return `<div class="tw"><table class="tf"><thead><tr>${cols.map(x => `<th class="${k(x)}"${x.w ? ` style="width:${x.w / 16}rem"` : ''}>${x.raw || `<span>${x.h || ''}</span>`}</th>`).join('')}</tr></thead><tbody>${rows.map(([c, a]) => `<tr ${a || ''}>${c.map((v, i) => `<td class="${k(cols[i])}">${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; };
const arc = (cx, cy, r, a, b) => { const p = t => (cx + r * Math.sin(t)).toFixed(2) + ' ' + (cy - r * Math.cos(t)).toFixed(2); return `M${p(a)}A${r} ${r} 0 ${b - a > Math.PI ? 1 : 0} 1 ${p(b)}`; };
/** parts: [label, value, color] */
function donut(parts, label) {
  const T = parts.reduce((a, p) => a + p[1], 0) || 1, gap = parts.length > 1 ? .06 : 0; let a = 0;
  const seg = parts.map(([, v, c]) => { const b = a + v / T * Math.PI * 2, d = arc(88, 88, 76, a + gap / 2, Math.max(a + gap / 2 + .015, Math.min(b - gap / 2, a + Math.PI * 1.9999))); a = b; return `<path d="${d}" fill="none" stroke="${c}" stroke-width="15"/>`; }).join('');
  return `<div class="don"><svg viewBox="0 0 176 176" aria-hidden="true">${seg}</svg><div><span>${label}</span><b class="num">${T.toLocaleString('en-US')}</b></div></div><div class="leg">${parts.map(([l, v, c]) => `<div><i style="background:${c}"></i><span class="trunc sp">${esc(l)}</span><span class="dim3 num">${v}</span><b>${Math.round(v / T * 100)}%</b></div>`).join('')}</div>`;
}
/** Half-circle of ticks, filled up to v percent. */
function gauge(v, label) {
  const n = 36, c = v >= 90 ? 'var(--bad)' : v >= 75 ? 'var(--warn)' : 'var(--s1)';
  return `<div class="gau" role="img" aria-label="${label}: ${Math.round(v)} percent"><svg viewBox="0 0 220 122" aria-hidden="true">${Array.from({ length: n }, (_, i) => { const t = Math.PI * i / (n - 1), x = Math.cos(t), y = Math.sin(t); return `<path d="M${(110 - 82 * x).toFixed(1)} ${(114 - 82 * y).toFixed(1)}L${(110 - 104 * x).toFixed(1)} ${(114 - 104 * y).toFixed(1)}" stroke="${(i + .5) / n * 100 <= v ? c : 'var(--zone2)'}" stroke-width="5" stroke-linecap="round"/>`; }).join('')}</svg><div><b class="num">${Math.round(v)}%</b><span>${label}</span></div></div>`;
}
const meter = v => `<span class="meter" style="--m:${v >= 90 ? 'var(--bad)' : v >= 75 ? 'var(--warn)' : 'var(--s1)'}"><i><b style="width:${Math.min(100, v)}%"></b></i><span>${Math.round(v)}%</span></span>`;
const TAB_ICONS = { metrics: 'chart', alerts: 'bell', usage: 'table', grants: 'key', roles: 'shield', people: 'user', check: 'check', signin: 'out', overview: 'home', pods: 'work', yaml: 'edit', events: 'list', activity: 'clock' };
const tabbar = (act, cur, tabs) => `<div class="tabbar" role="tablist">${tabs.map(([v, l]) => `<button type="button" role="tab" aria-selected="${v === cur}" class="${v === cur ? 'on' : ''}" data-act="${act}" data-v="${v}">${act === 'd-tab' ? '' : I(TAB_ICONS[v])}<span>${l}</span></button>`).join('')}</div>`;
const empty = (t, d, b = '') => `<div class="empty"><b>${esc(t)}</b>${esc(d)}${b ? '<br>' + b : ''}</div>`;
const avatar = u => `<span class="avatar c-${['ind', 'pnk', 'sky', 'amb', 'vio', 'grn', 'red'][Math.max(0, USERS.indexOf(u)) % 7]}" aria-hidden="true">${esc(u.bot ? 'CI' : u.name.split(' ').map(x => x[0]).join('').slice(0, 2))}</span>`;

/* ---------- charts ---------- */
const CH = {}, CHT = new Set();
/** o: {title, series:[{n,c,f}], fmt, h, area, thr:{v,l}, range, max, stack:[...]} f is a function of time */
function chart(key, o) { CH[key] = o; const many = o.series.length > 1; return `${many ? `<div class="lg">${o.series.map(s => `<span><i style="background:${s.c}"></i>${esc(s.n)}</span>`).join('')}</div>` : ''}<div class="chart" data-chart="${key}" tabindex="0" role="img" aria-label="${esc(o.title)}. Use the table button for values." style="min-height:${(o.h || 190) / 16}rem"></div>`; }
const tblBtn = key => `<button type="button" class="btn ghost ic sm" data-act="chart-table" data-key="${key}" aria-pressed="${CHT.has(key)}" title="Show as table" aria-label="Show as table">${I('table')}</button>`;
const nice = m => { const p = 10 ** Math.floor(Math.log10(m || 1)); return [1, 1.5, 2, 3, 4, 5, 8, 10].map(x => x * p).find(x => x >= m) || m; };
function drawChart(el) {
  const o = CH[el.dataset.chart]; if (!o) return; const W = el.clientWidth, rs = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16, fs = Math.max(10.5, 12 * rs), H = (o.h || 190) * rs; if (!W) return; const range = o.range || U.range, N = Math.max(24, Math.min(90, Math.round(W / 9)));
  const D = o.series.map(s => series(s.f, range, N)), tl = t => range > 2 * DAY ? new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric' }) : clock(t);
  if (CHT.has(el.dataset.chart)) { const idx = Array.from({ length: 8 }, (_, i) => Math.round((N - 1) * i / 7)).reverse(); el.innerHTML = `<div class="tw" style="max-height:${H + 32}px;overflow:auto"><table><thead><tr><th><span>Time</span></th>${o.series.map(s => `<th class="r"><span>${esc(s.n)}</span></th>`).join('')}</tr></thead><tbody>${idx.map(i => `<tr><td class="num">${tl(D[0][i][0])}</td>${D.map(d => `<td class="r">${o.fmt(d[i][1])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; return; }
  const top = o.max || nice(Math.max(...D.flat().map(x => x[1]), o.thr?.v || 0) * 1.08), lead = +(top / 10 ** Math.floor(Math.log10(top) + 1e-9)).toFixed(2), div = lead === 3 || lead === 1.5 ? 3 : lead === 5 ? 5 : 4, ticks = Array.from({ length: div + 1 }, (_, i) => i / div * top), ml = Math.max(...ticks.map(t => o.fmt(t).length)) * fs * .6 + 10, mr = 8, mt = 8, mb = fs + 9, w = W - ml - mr, h = H - mt - mb;
  const X = i => ml + w * i / (N - 1), Y = v => mt + h - h * Math.min(v, top) / top, nt = Math.max(2, Math.min(6, Math.floor(w / 90)));
  let s = ticks.map((t, i) => `<line x1="${ml}" x2="${W - mr}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--${i ? 'grid' : 'axis'})"${i ? ' stroke-dasharray="4 5"' : ''}/><text x="${ml - 7}" y="${Y(t) + 4}" text-anchor="end">${esc(o.fmt(t))}</text>`).join('');
  for (let i = 0; i < nt; i++) { const k = Math.round((N - 1) * i / (nt - 1)); s += `<text x="${X(k)}" y="${H - 4}" text-anchor="${i === 0 ? 'start' : i === nt - 1 ? 'end' : 'middle'}">${tl(D[0][k][0])}</text>`; }
  D.forEach((d, i) => { const pt = d.map((x, j) => [X(j), Y(x[1])]), f = n => n.toFixed(1), dx = pt[1][0] - pt[0][0], sl = pt.slice(1).map((q, j) => (q[1] - pt[j][1]) / dx), tg = pt.map((_, j) => { const a = sl[j - 1] ?? sl[j], b = sl[j] ?? a; return a * b <= 0 ? 0 : 2 * a * b / (a + b); }), p = pt.map(([x, y], j) => j ? `C${f(x - dx * 2 / 3)} ${f(pt[j - 1][1] + tg[j - 1] * dx / 3)} ${f(x - dx / 3)} ${f(y - tg[j] * dx / 3)} ${f(x)} ${f(y)}` : `M${f(x)} ${f(y)}`).join(''); if (D.length < 3) s += `<defs><linearGradient id="g-${el.dataset.chart}-${i}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${o.series[i].c}" stop-opacity="${D.length > 1 ? .13 : .26}"/><stop offset="1" stop-color="${o.series[i].c}" stop-opacity="0"/></linearGradient></defs><path d="${p}L${X(N - 1)} ${Y(0)}L${X(0)} ${Y(0)}Z" fill="url(#g-${el.dataset.chart}-${i})"/>`; s += `<path d="${p}" fill="none" stroke="${o.series[i].c}" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/>`; });
  if (o.thr) s += `<line x1="${ml}" x2="${W - mr}" y1="${Y(o.thr.v)}" y2="${Y(o.thr.v)}" stroke="var(--ink2)" stroke-width="1.5" stroke-dasharray="6 4"/><text x="${ml + 4}" y="${Y(o.thr.v) - 5}" style="fill:var(--ink2)">${esc(o.thr.l)}</text>`;
  el.innerHTML = `<svg height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${s}<g class="hov"></g></svg><div class="tip" hidden></div>`;
  const hov = $('.hov', el), tip = $('.tip', el);
  const show = i => { i = Math.max(0, Math.min(N - 1, i)); el._i = i; hov.innerHTML = `<line x1="${X(i)}" x2="${X(i)}" y1="${mt}" y2="${mt + h}" stroke="var(--axis)"/>` + D.map((d, j) => `<circle cx="${X(i)}" cy="${Y(d[i][1])}" r="5" fill="${o.series[j].c}" stroke="var(--panel)" stroke-width="2"/>`).join('');
    tip.innerHTML = `<b>${tl(D[0][i][0])}</b>` + D.map((d, j) => [d[i][1], j]).sort((a, b) => b[0] - a[0]).map(([v, j]) => `<div><i style="background:${o.series[j].c}"></i><span>${esc(o.series[j].n)}</span><strong>${o.fmt(v)}</strong></div>`).join(''); tip.hidden = false; const tw = tip.offsetWidth, x = X(i); tip.style.left = (x + tw + 16 > W ? Math.max(0, x - tw - 12) : x + 12) + 'px'; tip.style.top = '0.25rem'; };
  const hide = () => { hov.innerHTML = ''; tip.hidden = true; el._i = null; };
  el.onpointermove = e => { const b = el.getBoundingClientRect(); show(Math.round((e.clientX - b.left - ml) / w * (N - 1))); }; el.onpointerleave = hide; el.onblur = hide;
  el.onkeydown = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); show((el._i ?? N - 1) + (e.key === 'ArrowLeft' ? -1 : 1)); } };
}
const ro = new ResizeObserver(es => es.forEach(e => { if (e.target._w !== e.target.clientWidth) { e.target._w = e.target.clientWidth; drawChart(e.target); } }));
function mountCharts(root) { $$('[data-chart]', root).forEach(el => { ro.observe(el); el._w = el.clientWidth; drawChart(el); }); }
const spark = (f, range = HR, color = 'var(--s1)') => { const d = series(f, range, 28).map(x => x[1]), mx = Math.max(...d) || 1, mn = Math.min(...d) * .9; return `<svg width="60" height="24" viewBox="0 0 96 24" preserveAspectRatio="none" aria-hidden="true" style="display:block"><path d="${d.map((v, i) => (i ? 'L' : 'M') + (i * 96 / 27).toFixed(1) + ' ' + (22 - 20 * (v - mn) / (mx - mn || 1)).toFixed(1)).join('')}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`; };
const RAMP = ['#e6e8ff', '#cbd0ff', '#a9b1fe', '#838dfa', '#5663f0', '#434dd0', '#2e359c'];
const heat = v => { const i = Math.max(0, Math.min(6, Math.floor(v / 100 * 7))), dark = document.documentElement.dataset.theme === 'dark'; const k = dark ? 6 - i : i; return `background:${RAMP[k]};color:${k > 3 ? '#fff' : '#0b1220'}`; };
const heatKey = '<span class="row nw dim3" style="font-size:max(10.5px,0.75rem);gap:0.3125rem">0%<span class="row nw" style="gap:1px">' + [5, 20, 35, 50, 65, 80, 95].map(v => `<i data-heat="${v}" style="width:0.9375rem;height:0.625rem;border-radius:0.1875rem;display:block"></i>`).join('') + '</span>100%</span>';
const clColor = id => { const i = CLUSTERS.findIndex(c => c.id === id); return i < 8 ? `var(--s${i + 1})` : 'var(--idle)'; };

/* ---------- modal, menu ---------- */
let modalBack = null;
function modal(html, o = {}) {
  $('#toasts').innerHTML = '';
  if (!$('#overlay').firstChild) modalBack = document.activeElement;
  $('#overlay').innerHTML = `<div class="scrim" data-scrim><div class="modal ${o.cls || ''}" role="dialog" aria-modal="true" aria-label="${esc(o.label || 'Dialog')}">${html}</div></div>`;
  const f = $('[autofocus],.in,.mf .btn', $('#overlay')); if (f) f.focus();
}
const closeModal = () => { $('#overlay').innerHTML = ''; if (modalBack?.isConnected) modalBack.focus(); modalBack = null; U.modal = null; };
/** Confirm with optional typed name. Calls yes() on accept. */
function confirmBox({ title, body, cta, danger, type, yes }) {
  U.modal = { yes, type }; modal(`<div class="mh"><h2>${esc(title)}</h2></div><div class="mb"><div class="stack">${body}</div>${type ? `<label class="f" style="margin:1rem 0 0">Type <span class="mono">${esc(type)}</span> to confirm<input class="in mono" id="cf-type" data-in="cf-type" autocomplete="off" spellcheck="false" autofocus></label>` : ''}</div><div class="mf">${btn('modal-close', 'Cancel')}<button type="button" class="btn ${danger ? 'badfill' : 'pri'}" data-act="modal-yes" id="cf-yes"${type ? ' disabled' : ' autofocus'}>${esc(cta)}</button></div>`, { label: title });
}
let menuBack = null;
/** items: [icon,label,fn,{off,why,danger,small}] | '-' | string heading */
function menu(anchor, items) {
  closeMenu(); menuBack = anchor; const m = document.createElement('div'); m.className = 'menu'; m.id = 'menu'; m.setAttribute('role', 'menu');
  m.innerHTML = items.map((x, i) => x === '-' ? '<hr>' : typeof x === 'string' ? `<div class="mt">${esc(x)}</div>` : `<button type="button" role="menuitem" data-mi="${i}" class="${x[3]?.danger ? 'danger' : ''}"${x[3]?.off ? ` aria-disabled="true" title="${esc(x[3].why || 'You do not have permission for this')}"` : ''}>${x[0] ? I(x[0]) : ''}<span>${esc(x[1])}${x[3]?.small ? `<small>${esc(x[3].small)}</small>` : ''}</span></button>`).join('');
  document.body.append(m); const b = anchor.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight; const side = anchor.closest('.rail'); m.style.left = side ? b.right + 10 + 'px' : Math.max(8, Math.min(innerWidth - w - 8, b.right - w < 8 ? b.left : b.right - w)) + 'px'; m.style.top = side ? Math.max(8, Math.min(b.top, innerHeight - h - 8)) + 'px' : (b.bottom + h + 8 > innerHeight ? Math.max(8, b.top - h - 4) : b.bottom + 4) + 'px';
  m.onclick = e => { const t = e.target.closest('[data-mi]'); if (!t) return; const it = items[t.dataset.mi]; if (it[3]?.off) { toast('bad', it[3].why || 'You do not have permission for this'); return; } closeMenu(); it[2](); };
  m.onkeydown = e => { const l = $$('button', m), i = l.indexOf(document.activeElement); if (e.key === 'ArrowDown') { e.preventDefault(); l[(i + 1) % l.length].focus(); } if (e.key === 'ArrowUp') { e.preventDefault(); l[(i - 1 + l.length) % l.length].focus(); } };
  $('button', m)?.focus();
}
function closeMenu(refocus) { const m = $('#menu'); if (m) { m.remove(); if (refocus && menuBack?.isConnected) menuBack.focus(); } }
