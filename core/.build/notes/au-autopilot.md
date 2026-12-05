# AU-16: autopilot (agent H)

Plan: `docs/poc/plan-autonomy.md` §1a, §3 "Autopilot", §4. Guide: `docs/getting-started/07-optional-modules.md` (fenced `AU-16`).

## Switch

`spec.autopilot: true` in the factory's local policy (`.factory/policies/local.yaml`). A pack policy can never set it (refused in a pack repo, dropped from a listed pack policy). Absent or `false`: nothing changes (X-1). The finer switches work on their own as well: `autoAccept[].kinds`, `autoAccept[].maxRisk` and `policy.spec.autoMergeMaxRisk`.

## Built

- **Classification** (`api/src/autopilot.ts`, leaf vocabulary in `api/src/risk.ts`). It is offered only while `classificationOn(policy)` is true (the preset, a rule filter, or `autoMergeMaxRisk`). The executor then adds the required `kind` and `risk` to triage's `--json-schema` (`withClassification`). Off, the schema is unchanged. Triage splits the pair off before the strict draft validation (`splitClassification`) and stores it on the brief body, so the hash covers it (`ClassifiedDraftSchema`). The store logs `brief.classified` {kind, modelRisk, floor, risk, classes}. When the classification is offered but invalid, the draft is kept unclassified and the log has `intake.triage.unclassified`.
- **Effective risk** (`effectiveRisk`, `riskFloor`) is max(model risk, floor). Brief words or changed paths in auth, payments, data/migrations, secrets/crypto or infra/deploy, or in a policy area with `maxTier: full-review`, set the floor to high. `feature` sets it to medium. The floor never lowers a risk. An unclassified brief has risk null, which is never within a limit.
- **Rule filters**: `matchAutoAcceptRule` skips a rule when the brief's kind is not in its `kinds`, or its risk is above `maxRisk`. Without filters a rule behaves as in AU-1.
- **Preset**: `expandAutopilot` runs in spec `treePolicy` before combine. An explicit setting always wins. Explain shows `policy.autopilot.expanded/explicit/missing`, and each expanded value's origin is the `autopilot:` line. `agentReviewedProblems` accepts the preset as supplying `reviewAgent`.
- **Merge gate** (`service/src/autopilot/merge-gate.ts`, called from `review/auto-merge.ts`). Above `autoMergeMaxRisk`, `tryAutoMerge` refuses with the new refusal code `risk` (added to `AUTO_MERGE_REFUSALS`). An exact `/approve` lifts it when written on the PR conversation or the item's issue by the owner's forge ID or a person currently at Ship level, at or after the head's `publish.done` row. A new head makes older approvals stale. The App, bots and other Apps never count. The approval is logged once as `merge.approval`.
- **Display**: the line `- Risk:` in the review brief, with a hint to `/approve`. The picked-up issue comment says either "low risk: starts on its own" or "needs one approval `/accept`". The review-wait comment says "needs one approval to ship ... `/approve`". `factory status` shows the risk and approval lines. `factory explain --would-accept app:route:requester[:kind:risk]`.
- Triage guidance for kind and risk lives in the offered `--json-schema` property descriptions (`KIND_GUIDE`, `RISK_GUIDE`). It does not live in the core triage skill, so the skill and its kit text stay v0.8's (X-1).
- Brief body: the served `BriefBodySchema` and `BriefViewSchema` are unchanged. The store keeps `StoredBriefBodySchema` (served body + optional `kind`/`risk`; `BriefBody` type), and `status`'s `briefView` leaves both fields out.
- No migration. The slot `20261209000000012_autopilot.sql` is unused: approvals are read from the forge on each attempt and audited in the log.

## Tests

- `api/src/autopilot.test.ts` (35): served vs stored brief body, guidance in the offered schema, the floor for each sensitive class (by path and by word), area, feature → medium, never lowered, unclassified → null, schema extension and split, rule kinds/maxRisk (absent = AU-1, unclassified never matches), `/approve` checks (owner, Ship, Build, non-member, bot/App, non-exact body, stale head, unknown head), the expansion snapshot, explicit settings winning, off unchanged, and the preset rule taking low risk only.
- `spec/src/autopilot.test.ts` (10): X-1 (absent or false), the expansion through the loader, explicit settings winning, the tier mode, invalid values refused, pack refusals, combine, explain origins, subset rows.
- `service/src/autopilot/autopilot.test.ts` (22, of which 5 use pg): the service-side floor at accept, `classifiedDraft`, `headSinceOf`, `withRiskRefusal`, `riskGate` on stubs, the update texts, triage on the store (X-1 plain, classified + `brief.classified`, invalid kept unclassified, an X-1 `kind` field failing as an extra field does today), and the preset accepting low risk while leaving high risk.
- `service/src/review/risk-gate.test.ts` (7, pg): low risk merges; high risk is refused `risk`, then the owner's `/approve` merges it; feature/low waits; unclassified waits; a non-member, bot or App approval is ignored; a stale approval is ignored; the switch absent merges as before.
- `cli/src/autopilot.test.ts` (6): the would-accept tail, filters read from rows, risk lines.
- "High risk waits twice": the preset rule refuses high risk at accept (api, service pg), and the merge gate holds until `/approve` (risk-gate pg).

## Open calls (safe defaults built)

1. The preset's rules use `expires: 9999-12-31`. They last as long as `autopilot` is on, and AU-1's expiry check still applies.
2. Medium risk waits at both ends, the same as high (the owner's words: "maintenance, bugfix, small features ship"). Set `autoMergeMaxRisk: medium` or an explicit rule to relax this.
3. The preset does not invent `mergeTiers.autoMerge` paths/maxLines or `apps.<app>.reviews: optional`. Explain lists them as missing, and without them nothing merges by itself.
4. Schedules: the preset only adds the app triggers. The `service.yaml` half (depWatch scanner digest, cron lines, hook source) is reported in `missing`, because explain never reads `service.yaml`. The service never refuses to start.
5. `/approve` lifts only the `risk` refusal on the auto-merge path. A normal GitHub approval is unchanged, because a person merges.
6. AU-5's `acceptedByOwnerOrRule` counts only `acceptedBy === owner`. Rule accepts record the owner, so preset-accepted items do auto-merge. A Build/Ship member's `/accept` on the tracker is still refused `not-accepted` at auto-merge (C's call). Guide 07's AU-5 "Not built" line about rule accepts looks stale; I left it to C.
7. Slack: there is no reusable interactive-button path (only chat-team text), so there is no approve button. Noted in the guide.
8. False-positive sensitive matches only raise the risk, which costs one approval.

## X-1

`e2e/src/x1-default-install.test.ts` already fails at the merge base (5d1d665): `fix` kit text, and the output digests of `digest`, `getStepInput`, `needsYou` and `status`, from AU-3..6/AU-12/AU-17. I measured this by removing my additions. AU-16 adds no field to any served schema and leaves the core triage kit text unchanged. Its only served change is enum growth: log events `brief.classified` and `merge.approval`, and auto-merge refusal `risk`, which change the `digest` and `status` output digests again. This is the catalogue-growth category the test's header describes. The snapshot needs re-recording at integration, once for all of the AU work. I did not re-record it.

## Gate

- `pnpm run check` (build, biome, depcruise, licence gate) passes. no depcruise cycles once `api/src/risk.ts` was split out.
- Full vitest run under `scripts/dev-pg.sh run -- pnpm test`: 10870 passed, 10 failed, 41 skipped (618 files).
  - 8 of the failures were 5 s timeouts and EADDRINUSE errors. I had run the seat e2e at the same time, so the two competed for load and ports. Rerun alone, all 8 pass (launcher start, seat-box harness-host, e2e at/az/cn/cq/cv/dp).
  - The other 2 are the X-1 snapshot (see above).
- Seat e2e (`ASF_E2E_ROUTE=seat`, `@asf/e2e`): 53 passed, 2 failed (the X-1 snapshot), 153 skipped.
- Kit tests (`node --test '../packs/kit/test/*.test.mjs'`): 118 passed, 2 skipped.
- New AU-16 tests: api 35, spec 10, service 22 + 7, cli 6. All pass.
