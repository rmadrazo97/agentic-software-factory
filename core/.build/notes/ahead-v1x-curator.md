# ahead-v1x-curator: `@asf/curator` (plan-v1.x CUR, context "How context learns")

Pure planning logic for `core:context-review`. No I/O, no clock, no writes: inputs are a snapshot
of one repo's certified files at the protected-branch commit, per-path counts, the open-PR count
and an ISO `now`; outputs are findings, one-file proposals and the step input, all as data.

## Files
- `switch.ts`: on only for a lane with trigger `schedule` and agent `core:context-review` (and, if
  given, the app's Policy triggers list `schedule`). Budget = min(lane `maxOpenPRs`, 1). Off: the
  plan scans nothing and proposes nothing.
- `doc.ts`: lines, frontmatter, fences; `stale_after` = date (00:00 UTC) or date-time with `Z` or
  offset; anything else, or a duplicate key, is unreadable = overdue (design rule).
- `targets.ts`: allowlist `AGENTS.md` (any depth) and `context/**.md` at the repo root or an app
  root; then refused, on the path and its NFC/NFKC lower-case folds: forbidden paths and `deny`,
  always-human paths, every non-instruction never-auto-merge class, any `skills/`, `agents/`,
  `.agents/` folder; `CLAUDE.md`, `AGENTS.override.md` etc. are not context; `context/decisions/**`
  is never edited (appended, superseded).
- `counts.ts`: `aggregateCounts` keeps numbers only; private rows (or rows not stated
  `private: false`) are dropped whole; check names limited to a plain charset. Empty = no entry or
  all zero.
- `scan.ts` rules:
  - orphan line (Prune): a body line (not frontmatter, fence or heading) that names paths, all gone.
    Paths = code spans with a folder part ending in an extension or `/`, and relative links. A code
    span exists if it resolves from the repo root, the file's scope or the file's folder.
  - orphan file: the scope folder holds no non-context tracked file (`scope-gone`), or every
    eligible line is orphan and no fenced content (`all-lines-orphan`). Never the fixed root files.
  - conflict: `**Term**: def` lines (also `**Term:**`, `— `, ` - `), same term, different def.
    Inside one app root, a strictly narrower scope wins; otherwise the later-merged line wins
    (per-line `lineMergedAt`, fallback file `mergedAt`); no order = `conflict-undecided`, raised,
    never fixed.
  - overdue: `stale_after` past or unreadable.
  - needs-rule: a non-context path with rejected/reverted PRs or failed checks points at the
    narrowest `AGENTS.md` over it. No threshold (the design cut them); the skill judges.
- `plan.ts`: off / idle (`empty-counts`, `no-findings`, `nothing-in-bounds`) / blocked
  (`open-pr-limit`) / propose. One candidate proposal per file; order: file removal, ready removals
  (more lines first), refresh skeletons, rule skeletons; `selected` = the first. Bounds: <= 20
  changed lines (git counting, replace = 2, delete = file length); removals+replacements <=
  max(1, floor(body/2)); the body never ends empty. A long prune stops at the cap; the rest waits.
- `guard.ts` (`checkCandidate`): the service grades every proposal, the skill's included. Refuses:
  any certify/approve/merge/label/review/`stale_after` key anywhere in the output (`self-certify`),
  unknown fields, more than one file, a moved base, a refused target, an unknown file, a removal
  or replace not backed by a service finding (orphan / conflict loser / overdue), an insert outside
  an overdue or needs-rule file, any frontmatter line, an added `stale_after:` or a new `---` at the
  top, multi-line or > 400-char lines, hidden text, over the cap, a rewrite, a moved line. Added
  lines are masked (`mask`, invariant 3). Output: `review: 'human'`, `autoMerge: false`.
- `step-input.ts` (`buildStepInput`): CUR-1, built field by field: codes, paths, line numbers,
  counts, commit, instant. No file text.
- `publish.ts` (`materialize`): the one file's new content (or null to delete) and the pull
  request's title/body, after re-applying the edits against the snapshot.

## Choices (ours)
- "Empty counts" includes all-zero counts.
- Narrower = scope ancestry (`AGENTS.md` folder; folder holding `context/`), only within one app root.
- A refresh may remove/replace body lines of an overdue file, within the bounds; it never touches
  `stale_after` (owners re-certify by editing it when they merge).
- 400-char added-line cap and 200-char summary cap.

## Tests
`pnpm --filter @asf/curator test`: 119 tests on three fixture trees (`fixtures/{control,app,prune-caps}`),
including E-CUR-a (a gone area's `AGENTS.md` gets a `delete` proposal with `review: 'human'`),
inv-CUR-1 canaries (file text, PR title, gap text, private item never in the step input), CUR-2
(empty counts, one open PR, 20-line cap), and the guard's refusals. Deterministic: same input,
same plan and ids, whatever file order.

## Checks run
`npx tsc -b packages/curator`, Biome on the package, `pnpm depcruise` (no violations), tests green.
No new third-party dependency (zod and @asf/api only). Requests: `.build/requests/ahead-v1x-curator.md`.
