const linesOf = text => (text ? text.replace(/\n$/, '').split('\n') : []);

/** Longest common subsequence, as [' ' | '+' | '-', line]. */
export function diffLines(before, after) {
  const a = linesOf(before);
  const b = linesOf(after);
  if (a.length * b.length > 4e6) return [...a.map(l => ['-', l]), ...b.map(l => ['+', l])];
  const common = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push([' ', a[i++]]);
      j++;
    } else if (i < a.length && (j >= b.length || common[i + 1][j] >= common[i][j + 1])) out.push(['-', a[i++]]);
    else out.push(['+', b[j++]]);
  }
  return out;
}

/** Keeps three lines around each change and folds the rest into ['g', text]. */
export function foldDiff(lines, around = 3) {
  const near = lines.map((_, i) => lines.slice(Math.max(0, i - around), i + around + 1).some(l => l[0] !== ' '));
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (near[i]) {
      out.push(lines[i]);
      continue;
    }
    const from = i;
    while (i + 1 < lines.length && !near[i + 1]) i++;
    const n = i - from + 1;
    out.push(['g', `${n} unchanged ${n === 1 ? 'line' : 'lines'}`]);
  }
  return out;
}
