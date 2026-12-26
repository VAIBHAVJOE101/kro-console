export const HOUR = 3600;
export const DAY = 86400;

export function age(time) {
  const s = Math.max(0, (Date.now() - new Date(time)) / 1000);
  if (s < 90) return `${Math.round(s)}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  if (s < 172800) return `${Math.round(s / 3600)}h`;
  if (s < DAY * 400) return `${Math.round(s / DAY)}d`;
  return `${(s / DAY / 365).toFixed(1)}y`;
}

export const clock = (t, seconds) =>
  new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined, hour12: false });
export const stamp = t => `${new Date(t).toLocaleDateString([], { day: '2-digit', month: 'short' })} ${clock(t, true)}`;
export const dayAndTime = t => `${new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric' })} ${clock(t)}`;

export const count = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}K` : Math.round(n).toLocaleString('en-US'));
export const plural = (n, word, words = `${word}s`) => `${n} ${n === 1 ? word : words}`;
let currency = 'USD';
/** The currency of prices and budgets, from the session. It is only a unit here: the backend converts amounts. */
export const setCurrency = code => { currency = code || 'USD'; };
const amount = (n, digits, code = currency) => {
  try {
    return new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  } catch {
    return `${n.toFixed(digits)} ${code}`;
  }
};
export const money = n => amount(Math.round(n) || 0, 0);
/** Whole amounts from ten up, cents below, so that something small does not read as free. */
export const cost = n => (Math.abs(n) >= 10 || Math.abs(n) < 0.005 ? money(n) : amount(n, 2));
export const symbol = (code = currency) => { try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find(p => p.type === 'currency').value; } catch { return code; } };
export const mebibytes = m => (m >= 1024 ? `${(m / 1024).toFixed(1)} GiB` : `${Math.round(m)} MiB`);

/** "HorizontalPodAutoscaler" becomes "Horizontal Pod Autoscaler". */
export const words = kind => kind.replace(/([a-z])([A-Z])/g, '$1 $2');
export const plurals = kind => {
  const w = words(kind);
  return /(ss|x|ch)$/.test(w) ? `${w}es` : /s$/.test(w) ? w : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`;
};

export const ENVIRONMENTS = { prod: 'Production', staging: 'Staging', dev: 'Development' };

const percent = v => `${Math.round(v)}%`;
export const METRICS = {
  err: { title: 'Error rate', format: v => `${v < 10 ? v.toFixed(1) : Math.round(v)}%`, threshold: { value: 2, label: 'Alert at 2%' } },
  p95: { title: 'p95 latency', format: v => `${Math.round(v)} ms` },
  cpu: { title: 'CPU used', format: percent, max: 100, threshold: { value: 85, label: 'Alert at 85%' } },
  mem: { title: 'Memory used', format: percent, max: 100, threshold: { value: 90, label: 'Alert at 90%' } },
  rps: { title: 'Requests per second', format: count },
  net: { title: 'Network out', format: v => `${Math.round(v)} MB/s` },
};

/** Adds up or averages several series point by point. They share the same time steps. */
export function combine(series, reduce) {
  const all = series.filter(s => s?.length);
  if (!all.length) return [];
  const n = Math.min(...all.map(s => s.length));
  return Array.from({ length: n }, (_, i) => [all[0][i][0], reduce(all.map(s => s[i][1]))]);
}
export const sum = values => values.reduce((a, v) => a + v, 0);
export const mean = values => (values.length ? sum(values) / values.length : 0);
