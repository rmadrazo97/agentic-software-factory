# ahead-v05-raise: requests (for v0.5 wave A, V5-0)

Package `packages/raise` (`@asf/raise`), built ahead in its own worktree. Its contract pieces live
in `src/proposed-contract.ts` until V5-0 moves them. After the move, that file becomes re-exports
from `@asf/api` and nothing else in the package changes. Status of every item: open.

## 1. `packages/api/src/raise.ts` (new; plan §5 row 1)

Move verbatim from `proposed-contract.ts`, sections "constants" and "payload schemas":
```ts
export const RAISE_TOOL = 'raise' as const;
export const RAISE_STEP_KINDS = ['build', 'fix'] as const;
export const RAISE_LOCK = { namespace: 0x41534600, key: 2 } as const; // pg_advisory_xact_lock(int,int); 'ASF\0' as the sandbox slot, lock 2
export const EVIDENCE_TRIES = 3;
export const RAISE_REFUSALS = ['not-allowed','raise-paused','one-per-run','bad-app','hidden-text','key-blocked','cap-per-day','cap-open'] as const;
export const RAISE_CAPS = ['per-day', 'open'] as const;               // raise.cap_hit {cap}
export const EVIDENCE_STATES = ['checked', 'unverified'] as const;
export const EVIDENCE_KINDS = ['command', 'run', 'quote'] as const;
export const CLOSE_REASONS = ['wrong','not-worth-it','duplicate','later','expired'] as const;
export const PERSON_CLOSE_REASONS = ['wrong','not-worth-it','duplicate','later'] as const; // `close` input enum
export const KEY_BLOCK_DAYS = { wrong: 90, 'not-worth-it': 90, duplicate: 90, later: 14, expired: 0 };
export const RAISED_EXPIRY_DAYS = 14;
export const RAISE_DEFAULTS = { perDay: 2, open: 3 } as const;
export const RAISE_LIMITS = { title: 80, text: 4000, script: 4000, quoteMin: 40, quoteMax: 1000, path: 1024, key: 128 } as const;
export const DEDUPE_KEY_PATTERN = /^[A-Za-z0-9._:/@#-]{1,128}$/;
export const COMMAND_CHECK_TIMEOUT_MS = 300_000;
export const NEEDS_YOU_RAISED_MAX = 3;
export const UNDECIDED_ITEM_STATES = ['created', 'triaged'] as const;
export const NOT_OPEN_ITEM_STATES = ['merged', 'cancelled'] as const;
export const DedupeKeySchema, EvidenceSchema, RaiseInputSchema   // + types Evidence, RaiseInput
```
Points the plan leaves open, decided here (ours):
- Lengths count code points; each string is also capped at 2× in UTF-16 units so a huge string is
  refused before it is walked. NUL is refused everywhere (Postgres text cannot hold it).
- `title` refuses every line break (LF, VT, FF, CR, NEL, U+2028, U+2029) and blank text. `text`,
  `script`, `quote` and `path` must be non-blank; `path` is one line, at most 1024.
- `DedupeKeySchema` also refuses a key the mask would change (an e-mail-like `a@b.ts`, a token):
  a key never stores a secret. The skill should build keys with `:` and `#`, e.g.
  `TypeError:src/orders/parse.ts#parseOrder`.
- A quote of 1 to 1000 characters passes the schema; one under 40 is admitted but `unverified`
  (inv-40's "a 39-character quote is unverified" needs it admitted).
- `expired` blocks the key for 0 days (the design lists only the four person reasons).

`ITEM_ORIGINS` / `ItemOrigin`: the same as `ahead-v05-health` §1 asks for; take one copy.

## 2. `packages/api/src/mcp.ts`
```ts
export type RaiseAnswer = { key: string } | { refused: RaiseRefusal };
export interface RaiseSink { raise(tokenHash: string, input: RaiseInput): Promise<RaiseAnswer> }
// McpDoorOptions gains `raises: RaiseSink`. A schema failure is the door's existing `malformed`.
```
`parseRaiseInput` (this package) returns the failing field paths only, never a message or value;
the door should answer `malformed` and nothing more.

## 3. `packages/api/src/store.ts`: the raise port — differs from plan §5

Plan §5 lists `admitRaise, addOccurrence, raiseCounts, setEvidence, closeRaised, expireRaised,
raisedDigestRows`. **Proposed instead** (`RaiseStore` in `proposed-contract.ts`, with its six
documented invariants):
```ts
interface RaiseStore {
  admitRaise(i: AdmitRaiseInput): Promise<AdmitRaiseResult>;   // RAISE_LOCK; snapshot; i.decide(snapshot) once; apply; commit
  pendingEvidence(limit: number): Promise<PendingEvidence[]>;
  evidenceInterrupted(itemId: string): Promise<{ tries: number }>;
  setEvidence(itemId: string, state: EvidenceState): Promise<void>;   // only where evidence IS NULL
  closeRaised(i: { key; reason: PersonCloseReason; now; actor }): Promise<{ok:true} | {ok:false; error}>;
  expireRaised(i: { cutoff: Date; now: Date }): Promise<{ expired: number }>;
  raisedItems(): Promise<RaisedItemView[]>;                 // no title, text, dedupe key or evidence
}
```
Why: **no public `raiseCounts` or `addOccurrence`.** A count read by one call and an insert by
another is exactly the race the review found ("two raises at the cap could both pass"). The
admitting transaction reads `RaiseSnapshot` under the lock and calls the pure `decideRaise`
(passed in as `decide`), so the policy stays in the service and the store only counts and writes.
`raisedDigestRows` becomes `raisedItems` + the pure `needsYouRaised` / `raisedDigest`.
V5-1 runs `raiseStoreContract(name, make)` from `@asf/raise/contract` against the Postgres store
(env: `newRun`, `moveItem`, `addPersonItem`, `events`, `cleanup`). It includes the concurrency
cases (10 raises at perDay 2 admit 2; 8 agents at the open cap admit the remainder; 5 calls of one
run admit 1; 6 runs of one key make 1 item and 5 occurrences), one log row per code per run, both
block windows by fake clock, the UTC-day boundary, private tallies and expiry.

Snapshot reads (all in the admitting transaction, after `pg_advisory_xact_lock(RAISE_LOCK)`):
`runAdmitted` = an item with `raised_run_id = $run` or a `raise_occurrences` row with `run_id = $run`;
`refusalsLogged` = `raise.refused` rows of the run in `run_log`; `matches` = items with the same
`(app, private, dedupe_key)`, any state; `admittedToday` = agent items with `raised_by = $agent`,
the same `private`, `created_at` in the UTC day; `undecided` = agent items in `created`/`triaged`
with the same `private`.

## 4. Migration `20261204000000000_gates.sql`: one column the plan lacks
```sql
ALTER TABLE work_items ADD COLUMN evidence_tries smallint NOT NULL DEFAULT 0
  CHECK (evidence_tries BETWEEN 0 AND 3);
```
§3.2 says "after three tries it is unverified" but §6 has nowhere to count tries. Also: the
evidence payload is stored with title and text in `run_text` kind `raised` of the raiser's run
(JSON `{title, text, evidence}`; title and text masked; evidence kept only when the mask leaves
it unchanged, see §6 below). Add `CHECK (evidence IS NULL OR evidence IN ('checked','unverified'))`.

## 5. `packages/api/src/events.ts`
`raise.admitted {evidence: 'pending' | 'unverified' | 'dropped', private, occurrence}` (ours: the
plan names the field, not its values; `dropped` = an occurrence, whose payload is not kept).
`raise.refused {check: RaiseRefusal}`, `raise.cap_hit {cap: RaiseCap}`, `evidence.checked {kind:
EvidenceKind, result: EvidenceState}`, `raise.closed {reason: CloseReason}`.

## 6. `packages/api/src/actions.ts`
- `needsYou` row `raised` = `RaisedNeedsYouRow` (`render.ts`): `{kind:'raised', id:'raised:<key>',
  key, app, raisedBy, evidence:'checked', occurrences}`. Plus counts on the answer:
  `raisedTotal` (checked, over the 3), `raisedUnverified`, `raisedPending`, `raisedPrivate`.
  `pending` (check not run yet) is new: without it those items would vanish from every view.
- `close` input: `{ key: WorkItemKey, reason: z.enum(PERSON_CLOSE_REASONS) }`; errors
  `not-agent-raised`, `already-decided` (as the plan).

## 7. Choices that tighten the plan (ours), for the owner to confirm
1. **Quote** (review blocker): 40 to 1000 code points counted after white space folds and the ends
   trim; at least 20 letters or digits; at least 8 distinct non-space characters. Verbatim match
   on strict UTF-8 (invalid UTF-8 is `unverified`). Path guard runs **before** the forge read, so
   a denied path is never fetched, and also on case and NFKC variants (`.GitHub/`, `Secrets/`).
2. **Command**: a script that fails by itself (`exit 1`, `false`, `! true`, `kill $$`, …, once
   comments go) is `unverified` without a run. It is the command-kind twin of the one-character
   quote; it is a noise filter only (`sh -c 'exit 1'` still passes). The script goes on **stdin**
   (`/bin/sh -e -s`), never argv (inv-41), with `env: {}`.
3. **Run**: the cited run must also be of the raiser's app.
4. **Mask and evidence**: a script, quote or path the mask would change is neither stored nor run;
   the raise is `unverified` at once. So no secret-looking value is stored as evidence.
5. **Hidden text**: besides `findHiddenText`, ESC and every other C0/C1 control (tab, LF and
   CRLF allowed in text) and every default-ignorable code point except U+FE0F.
6. **Caps**: a malformed `maxRaisedPerDay`/`maxOpenRaised` (negative, fractional, non-number)
   fails closed to 0. `appAllowsRaise` reads own properties only (an app named `constructor`).

## 8. Workspace wiring (outside this package, so not done here)
- `core/tsconfig.json`: add `{ "path": "./packages/raise" }`. Vitest, Biome and dependency-cruiser
  already pick it up; `pnpm-lock.yaml` has its importer entry (committed on this branch).
- `packages/service` (V5-6) and `packages/store` (V5-1, for the contract suite as a dev
  dependency): add `@asf/raise` to `package.json` and a tsconfig reference.
- No dependency-cruiser rule names this package. Shipped code imports `@asf/api` and `zod` only;
  `./contract` imports vitest as a peer, like `@asf/seams/contract`; `./testing` is test code.

## Status (V5-0, 2026-12-01)
- §1 applied: `api/src/raise.ts` (the tool's names in `harness.ts`, `ITEM_ORIGINS` in `states.ts`).
- §2 applied: `api/src/mcp.ts` (`RaiseAnswer`, `RaiseSink`, optional `McpDoorOptions.raises`).
- §3 applied as proposed: `RaiseStore` in `api/src/store.ts`, extended by `StoreQueries`; no
  `raiseCounts` or `addOccurrence`. Plus `setAutoMergeReport` and `acceptBrief.acceptorLogin`.
- §4 applied: `evidence_tries`, the evidence check, and more checks and triggers (see the migration).
- §5 applied (`ADMITTED_EVIDENCE`, `EVIDENCE_CHECK_KINDS` adds `none`). §6 applied (`raised` row,
  the four counts, `close`, `V05_ACTION_ERRORS`).
- §8: root `tsconfig.json`; `service` dependency and `store` dev dependency with references; done.
  `proposed-contract.ts` now re-exports from `@asf/api`.
