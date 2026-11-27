// A faster drop-in for makefun-diff 1.0.0: run(input) returns make.fun's own patch of { old, new }, byte for byte,
// by the same rule the reference states (common prefix, common suffix, then Myers's greedy search with the
// deletion winning ties, no edge pruning, snakes followed to their end; the patch with 3 lines of context, runs
// at most 6 kept lines apart sharing a hunk, deletions before insertions in a run, "%" after a line that ends
// its text without a newline).
//
// The reference links a fresh path object per search cell and copies the winning path's history as it goes. Here
// the search keeps only the furthest-reach values, in one growing Int32Array arena: level d of the search lies
// at offset d*(d+1)/2, its diagonals k = -d, -d+2, ..., d at index (k+d)/2, each storing X+1 (the old lines a
// path of d edits consumes to reach furthest on k, after its snake; 0 where no path of d edits lies on k). The
// choice at each cell is the reference's own: the candidate further into the old text, the deletion on a tie, a
// move past either text's end no candidate. The winning path is then walked back from the end, recomputing the
// same choice at each level. Same values, same choices, same script -- a fraction of the allocation.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/**
 * A text cut into lines: lines[i] is the line as the patch writes it (with its "\n", the last without when the
 * text does not end in one), contents[i] the same line without that "\n", and bare whether the last line has
 * none. The empty text has no lines; "\n" has one, an empty line.
 */
function splitLines(text) {
  const parts = text.split('\n');
  const lines = [];
  const contents = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) {
    lines.push(`${parts[i]}\n`);
    contents.push(parts[i]);
  }
  let bare = false;
  if (parts[last] !== '') {
    lines.push(parts[last]);
    contents.push(parts[last]);
    bare = true;
  }
  return { lines, contents, bare };
}

/**
 * The runs of the edit script of a into b (Int32Arrays of line ids): [{ kind, count }], in order.
 * X and Y are lines consumed; diagonal k = X - Y. In the arena a level's stored value s means X = s - 1,
 * so the reference's tests read: a deletion from diagonal k-1 is a candidate when sR > 0 and sR <= n (its
 * path consumed fewer than n old lines), an insertion from k+1 when sA > 0 and sA - k - 2 < m (its path
 * consumed fewer than m new lines), and the deletion is taken when sR + 1 >= sA (the two moves' resulting
 * X, the deletion's one further, compared with the deletion winning the tie).
 */
function editRuns(a, b) {
  const n = a.length;
  const m = b.length;
  let capD = 1024;
  let arena = new Int32Array(((capD + 1) * (capD + 2)) / 2);
  let x = 0;
  while (x < n && x < m && a[x] === b[x]) x++;
  arena[0] = x + 1;
  let D = 0;
  let kEnd = 0;
  if (x < n || x < m) {
    D = -1;
    for (let d = 1; D < 0; d++) {
      if (d > capD) {
        while (d > capD) capD *= 2;
        const grown = new Int32Array(((capD + 1) * (capD + 2)) / 2);
        grown.set(arena);
        arena = grown;
      }
      const offPrev = ((d - 1) * d) / 2;
      const offCur = (d * (d + 1)) / 2;
      // The left edge, k = -d: only an insertion, from level d-1's first diagonal.
      {
        const sA = arena[offPrev];
        if (sA > 0 && sA + d - 2 < m) {
          let cx = sA - 1;
          const lim = n < m - d ? n : m - d;
          while (cx < lim && a[cx] === b[cx + d]) cx++;
          arena[offCur] = cx + 1;
          if (cx >= n && cx + d >= m) {
            D = d;
            kEnd = -d;
            break;
          }
        }
      }
      // The interior, -d < k < d: both moves in reach. The deletion is taken unless the insertion is a
      // candidate and reaches strictly further into the old text (the reference's tie-break).
      let remIdx = offPrev;
      let addIdx = offPrev + 1;
      let idx = offCur + 1;
      for (let k = -d + 2; k <= d - 2; k += 2, idx++, remIdx++, addIdx++) {
        const sR = arena[remIdx];
        const sA = arena[addIdx];
        let cx;
        if (sR > 0 && sR <= n) {
          cx = sA > 0 && sA - k - 2 < m && sA > sR + 1 ? sA - 1 : sR;
        } else if (sA > 0 && sA - k - 2 < m) {
          cx = sA - 1;
        } else {
          continue;
        }
        const lim = n < m + k ? n : m + k;
        while (cx < lim && a[cx] === b[cx - k]) cx++;
        arena[idx] = cx + 1;
        if (cx >= n && cx - k >= m) {
          D = d;
          kEnd = k;
          break;
        }
      }
      if (D >= 0) break;
      // The right edge, k = d: only a deletion, from level d-1's last diagonal.
      {
        const sR = arena[offPrev + d - 1];
        if (sR > 0 && sR <= n) {
          let cx = sR;
          const lim = n < m + d ? n : m + d;
          while (cx < lim && a[cx] === b[cx - d]) cx++;
          arena[offCur + d] = cx + 1;
          if (cx >= n && cx - d >= m) {
            D = d;
            kEnd = d;
          }
        }
      }
    }
  }
  // Walk the winning path back: at each (d, k) recompute the choice, take the snake, then the edit.
  const segs = [];
  let k = kEnd;
  for (let d = D; d >= 1; d--) {
    const offPrev = ((d - 1) * d) / 2;
    const cx = arena[(d * (d + 1)) / 2 + (k + d) / 2] - 1;
    const sR = k > -d ? arena[offPrev + (k - 1 + d - 1) / 2] : 0;
    const sA = k < d ? arena[offPrev + (k + 1 + d - 1) / 2] : 0;
    const canRemove = sR > 0 && sR <= n;
    const canAdd = sA > 0 && sA - k - 2 < m;
    let moveX;
    let kind;
    if (canRemove && (!canAdd || sR + 1 >= sA)) {
      moveX = sR;
      kind = DELETE;
      k -= 1;
    } else {
      moveX = sA - 1;
      kind = INSERT;
      k += 1;
    }
    const snake = cx - moveX;
    if (snake > 0) segs.push({ kind: KEEP, count: snake });
    segs.push({ kind, count: 1 });
  }
  const first = arena[0] - 1;
  if (first > 0) segs.push({ kind: KEEP, count: first });
  segs.reverse();
  const runs = [];
  for (const s of segs) {
    const lastRun = runs[runs.length - 1];
    if (lastRun !== undefined && lastRun.kind === s.kind) lastRun.count += s.count;
    else runs.push({ kind: s.kind, count: s.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const A = splitLines(input.old);
  const B = splitLines(input.new);
  const aStr = A.lines;
  const bStr = B.lines;
  const n = aStr.length;
  const m = bStr.length;
  // Intern the lines of both texts to ids in one table, so the search compares integers. A line is its
  // content plus whether it ends in "\n": only a text's last line can lack one, so a bare last line takes
  // the negated id of its content and never equals the terminated line of the same content.
  const ids = new Map();
  const intern = (text) => {
    const out = new Int32Array(text.lines.length);
    const lastIdx = text.lines.length - 1;
    for (let i = 0; i <= lastIdx; i++) {
      const content = text.contents[i];
      let id = ids.get(content);
      if (id === undefined) {
        id = ids.size;
        ids.set(content, id);
      }
      out[i] = text.bare && i === lastIdx ? -id - 1 : id;
    }
    return out;
  };
  const a = intern(A);
  const b = intern(B);
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, aStr[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, aStr[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, bStr[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, aStr[at]));
  }
  return out.join('');
}
