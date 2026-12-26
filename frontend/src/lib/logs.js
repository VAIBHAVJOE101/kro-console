const RANK = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3, FATAL: 4 };
const ALIASES = { TRACE: 'DEBUG', WARNING: 'WARN', ERR: 'ERROR', PANIC: 'FATAL', CRITICAL: 'FATAL' };

/** Splits "2026-01-01T00:00:00Z INFO text" into its parts. Lines without a level keep level ''. */
export function parseLine(pod, raw) {
  const stamped = /^(\d{4}-\d\d-\d\dT\S+?Z?) (.*)$/s.exec(raw);
  const time = stamped && !Number.isNaN(Date.parse(stamped[1])) ? Date.parse(stamped[1]) : null;
  const text = time ? stamped[2] : raw;
  const word = /\b(TRACE|DEBUG|INFO|WARN(?:ING)?|ERR(?:OR)?|FATAL|PANIC|CRITICAL)\b/i.exec(text.slice(0, 80))?.[1].toUpperCase();
  const level = word ? ALIASES[word] || word : '';
  return { pod, raw, time, level, text: level && text.toUpperCase().startsWith(word) ? text.slice(word.length).trimStart() : text };
}

export const filterLines = (lines, level, search) => {
  const q = search.toLowerCase();
  return lines.filter(l => (!level || (RANK[l.level] ?? -1) >= RANK[level]) && (!q || l.text.toLowerCase().includes(q)));
};
