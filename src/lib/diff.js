/** Above this many comparisons the changed middle part is shown as one block. */
const MAX_CELLS = 4_000_000;

const splitLines = (text) => (text ? text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n") : []);

/** Longest common subsequence as a list of [oldIndex, newIndex]. */
function commonLines(a, b) {
  if (a.length * b.length > MAX_CELLS) return [];
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const pairs = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++;
    else j++;
  }
  return pairs;
}

/**
 * Rows for a side-by-side view: { same, left, right }, where left and right are
 * { number, text } or null when that side has no line.
 */
export function diffRows(before, after) {
  const a = splitLines(before);
  const b = splitLines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;

  const rows = [];
  let i = 0;
  let j = 0;
  const line = (lines, index) => ({ number: index + 1, text: lines[index] });
  const changedUntil = (toA, toB) => {
    while (i < toA || j < toB) {
      rows.push({ same: false, left: i < toA ? line(a, i++) : null, right: j < toB ? line(b, j++) : null });
    }
  };
  const same = () => rows.push({ same: true, left: line(a, i++), right: line(b, j++) });

  while (i < start) same();
  for (const [x, y] of commonLines(a.slice(start, a.length - end), b.slice(start, b.length - end))) {
    changedUntil(start + x, start + y);
    same();
  }
  changedUntil(a.length - end, b.length - end);
  while (i < a.length) same();
  return rows;
}

/** Replaces long unchanged stretches with { skipped: count }. */
export function collapse(rows, context = 3) {
  const result = [];
  for (let i = 0; i < rows.length; ) {
    if (!rows[i].same) {
      result.push(rows[i++]);
      continue;
    }
    let end = i;
    while (end < rows.length && rows[end].same) end++;
    const head = i === 0 ? 0 : context;
    const tail = end === rows.length ? 0 : context;
    if (end - i > head + tail + 1) {
      result.push(...rows.slice(i, i + head), { skipped: end - i - head - tail }, ...rows.slice(end - tail, end));
    } else {
      result.push(...rows.slice(i, end));
    }
    i = end;
  }
  return result;
}
