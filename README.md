# diff-speed — a faster drop-in for makefun-diff 1.0.0

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Donnyp21/entry-diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Donnyp21/entry-diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

Entry for make.fun's **"Diff two texts faster, 27 November 2026"** bounty
(`diff-speed-01-run-20261126`, $100). `main.ts` reads every case from
`/input/cases.json` and writes `/output/answers.json`; `solve.js` answers each
case with exactly the patch makefun-diff 1.0.0 returns for it — same lines,
same edit script, same hunks — in a fraction of the CPU time. Node 22, no
dependencies, no network, deterministic.

## How it works

The rule is the reference's own, followed to the letter: a text is cut after
every `\n` (a `\r` belongs to its line; a last line without one is a line
too); the common prefix of the two texts' lines is kept, then the common
suffix of what is left; between them, Myers's greedy search runs with the
furthest-reaching path kept on each diagonal, the deletion winning when a
deletion and an insertion reach the same point, no edge diagonal pruned, and
every snake followed to its end. The patch then groups the change runs into
hunks with 3 kept lines of context (runs at most 6 kept lines apart share a
hunk), lists each run's deletions before its insertions, and marks a line
that ends its text without a newline with a `%` line after it.

What is faster is the bookkeeping, not the rule:

1. **Interning.** Each case's lines are interned to integer ids in one table
   (a bare last line takes a negated id, so it never equals the terminated
   line of the same content), and the search compares integers throughout.
2. **Value snapshots instead of path objects.** The reference links a fresh
   path object per search cell and copies the winning path's history as it
   goes. This search keeps only the furthest-reach values, in one growing
   `Int32Array` arena: level `d` lies at offset `d(d+1)/2`, its diagonals at
   index `(k+d)/2`, each storing `X+1` (0 where no path of `d` edits lies on
   the diagonal). The two edge diagonals are peeled out of the interior loop,
   and each snake is bounded by a single precomputed limit per cell.
3. **Backtrack.** The winning path is walked back from the end, recomputing
   the reference's own choice at each level — same values, same choices, so
   the same script, bit for bit.

## Local results (this machine, practice set)

- Gate: 4 of 4 practice cases byte-identical to the reference answers
  (`grade-local --driver process`: `passed: 1`, L1 regrade reproduced byte
  for byte); two executions of the driver produce byte-identical output.
- Driver CPU time over the practice set, baseline beside this entry:
  house baseline ≈ 1.85 s, this entry ≈ 0.95 s (steady state, of which the
  fixed Node start-up and the 8.5 MB case-file parse are ≈ 0.5 s of both).
  On the search itself the margin is wider: ≈ 2.3–2.6×.
- Fuzzing against the reference: 8,800 generated cases (small and mid-size,
  heavy line repetition, block moves, CRLF and bare endings, empty and
  identical texts) — 0 mismatches.
