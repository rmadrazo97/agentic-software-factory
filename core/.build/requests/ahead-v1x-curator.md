# ahead-v1x-curator: requests for CUR's contracts pull request (plan-v1.x wave 2)

Built ahead in `packages/curator` (`@asf/curator`). Everything below is proposed; nothing outside
the package was edited except `pnpm-lock.yaml` (the new importer, from `pnpm install`).

## 1. Workspace wiring (WP-0a-owned files)
- `core/tsconfig.json` references: add `{ "path": "./packages/curator" }` after `./packages/api`.
  Until then `pnpm build` skips it; `npx tsc -b packages/curator` builds it. Vitest and
  dependency-cruiser already pick it up (both scan `packages/*`).
- `core/OWNERS`: `packages/curator/**   CUR   full` (it decides what a curator run may change).
- `.dependency-cruiser.cjs`, optional, consistent with `launcher-mcp-slack-import-only-api`:
  ```js
  {
    name: 'curator-imports-only-api',
    severity: 'error',
    from: { path: '^packages/curator/' },
    to: { path: FIRST_PARTY, pathNot: ['^packages/(curator|api)/'] },
  },
  ```

## 2. `packages/api`: the CUR step-input delta (plan CUR "Deltas")
Move `packages/curator/src/proposed-contract.ts` verbatim to `packages/api/src/context-review.ts`
and export it from `api/src/index.ts`:
`ContextCounts`, `ContextCountsByPath`, `ContextCountEvent`, `CURATOR_AGENT`, `CURATOR_TRIGGER`,
`CURATOR_MAX_OPEN_PRS` (1), `CURATOR_MAX_CHANGED_LINES` (20), `CURATOR_MAX_LINE_LENGTH` (400,
ours), `CURATOR_MAX_SUMMARY` (200, ours). Then in the curator package replace
`./proposed-contract.js` imports with `@asf/api` and delete the file.

Step input (`api/src/steps.ts`): add a `context-review` variant to `StepInputSchema`, the shape of
`CuratorStepInput` in `packages/curator/src/step-input.ts`:
```ts
export const ContextReviewInputSchema = z.object({
  kind: z.literal('context-review'),
  agent: z.literal('core:context-review'),
  lane: z.string(), repo: z.string(), commit: z.string(), now: z.string(),
  limits: z.object({ maxChangedLines: z.number().int(), maxOpenPRs: z.number().int(), filesPerProposal: z.literal(1) }).strict(),
  counts: z.record(z.string(), ContextCountsSchema),
  findings: z.array(FindingSchema),          // the `Finding` union in curator/src/scan.ts
  selected: z.object({ path: z.string(), kinds: z.array(ProposalKindSchema), lines: z.array(z.number().int()) }).strict().nullable(),
}).strict();
export const StepInputSchema = z.discriminatedUnion('kind', [
  BuildInputSchema, FixInputSchema, VerifyInputSchema, SessionInputSchema, ContextReviewInputSchema,
]);
```
Strict objects keep CUR-1 structural: no text field exists to fill.

The skill's output is `Candidate` (`curator/src/guard.ts`, `CandidateSchema`): one file, one
change (`delete` or line edits), an optional summary. The publish step calls
`checkCandidate(output, plan, snapshot, deny)` then `materialize(proposal, snapshot)` and publishes
the one file on the factory branch with `review: 'human'` (context paths are never-auto-merge
already, so the tier rule agrees).

## 3. Placement (plan CUR "Paths")
The plan names `packages/service/src/context/{counts,stale}.ts`. Proposed: keep the pure logic as
`@asf/curator` and have `service/src/context/` hold only the I/O: the counts scripts on the
service's clone (rows into `aggregateCounts`), `git ls-tree` for `trackedPaths`, blame for
`lineMergedAt`, the forge's open-PR count for the curator lane, and the `schedule` tick that calls
`curatorSwitch` then `planCuration` (registered only when the switch is on). `service/package.json`
gains `"@asf/curator": "workspace:*"`. If the owner prefers the plan's paths, the files move into
`service/src/context/` unchanged (no npm dependency beyond zod and @asf/api).

## 4. Not built here (other owners)
- `packs/core/skills/context-review/**` (the skill text) and `packs/core/scripts/staleness.sh`.
- The `schedule` trigger itself (TRG), the lane's run/publish wiring (wiring agent).
- CUR-3 (a raise naming a context path is checked only by a service-found quote) is ASK's quote
  check; this package does not implement it.
