# Request ahead-v1x-ask: contracts and wiring for module ASK (plan-v1.x §4 "ASK", wave 1)

From the build-ahead package `core/packages/ask` (`@asf/ask`). Everything below is defined and
tested there in `src/proposed-contract.ts`; the contracts agent moves it, the wiring agent wires
it. Nothing here changes what a v0.8 install serves while `DeployConfig.ask` is absent (inv-X-1).

## A. Contracts agent (`api`, `seams`, `store`, migrations, dependency-cruiser)

1. **`api/actions.ts`: the `ask` action.** Move `AskInputSchema`, `AskClaimSchema`,
   `ClaimScopeSchema`, `AskReplySchema` and `ASK_LIMITS` to `api` (new file `api/src/ask.ts`,
   exported from the index), then add to `ACTIONS`:
   ```ts
   ask: action({
     name: 'ask',
     summary: 'Ask certified context a question: checked quotes, or not found',
     input: AskInputSchema,
     output: AskReplySchema,
     doors: ALL_DOORS,
     path: '/v1/ask',
     mcpTool: 'ask',
     // Read-only for the factory, but it spends one of the person's 20 a day: no blind retry.
     mutates: true,
   }),
   ```
   The static catalogue grows; the served one does not while off (X-1, item C3).
   Choice to confirm: the reply adds `scope` (`control` | `apps/<app>`) to the card's
   `{quote, path, commit, behind, overdue}`, since a path alone is ambiguous across repos.
2. **`api`: refusal rules** `ASK_REFUSALS` = `not-enabled`, `not-member`, `hidden-text`,
   `cap-per-day`, `forge-unavailable`, `mount-too-large`, `answer-failed`, with the ApiError codes
   and fixed messages in `ask/src/handler.ts` (`REFUSAL_CODES`, `REFUSAL_MESSAGES`). No message
   names a repo, path, count or question text.
3. **`api/config.ts`: `DeployConfig.ask?: DeployAskConfig`** where `DeployAskConfigSchema =
   z.object({}).strict()`. Absent is off; `{}` is on; anything else fails start-up with
   `ask: DeployConfig.ask is invalid (...)` (`parseDeployAsk`, inv-X-4). No tunable: the cap is
   built in.
4. **`api/steps.ts` + `harness.ts`: step kind `ask`** (not `answer`: v0.3's `answer` action
   exists). `STEP_KINDS` gains `ask`; `STEP_OUTPUT_SCHEMAS.ask = AnswerOutputSchema`;
   `STEP_TOOLS.ask = { tools: ['Read','Grep','Glob'], allowedTools: ['Read','Grep','Glob',
   GET_STEP_INPUT_TOOL_ID, RAISE_TOOL_ID], mcp: true, maxTurns: 12 }`; `STEP_LIMITS.askTurns =
   12`, `askTimeoutSeconds = 180`; `RAISE_STEP_KINDS` gains `ask` (the one action tool, ASK-5);
   `STEP_WRITE_SCOPE.ask = []` (writes nothing). Step input = `AnswerStepInput {question (masked),
   scopes[{scope, commit}]}`. Sandbox egress for the step is `none` beyond the model route.
5. **`api/events.ts`: `LOG_EVENTS`** gains `ask.answered {claims, dropped, repos}` and
   `ask.refused {rule}` (numbers and codes only; schemas in `AskEventSchemas`).
6. **`seams` Forge: `canRead(r: Repo, user: {login, id}): Promise<boolean>`** (spike ASK-S1).
   GitHub: `GET /repos/{o}/{r}/collaborators/{login}/permission`; true only for `read`, `triage`,
   `write`, `maintain`, `admin` *and* the returned `user.id === user.id`; throws `ForgeError`
   (`unavailable`) on anything else the forge cannot answer. Never cached. `FakeForge` gains
   `allowRead(repo, userId)` and a way to make it throw; `forgeContract` gains: unknown user →
   false, granted → true, revoked → false at once, outage → throws. (`@asf/ask/testing`'s
   `AccessForge` shows the shape.) Spike ASK-S1 must also record the rate cost: one call per app
   repo per ask, at most 20 asks per person a day.
7. **Migration `ask_log`**: move `packages/ask/migrations/20261210000000000_ask.sql` to
   `packages/store/migrations/<merge date>_ask.sql` (table, two indexes, the one-way trigger,
   grants: `SELECT, INSERT, DELETE` and `UPDATE (paths)` to `asf_service`; `person` references
   `person_ids(opaque_id) ON DELETE CASCADE`). Tested in `ask/src/store.test.ts` on dev-pg after
   all store migrations.
8. **Store port `AskLogStore`** (`countSince`, `admit`, `cited`, `expire`) and `ASK_LOCK =
   {namespace: 0x41534600, key: 3}`: either move `PgAskLogStore` into `@asf/store` and the
   contract suite into `@asf/store`'s tests, or keep it in `@asf/ask` (it takes a `pg.Pool`-shaped
   object and imports no driver). Recommendation: keep it in `@asf/ask`; the module then owns its
   one table, as §3's "own package" reads.
9. **`.dependency-cruiser.cjs`**: `@asf/ask` is an in-service module built as a package, so the
   `ADAPTERS` group does not fit (it needs `@asf/api` errors and path helpers). Add:
   ```js
   const OPTIONAL_MODULES = '(ask)';
   { name: 'only-wiring-imports-optional-modules', severity: 'error',
     from: { pathNot: [`^packages/${OPTIONAL_MODULES}/`, '^packages/service/src/wiring\\.ts$', ...TEST_CODE] },
     to: { path: `^packages/${OPTIONAL_MODULES}/` } },
   { name: 'optional-modules-import-api-and-seams', severity: 'error',
     from: { path: `^packages/${OPTIONAL_MODULES}/`, pathNot: TEST_CODE },
     to: { path: FIRST_PARTY, pathNot: ['^packages/(api|seams)/', '^packages/$1/'] } },
   ```
   Alternative the plan names: move `src/*` into `service/src/ask/` unchanged (no imports change
   but the relative ones).
10. **Root manifests**: nothing to add for the default image: `@asf/ask` has no third-party
    production dependency beyond `zod` (already in the image). `pg` and `@asf/store` are dev only.
    Add `{ "path": "packages/ask" }` to `core/tsconfig.json`'s references (not edited here; the
    package builds with `tsc -b packages/ask`). `pnpm-lock.yaml` carries the new importer.

## B. Wiring agent (`wiring.ts`, doors, packs, e2e)

1. **Switch.** At start-up `askSwitch({deployAsk: deploy.ask, packAgents})` where `packAgents`
   are the locked core pack's `agents/*.md` names; a thrown `AskConfigError` stops start-up. On
   each config apply re-read the agents (removing `answer.md` turns `ask` off at once). When on,
   `await import('@asf/ask')` and `createAsk({...})`; when off, do not import it (inv-X-2) and
   answer `/v1/ask` with `askRefusal('not-enabled')` from a two-line stub in `wiring.ts`.
2. **Route.** `ACTION_OWNERS.ask = 'ask'` (a new module key). The handler maps `Caller` to
   `Asker`: CLI and MCP door callers are the owner → `{kind: 'member', personId:
   store.opaqueId(owner.id), forge: owner}`; the Slack door: a linked chat account (CHT) →
   member, else `unlinked-chat`; a registered external agent (CHT) → `external-agent`.
3. **Runner.** `AnswerRunner.run` = the existing step executor with a fresh sandbox, the mount
   tar put at the worktree root, step kind `ask`, `ANSWER_STEP` limits, the model route's egress
   only, no push, no PR, no comment; returns the parsed structured output or null.
4. **Doors.** `servedActions(catalogue, sw)` decides every door's list (inv-X-1): CLI `factory
   ask "<question>"` prints each quote with `scope/path@commit`, `behind`, `overdue`; MCP tool
   `ask`; Slack `ask` replies to the asker's DM only, never the channel (ASK-4, CHT-3).
5. **Tick.** Daily: `ask.expire()` (30-day log).
6. **Pack.** Move `packages/ask/pack/agents/answer.md` → `packs/core/agents/answer.md` and
   `packages/ask/pack/skills/answer/SKILL.md` → `packs/core/skills/answer/SKILL.md`; update the
   pack description; run the pack lint. Remove `pack` from `@asf/ask`'s `files`.
7. **Raise from an `ask` step.** `RaiseInput.app` must be a mounted scope's app (`control`
   folder → the control repo's app). Open: raise admission keys "one per run" on a run row; an
   ask has none. Recommendation: the `ask` step is run-less like triage, and the raise store
   takes the ask-log `id` as the one-per-run key (`raise.admitted` gains no field). The raise's
   quote evidence keeps `@asf/raise`'s `evaluateQuote` (verbatim at the protected head), which is
   design invariant 2's "same check".
8. **e2e.** `E-ASK-a` and `E-ASK-b` as in `ask/src/handler.test.ts`, through `/v1/ask` and the
   MCP tool; X-1 snapshot unchanged with `DeployConfig.ask` absent; `ask_log` empty then.

## C. Choices to confirm (ours)
1. The rolling 24 hours for "20 a day".
2. A quote is 12 to 1000 code points with at least 8 letters or digits; at most 10 claims.
3. Files with hidden text, over 256 KiB, not UTF-8, symlinks and gitlinks are left out of the
   mount; more than 2000 files or 16 MiB refuses the ask.
4. `AGENTS.md` under `skills/`, `agents/`, `node_modules/`, `vendor/`, `third_party/` or any
   dot folder is not context.
5. "Behind" = commits since the frontmatter `source` commit when it is an ancestor, else since
   the file's last change.
6. A question with hidden text is refused, not stripped.
