# ahead-v1x-ask: `@asf/ask` (plan-v1.x §4 "ASK", design docs/context/README.md "Asking")

The `ask` action as a module: switch, asker gate, context-only mount, quote check, mask, cap and
the ask log. Doors, `wiring.ts`, the executor and pack placement are the wiring agent's; the
contract moves are in `.build/requests/ahead-v1x-ask.md`.

## Files
- `proposed-contract.ts`: action schemas, `ASK_LIMITS`, `ASK_REFUSALS`, `DeployAskConfigSchema`,
  `Asker`, `ForgeReadAccess.canRead`, `AskLogStore` + `ASK_LOCK`, `ANSWER_STEP` (step kind `ask`),
  `AnswerOutputSchema`, `AnswerRunner`, log events.
- `switch.ts`: on only with `DeployConfig.ask` present *and* `answer` in the locked pack's agents
  (X-3); malformed `DeployConfig.ask` throws `AskConfigError` "ask: ..." (X-4); `servedActions`
  drops `ask` while off (X-1).
- `paths.ts`: mount allowlist `AGENTS.md` (any depth) and root `context/**.md`; refuses deny,
  forbidden classes, their case/Unicode folds, dot/skills/agents/vendor folders, hidden code points.
- `mount.ts`: control repo always; app repos only after `canRead` is exactly `true`; reads the
  forge's default-branch head from the service's mirror with `ls-tree`/`cat-file` (plumbing only);
  regular blobs only; any forge or git failure refuses the whole ask. `mountTar` = what the sandbox
  gets (`control/…`, `apps/<app>/…`).
- `quotes.ts`: strict output parse; per claim: mounted scope, exact commit, mounted path, quote
  strength, byte-exact `includes`; dedupe; then `behind`, `overdue`, `mask` on quote and path.
- `frontmatter.ts`, `behind.ts`: `stale_after` (unreadable = overdue), `source`; commits behind via
  `rev-list --count` with literal pathspecs.
- `handler.ts` (`createAsk`): switch → member → input → hidden text → cheap count → mount → locked
  admit (masked question) → run → check → reply; cited paths to the log; `expire()` for the tick.
- `pg-store.ts` + `migrations/…_ask.sql`: count-and-insert under a per-person advisory lock;
  one-way trigger; column-level grant; cascade on `person_ids`. No driver import in shipped code.
- `pack/`: drafts of `agents/answer.md` and `skills/answer/SKILL.md` for `packs/core`.

## Tests (`pnpm --filter @asf/ask test`; with dev-pg: 128)
- E-ASK-a (two checked quotes, behind 3, one overdue), E-ASK-b (no payroll access: the tar holds
  none of it, a true payroll quote is dropped; grant and revoke act at once).
- inv-ASK-1: tar of the mount equals the expected set; ten canaries absent; factory branch, symlink.
- inv-ASK-2: nine drop cases (invented, wrong path, code, denied, forbidden, `..`, folded, weak),
  stale/invented commit, unknown scope, mixed answer, schema-breaking output = `answer-failed`.
- inv-ASK-3: token in question masked in log and run input; token in a certified file masked in
  the reply.
- inv-ASK-4: 21st refused before any forge call; per person; 30 concurrent → 20; forge down
  (access or reads) → refused, no run, not counted; 30-day expiry; store contract on memory and
  Postgres (+ a lockless store fails it).
- inv-ASK-5: external agent/non-member/unlinked → same refusal, zero forge/store/run calls;
  injected question reaches the run as data only; nothing published; hidden text; input bounds.
- X-1/X-3/X-4: switch table, served list, malformed config.

## Checks run
`npx tsc -b packages/ask`, `npx biome check packages/ask`, `pnpm depcruise` (no violations),
`scripts/dev-pg.sh run -- pnpm --filter @asf/ask test` (green; Postgres stopped and removed).
No third-party production dependency added (`zod`, `@asf/api`, `@asf/seams`); dev: `pg`,
`@types/pg`, `@asf/store`.

## Not done here (wiring)
Doors, `wiring.ts`, the real `AnswerRunner` on the executor, raise from an `ask` step (open
question B7 in the request), e2e X-1 snapshots, live spike ASK-S1.
