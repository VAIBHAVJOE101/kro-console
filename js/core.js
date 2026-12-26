/* Shared helpers: DOM, random, time, icons, YAML. No dependencies. */
const PRODUCT = 'KRO Console';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const MIN = 6e4, HR = 36e5, DAY = 864e5;
const BOOT = Date.now();

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; return h >>> 0; }
function rng(seed) { let a = hash(String(seed)); return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pick = (r, a) => a[Math.floor(r() * a.length)];
const K8SCH = 'bcdfghjklmnpqrstvwxz2456789';
const sfx = (r, n) => Array.from({ length: n }, () => pick(r, K8SCH)).join('');
const uid = r => { const h = n => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(r() * 16)]).join(''); return `${h(8)}-${h(4)}-4${h(3)}-a${h(3)}-${h(12)}`; };

function age(ts) {
  const s = Math.max(0, (Date.now() - +new Date(ts)) / 1000);
  if (s < 90) return Math.round(s) + 's'; if (s < 5400) return Math.round(s / 60) + 'm';
  if (s < 172800) return Math.round(s / 3600) + 'h'; if (s < 86400 * 400) return Math.round(s / 86400) + 'd';
  return (s / 86400 / 365).toFixed(1) + 'y';
}
const clock = (t, sec) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: sec ? '2-digit' : undefined, hour12: false });
const stamp = t => new Date(t).toLocaleDateString([], { day: '2-digit', month: 'short' }) + ' ' + clock(t, 1);
const iso = t => new Date(t).toISOString().replace(/\.\d+Z/, 'Z');
const fmtN = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'K' : Math.round(n).toLocaleString('en-US');
const plural = (n, w, ws) => `${n} ${n === 1 ? w : ws || w + 's'}`;

const ICONS = {
  side: '<rect x="2" y="2.800" width="12" height="10.400" rx="2"/><path d="M6.300 2.800v10.400"/>', dockb: '<rect x="2" y="2.800" width="12" height="10.400" rx="2"/><path d="M2 9.300h12"/>', win: '<rect x="2" y="2.800" width="12" height="10.400" rx="2"/><path d="M5 6h6v4H5z"/>', org: '<path d="M3 13.500v-11h6v11M9 6h4v7.500M1.800 13.500h12.400M5 5.300h2M5 8h2M5 10.700h2"/>', grid: '<rect x="2.500" y="2.500" width="4.500" height="4.500" rx="1"/><rect x="9" y="2.500" width="4.500" height="4.500" rx="1"/><rect x="2.500" y="9" width="4.500" height="4.500" rx="1"/><rect x="9" y="9" width="4.500" height="4.500" rx="1"/>',
  map: '<rect x="1.800" y="6" width="4" height="4" rx="1"/><rect x="10.200" y="2" width="4" height="4" rx="1"/><rect x="10.200" y="10" width="4" height="4" rx="1"/><path d="M5.800 8h2.200M10.200 4H8v8h2.200"/>', info: '<circle cx="8" cy="8" r="6"/><path d="M8 7.300v3.700M8 5v.1"/>', drop: '<path d="M8 1.800s4.300 4.600 4.300 7.900a4.300 4.300 0 0 1-8.600 0C3.700 6.400 8 1.800 8 1.800z"/>',
  moon: '<path d="M13.300 9.600A5.600 5.600 0 0 1 6.400 2.700a5.600 5.600 0 1 0 6.900 6.900z"/>', updown: '<path d="m5 6 3-3 3 3M5 10l3 3 3-3"/>', pulse: '<path d="M1.800 8.300h2.900l1.800-5 3 9.400 1.800-4.400h2.900"/>', clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.600V8l2.300 1.500"/>', wallet: '<rect x="2" y="4" width="12" height="9.300" rx="2"/><path d="M2 6.800h12M10.500 10h1.200"/>', pie: '<path d="M8 2a6 6 0 1 0 6 6H8z"/><path d="M10.500 2.400a6 6 0 0 1 3.100 3.100h-3.100z"/>',
  home: '<path d="M2.5 7 8 2.5 13.5 7v6.5h-4v-4h-3v4h-4z"/>', cluster: '<path d="M8 1.8 13.5 5v6L8 14.2 2.5 11V5z"/><path d="M8 8v6M8 8 2.7 5M8 8l5.3-3"/>',
  chart: '<path d="M2 13.5h12M4 11V8M7 11V4M10 11V6.5M13 11V3"/>', key: '<circle cx="5.2" cy="10.5" r="2.8"/><path d="m7.3 8.5 5.7-5.7M10.5 5.3l2 2"/>',
  list: '<path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01"/>', plus: '<path d="M8 3v10M3 8h10"/>', x: '<path d="m4 4 8 8M12 4l-8 8"/>',
  search: '<circle cx="7" cy="7" r="4.3"/><path d="m10.3 10.3 3.2 3.2"/>', chev: '<path d="m6 3.5 4.5 4.5L6 12.5"/>', down: '<path d="m3.5 6 4.5 4.5L12.5 6"/>', up: '<path d="M3.5 10 8 5.5l4.5 4.5"/>',
  ok: '<circle cx="8" cy="8" r="6"/><path d="m5.3 8.2 1.9 1.9 3.6-4"/>', warn: '<path d="M8 2.2 14.3 13H1.7z"/><path d="M8 6.5v3M8 11.3v.01"/>', bad: '<circle cx="8" cy="8" r="6"/><path d="M8 4.8v3.8M8 11v.01"/>',
  spin: '<path d="M8 2a6 6 0 1 0 6 6"/>', idle: '<circle cx="8" cy="8" r="5.5"/><path d="M5.5 8h5"/>', bell: '<path d="M4 7a4 4 0 0 1 8 0c0 3.5 1.5 4.5 1.5 4.5h-11S4 10.500 4 7zM6.700 13.700h2.600"/>',
  term: '<rect x="1.800" y="2.800" width="12.400" height="10.400" rx="1.500"/><path d="m4.500 6 2 2-2 2M8.500 10.200h3"/>', logs: '<path d="M3 3.500h10M3 6.500h7M3 9.500h10M3 12.500h5"/>', edit: '<path d="m3 13 .7-3L11 2.700l2.300 2.300L6 12.300z"/>',
  trash: '<path d="M2.800 4.300h10.400M6 4V2.500h4V4M4.200 4.500l.6 9h6.400l.6-9M6.700 7v4M9.300 7v4"/>', scale: '<path d="M9.500 2.500h4v4M13.200 2.800 9 7M6.500 13.500h-4v-4M2.800 13.200 7 9"/>', restart: '<path d="M13 5.500A5.600 5.600 0 1 0 13.600 9M13.500 2.500v3.300h-3.300"/>',
  dots: '<path d="M8 3.500v.01M8 8v.01M8 12.500v.01" stroke-width="2.400"/>', sun: '<circle cx="8" cy="8" r="2.800"/><path d="M8 1.500v1.300M8 13.200v1.300M1.500 8h1.300M13.200 8h1.300M3.400 3.400l.9.9M11.700 11.700l.9.9M12.600 3.400l-.9.9M4.300 11.700l-.9.9"/>',
  work: '<path d="M2.500 5.500 8 2.500l5.500 3-5.500 3zM2.500 8.200 8 11.200l5.500-3M2.500 10.800l5.500 3 5.500-3"/>', conf: '<path d="M2.500 4.500h5M11 4.500h2.500M2.500 11.500H5M8.500 11.500h5"/><circle cx="9.200" cy="4.500" r="1.700"/><circle cx="6.700" cy="11.500" r="1.700"/>', net: '<circle cx="8" cy="3.500" r="1.700"/><circle cx="3.500" cy="12.300" r="1.700"/><circle cx="12.500" cy="12.300" r="1.700"/><path d="M8 5.200V8M8 8l-3.600 2.900M8 8l3.600 2.900"/>',
  disk: '<ellipse cx="8" cy="3.900" rx="5.200" ry="2"/><path d="M2.800 4v8c0 1.100 2.300 2 5.200 2s5.200-.9 5.200-2V4M2.800 8c0 1.100 2.300 2 5.200 2s5.200-.9 5.200-2"/>', node: '<rect x="2" y="2.800" width="12" height="4.300" rx="1"/><rect x="2" y="8.900" width="12" height="4.300" rx="1"/><path d="M4.500 5v.01M4.500 11v.01"/>',
  shield: '<path d="M8 1.900 13.200 4v4c0 3-2.200 5-5.200 6.200C5 13 2.800 11 2.800 8V4z"/>', puzzle: '<path d="M6 3.500a1.500 1.500 0 0 1 3 0V5h3.500v3H11a1.500 1.500 0 0 0 0 3h1.500v2.500h-9V10H5a1.500 1.500 0 0 0 0-3H3.500V5H6z"/>',
  copy: '<rect x="5.500" y="5.500" width="8" height="8" rx="1.200"/><path d="M10.500 5.300V3.700c0-.7-.5-1.200-1.200-1.200H3.700c-.7 0-1.200.5-1.200 1.200v5.600c0 .7.5 1.200 1.200 1.200h1.600"/>', eye: '<path d="M1.500 8S4 3.500 8 3.500 14.500 8 14.500 8 12 12.500 8 12.500 1.500 8 1.500 8z"/><circle cx="8" cy="8" r="2"/>', dl: '<path d="M8 2.500v7.500M4.800 7 8 10.200 11.200 7M2.800 13.300h10.400"/>',
  user: '<circle cx="8" cy="5.300" r="2.800"/><path d="M2.800 13.700c.6-2.700 2.700-4 5.200-4s4.600 1.300 5.200 4"/>', out: '<path d="M6.500 2.800h-3.700v10.400h3.700M6 8h7.500M10.700 5.200 13.500 8l-2.800 2.800"/>', menu: '<path d="M2.500 4.500h11M2.500 8h11M2.500 11.500h11"/>', pause: '<path d="M5.500 3.500v9M10.500 3.500v9"/>', play: '<path d="m5 3 7.500 5L5 13z"/>', table: '<path d="M2.500 3h11v10h-11zM2.500 6.300h11M2.500 9.700h11M6.500 3v10"/>', max: '<path d="M3 3h10v10H3z"/>', link: '<path d="M6.500 9.500 13 3M9 3h4v4M12 9.500V13H3V4h3.500"/>', check: '<path d="m3 8.500 3.200 3.200L13 5"/>', forward: '<path d="M2 5.500h11M10.300 2.800 13 5.500 10.300 8.200M14 10.500H3M5.700 7.800 3 10.500l2.700 2.700"/>'
};
const I = n => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true">${ICONS[n] || ''}</svg>`;
const LOGO = '<svg viewBox="0 0 34 34" fill="none" aria-hidden="true"><rect width="34" height="34" rx="11" fill="#4f5bf5"/><path d="M12 9.500v15M12.600 17l9.200-7.500M16 14.600l6.400 9.900" stroke="#fff" stroke-width="3.200" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const st = (tone, label) => `<span class="st ${tone}">${I({ ok: 'ok', warn: 'warn', bad: 'bad', info: 'spin', idle: 'idle' }[tone])}${esc(label)}</span>`;
const pill = (t, l) => `<span class="pill ${t}">${esc(l)}</span>`;

/* ---------- YAML (the subset Kubernetes manifests use) ---------- */
const KEYRE = /^("[^"]*"|'[^']*'|[^\s"'#\-\[\]{},][^#]*?|-[^\s#][^#]*?):(?:\s+(.*))?$/;
function yScalar(v) {
  if (v === null || v === undefined) return 'null'; if (typeof v !== 'string') return String(v);
  if (v === '' || /^[\s\-?:,\[\]{}#&*!|>'"%@`]/.test(v) && !/^-[^\s-]/.test(v) || /\s$|: |:$| #/.test(v) || /^(true|false|null|yes|no|on|off|y|n|~)$/i.test(v) || (v.trim() !== '' && !isNaN(v)) || /^\d{4}-\d\d-\d\dT/.test(v)) return JSON.stringify(v);
  return v;
}
function toYaml(o, ind = 0) {
  const p = ' '.repeat(ind); let s = '';
  if (Array.isArray(o)) {
    for (const v of o) s += v && typeof v === 'object' && Object.keys(v).length ? p + '- ' + toYaml(v, ind + 2).slice(ind + 2) : p + '- ' + (v && typeof v === 'object' ? (Array.isArray(v) ? '[]' : '{}') : yScalar(v)) + '\n';
    return s;
  }
  for (const [k0, v] of Object.entries(o)) {
    if (v === undefined) continue; const k = yScalar(k0);
    if (v && typeof v === 'object') s += Object.keys(v).length ? p + k + ':\n' + toYaml(v, Array.isArray(v) ? ind : ind + 2) : p + k + ': ' + (Array.isArray(v) ? '[]' : '{}') + '\n';
    else if (typeof v === 'string' && v.includes('\n')) s += p + k + (v.endsWith('\n') ? ': |\n' : ': |-\n') + v.replace(/\n$/, '').split('\n').map(l => l ? p + '  ' + l : '').join('\n') + '\n';
    else s += p + k + ': ' + yScalar(v) + '\n';
  }
  return s;
}
function fromYaml(src) {
  const L = src.replace(/\r/g, '').split('\n').map((raw, i) => ({ raw, n: i + 1 })); let p = 0;
  const fail = (m, l) => { const e = new Error(m); e.line = l ? l.n : L.length; throw e; };
  const skip = () => { while (p < L.length && /^\s*(#.*)?$|^---\s*$/.test(L[p].raw)) p++; return p < L.length; };
  const ind = l => { if (/^ *\t/.test(l.raw)) fail('Tabs are not allowed for indentation', l); return l.raw.match(/^ */)[0].length; };
  const dash = l => /^ *-(\s|$)/.test(l.raw);
  const scalar = (t, l) => {
    t = t.trim();
    if (t[0] === '"') { const m = t.match(/^"(?:[^"\\]|\\.)*"/); if (!m) fail('Unterminated double quote', l); try { return JSON.parse(m[0]); } catch { fail('Invalid escape in string', l); } }
    if (t[0] === "'") { const m = t.match(/^'((?:[^']|'')*)'/); if (!m) fail('Unterminated single quote', l); return m[1].replace(/''/g, "'"); }
    t = t.replace(/\s+#.*$/, '');
    if (t[0] === '[' || t[0] === '{') {
      const end = t[0] === '[' ? ']' : '}'; if (!t.endsWith(end)) fail(`Expected "${end}"`, l);
      const parts = t.slice(1, -1).split(',').map(x => x.trim()).filter(Boolean);
      if (end === ']') return parts.map(x => scalar(x, l));
      return Object.fromEntries(parts.map(x => { const i = x.indexOf(':'); if (i < 0) fail('Expected "key: value"', l); return [x.slice(0, i).trim().replace(/^["']|["']$/g, ''), scalar(x.slice(i + 1), l)]; }));
    }
    if (/^(null|~|)$/i.test(t)) return null; if (/^true$/i.test(t)) return true; if (/^false$/i.test(t)) return false;
    if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return Number(t); return t;
  };
  const block = min => { if (!skip()) return null; const i = ind(L[p]); if (i < min) return null; return dash(L[p]) ? seq(i) : map(i); };
  const literal = (min, keep) => { const out = []; let b = -1; while (p < L.length) { const r = L[p].raw; if (r.trim() === '') { out.push(''); p++; continue; } const i = r.match(/^ */)[0].length; if (b < 0) { if (i <= min) break; b = i; } if (i < b) break; out.push(r.slice(b)); p++; } while (out.length && out[out.length - 1] === '') out.pop(); return out.join('\n') + (keep ? '\n' : ''); };
  function seq(i) {
    const a = [];
    while (skip() && ind(L[p]) === i && dash(L[p])) {
      const l = L[p], rest = l.raw.slice(i + 1), t = rest.trimStart();
      if (!t || t[0] === '#') { p++; a.push(block(i + 1)); }
      else if (KEYRE.test(t.trimEnd())) { const ni = l.raw.length - t.length; L[p] = { raw: ' '.repeat(ni) + t, n: l.n }; a.push(map(ni)); }
      else { p++; a.push(scalar(t, l)); }
    }
    if (p < L.length && skip() && ind(L[p]) > i) fail('Unexpected indentation', L[p]);
    return a;
  }
  function map(i) {
    const o = {};
    while (skip() && ind(L[p]) === i && !dash(L[p])) {
      const l = L[p], m = l.raw.trim().match(KEYRE); if (!m) fail('Expected "key: value"', l);
      const k = m[1].replace(/^(["'])(.*)\1$/, '$2'); let v = (m[2] || '').trim(); if (v[0] === '#') v = ''; p++;
      if (Object.prototype.hasOwnProperty.call(o, k)) fail(`Duplicate key "${k}"`, l);
      let val;
      if (/^[|>][-+]?$/.test(v)) val = literal(i, !v.includes('-'));
      else if (v === '') { if (skip() && (ind(L[p]) > i || (ind(L[p]) === i && dash(L[p])))) val = block(i); else val = null; }
      else val = scalar(v, l);
      Object.defineProperty(o, k, { value: val, enumerable: true, writable: true, configurable: true });
    }
    if (p < L.length && skip() && ind(L[p]) > i) fail('Unexpected indentation', L[p]);
    return o;
  }
  const r = block(0); if (skip()) fail('Unexpected content', L[p]); return r;
}
function hlYaml(src) {
  return src.split('\n').map(l => {
    if (/^\s*#/.test(l)) return `<span class="y-c">${esc(l)}</span>`;
    const m = l.match(/^(\s*(?:- )*)([^\s"'#][^:#]*?|"[^"]*")(:)(\s.*|)$/);
    const val = v => { const t = v.trim(); if (!t) return esc(v); return `<span class="${/^(-?[\d.]+|true|false|null|\{\}|\[\])$/.test(t) ? 'y-n' : 'y-s'}">${esc(v)}</span>`; };
    if (m) return esc(m[1]) + `<span class="y-k">${esc(m[2])}</span>:` + val(m[4]);
    const d = l.match(/^(\s*- )(.*)$/); return d ? esc(d[1]) + val(d[2]) : `<span class="y-s">${esc(l)}</span>`;
  }).join('\n');
}
function diffLines(a, b) {
  a = a.replace(/\n$/, '').split('\n'); b = b.replace(/\n$/, '').split('\n'); const n = a.length, m = b.length;
  const T = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i][j] = a[i] === b[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n || j < m) if (i < n && j < m && a[i] === b[j]) { out.push([' ', a[i]]); i++; j++; } else if (i < n && (j >= m || T[i + 1][j] >= T[i][j + 1])) out.push(['-', a[i++]]); else out.push(['+', b[j++]]);
  return out;
}
function diffHtml(a, b, ctx = 3) {
  const d = diffLines(a, b), show = new Set(); d.forEach((x, i) => { if (x[0] !== ' ') for (let k = i - ctx; k <= i + ctx; k++) show.add(k); });
  if (!show.size) return '<div class="diff"><div class="g">No changes</div></div>';
  let s = '', gap = false;
  d.forEach((x, i) => { if (!show.has(i)) { if (!gap) s += '<div class="g">⋯</div>'; gap = true; return; } gap = false; s += `<div class="${x[0] === '+' ? 'a' : x[0] === '-' ? 'd' : ''}">${x[0]} ${esc(x[1])}</div>`; });
  return `<div class="diff" tabindex="0" aria-label="Changes">${s}</div>`;
}
function download(name, text, type = 'text/plain') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
