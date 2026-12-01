# ahead-v08-tracker requests (V8-3 tracker door, `packages/tracker-github`)

Built ahead in a worktree. Nothing outside `packages/tracker-github/**` (and the lockfile importer) was edited. Apply at v0.8 wave A.

1. **`packages/seams/src/types.ts` + `errors.ts`: the `Tracker` seam.** Move `packages/tracker-github/src/proposed-contract.ts` in unchanged (types to `types.ts`, `TrackerError` + `TRACKER_ERROR_CODES` to `errors.ts`, `EVENT_KINDS` from `api/states.ts` as plan §5 says, re-exported by seams). Differences from plan §5, each a safety or build need:
   ```diff
   -interface Tracker {
   -  create(i: { app: string; title: string; body: string; service?: EventFields }): Promise<ItemFacts>;
   -  facts(keys: string[]): Promise<ItemFacts[]>;
   -  changedSince(cursor: string | null): Promise<{ items: ItemFacts[]; cursor: string }>;
   -  rawText(key: string): Promise<{ title: string; body: string }>;      // triage only
   -  setMerged(key: string, prUrl: string): Promise<void>;                // never completes
   -  authorOf(key: string): Promise<{ forgeId: number | null }> }
   +type CreateItem =
   +  | { kind: 'request'; app: string; title: string; body: string }   // a member's own text
   +  | { kind: 'event'; app: string; event: EventFields };             // adapter renders title/body (inv-81)
   +interface EventFields { kind: EventKind; commit?: string; checkRunId?: number; pullRequest?: number;
   +  advisory?: string /* GHSA id */; alertNumber?: number; severity?: 'low'|'medium'|'high'|'critical' }
   +type AuthorOf = { forgeId: number; reason: 'user' }
   +  | { forgeId: null; reason: 'bot' | 'app' | 'missing' | 'not-found' | 'unavailable' };
   +interface Tracker {
   +  readonly keyPrefix: string;
   +  create(i: CreateItem): Promise<ItemFacts>;
   +  facts(keys: string[]): Promise<ItemFacts[]>;          // a key with no item is left out; bad key throws
   +  changedSince(cursor: string | null): Promise<{ items: ItemFacts[]; cursor: string }>;
   +  rawText(key: string): Promise<{ title: string; body: string; truncated: boolean }>;
   +  setMerged(key: string, prUrl: string): Promise<'set' | 'already' | 'closed'>;
   +  authorOf(key: string): Promise<AuthorOf>;             // never throws: any failure = unavailable
   +  url(key: string): string }                           // door rows' tracker link, no call
   +class TrackerError extends Error { code: 'bad-key'|'bad-input'|'not-found'|'rate-limited'|'unavailable'|'bad-token' }
   ```
   - `create` as a union: plan's `service?: EventFields` beside free `title`/`body` let event text ride in; inv-81 needs the event path to take fixed fields only. Unknown event fields are refused.
   - `authorOf` never throws and names its reason: the gate (inv-71) cannot fail open by a caller's catch; `app` covers issues filed through any App (a support tool on a person's behalf, or our own App). Door-created items read `app`: the service knows them as member items from its own row, never from the tracker.
   - `setMerged` result: `closed` means a person already completed or cancelled; nothing is written.
   - `ItemFacts.completedAt` is the time of `completed` or `cancelled` (plan has one field for both).
   - `url(key)` and `keyPrefix`: door rows show the key and the tracker link (3.2).
2. **`packages/api/src/ids.ts`**: `WorkItemKeySchema` regex `^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$` (plan 3.2; `WORK_ITEM_KEY_RE` in the proposed contract).
3. **`packages/seams/src/contract/tracker.ts`** ← `packages/tracker-github/src/testing/tracker-contract.ts`, and **`packages/seams/src/fakes/tracker.ts`** ← `src/testing/fake-tracker.ts` (`FakeTracker`: `fileAs`, `complete`, `cancel`, `reopen`, `advance`, `failAuthorOf`, `written`). Export `trackerContract`/`TrackerContractEnv` and `FakeTracker`/`FakeAuthor`. Both import only vitest and the contract, so the move is a path change. Then in `tracker-github`: `proposed-contract.ts` becomes `export * from '@asf/seams'`-style re-exports (or is deleted and imports point at `@asf/seams`), `contract.test.ts` imports from `@asf/seams/contract` and `@asf/seams/fakes`, and the two local copies are deleted.
4. **`core/tsconfig.json`**: add `{ "path": "./packages/tracker-github" }` to `references` (root `tsc -b` does not build the package yet; Vitest finds it on its own).
5. **`.dependency-cruiser.cjs`**: name it as an adapter, so it imports only seams and only `wiring.ts` imports it:
   ```diff
   -const ADAPTERS = '(sandbox-poc|harness-claude|forge-github)';
   +const ADAPTERS = '(sandbox-poc|harness-claude|forge-github|tracker-github)';
   ```
   (Plan §8 wave B says "seams and api"; the package needs seams only today, so the existing rule fits unchanged.)
6. **`core/OWNERS`**: `packages/tracker-github/**  V8-3 Tracker adapter  full` (it is the gate's input and the only tracker writer).
7. **Wiring (V8-1/V8-4)**: `createGitHubTracker({ appId, privateKey, repo: DeployConfig.tracker.repo, keyPrefix, label, legacyKeys })`; `legacyKeys` comes from the Ring 0 export mapping (`ASF-n` → issue number). The App's installation must cover the tracker repo with `issues: write` (plan §3.1 checklist); tokens are scoped to that repo and to `issues` + `metadata` only.
