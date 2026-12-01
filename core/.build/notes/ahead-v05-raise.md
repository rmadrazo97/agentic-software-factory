# ahead-v05-raise: notes

Built ahead of v0.5 in a worktree. Package `packages/raise` = `@asf/raise`: the agent-requests
("raise") logic of plan-v0.5 §3.1 to §3.3 and inv-38 to inv-41, as pure functions, plus the
proposed race-safe store port, an in-memory reference store and the port's contract suite.
Contract changes: `core/.build/requests/ahead-v05-raise.md`. No existing package, config, seam,
migration or `context.ts` edited; only `pnpm-lock.yaml` gained the importer entry.

State: `tsc -b packages/raise` ok; 208 tests in 7 files pass (`pnpm --filter @asf/raise test`);
Biome clean; dependency-cruiser over the workspace: no violations. No network, no Postgres needed.

## Layout
- `src/proposed-contract.ts`: constants, `RaiseInputSchema`/`EvidenceSchema`/`DedupeKeySchema`,
  `RaiseSink`, and the `RaiseStore` port with its six invariants. Moves to `@asf/api` at V5-0.
- `src/input.ts`: `parseRaiseInput` (refusal = field paths only), `scanRaiseText` (hidden text,
  before the mask), `prepareRaise` (mask; keep evidence only if the mask leaves it unchanged),
  `raiseToolInputJsonSchema` (closed JSON Schema for the MCP tool).
- `src/admission.ts`: `raiseToolAllowed`, `appAllowsRaise`, `raiseCaps`, `raiseFacts`,
  `classifyKey`, `keyBlockedUntil`, `utcDayStart`, and `decideRaise` (the checks in plan order;
  occurrence uses no cap; refusal logged once per run and code).
- `src/evidence.ts`: quote (`quoteWeakness`, `quotePathAllowed`, `planQuoteCheck`,
  `evaluateQuote`), command (`isTrivialScript`, `planCommandCheck`, `evaluateCommand`), run
  (`evaluateRun`), tries (`evidenceAfterInterruption`).
- `src/lifecycle.ts`: undecided/open, `closeCheck`, `expiryCutoff`/`expiryDue`, `mayStartRun` (inv-38).
- `src/render.ts`: `needsYouRaised` (≤ 3 rows, checked, public, undecided; unverified, pending and
  private are counts), `raisedDigest` (per agent), `raisedRequestText` (triage input, separator-like
  lines quoted), `admissionLogRows`, `raiseAnswer` (key or code; never the evidence result).
- `src/contract/index.ts` (`@asf/raise/contract`): `raiseStoreContract(name, make)`, `raiseOnce`.
- `src/testing/memory-store.ts` (`@asf/raise/testing`): `MemoryRaiseStore`; a promise-chain mutex
  stands for `RAISE_LOCK`, with a real event-loop turn between read and write. Options
  `lock: false` / `backstops: false` exist so a test shows the contract catches a lockless store.

## How V5-6 wires it (sketch)
MCP door: `parseRaiseInput` → `RaiseSink.raise(tokenHash, input)`. Service: resolve the token to
`{runId, stepKind, agent, app}` (else the door's `not-running`); `facts = raiseFacts(...)`;
`prepared = prepareRaise(input)`; `store.admitRaise({runId, raisedBy, raise: prepared, facts, now,
decide: (s) => decideRaise(facts, s, now)})`; answer `raiseAnswer(result)`. Evidence tick:
`pendingEvidence` → plan per kind → sandbox / `readProtected` / run log → `evaluate*` →
`setEvidence`; on pause/kill/reaper `evidenceInterrupted`, and `evidenceAfterInterruption` says
when to give up. Intake stores `raisedRequestText(prepared)` as the request text, and triages an
agent item only once `evidence` is set.

## Choices (ours), one line each
- Quote "meaningful": 40+ code points after white-space folding and trim, ≥ 20 letters/digits,
  ≥ 8 distinct non-space characters, ≤ 1000; strict UTF-8; verbatim (no case/space/Unicode folding).
- Quote path guard before reading, also on case and NFKC folds; deny list and forbidden classes.
- Trivial self-failing scripts are `unverified` with no run (noise filter, not a proof).
- Script on stdin (`/bin/sh -e -s`), `env: {}`, 5 minutes; never on argv.
- Cited run must be another run of the same app.
- Evidence the mask would change is not stored, not run: `unverified` at once.
- Hidden text: `findHiddenText` plus C0/C1 controls (ESC) and default-ignorables (not U+FE0F).
- Malformed cap values fail closed to 0; own-property lookup of app names.
- `expired` blocks nothing; per-day counts use `created_at` (a killed or closed item still counted).
- Needs-you adds a `pending` count (check not run yet), else those items would be in no view.

## Open for the coordinator
- The port differs from plan §5's method list on purpose (no `raiseCounts`/`addOccurrence`);
  see request §3.
- Migration needs `evidence_tries` (request §4).
- Known limit, unchanged from §13 call 3: every evidence kind proves little; a script can fail for
  its own reasons (`sh -c 'exit 1'` passes the trivial filter).
