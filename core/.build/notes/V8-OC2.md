# V8-OC2: decision 59, record-only budgets

Decision 59 (Round 11): clients bring their own keys; the factory records calls, tokens and dollars
(dollars only where a price row is given) per run and UTC month; caps and the 80%/100% rules warn and
report, never stop, hold or refuse; the provider's spend limit is the hard stop.

## What changed

- **One constant**: `service/src/budget/enforce.ts` `BUDGET_ENFORCE = false` (plus
  `PREFLIGHT_ALWAYS_REFUSES = ['route-unknown']`). `BudgetOptions.enforce` defaults to it; wiring
  never sets it; the v0.7 tests of the kept path pass `enforce: true` (`enforced()` in
  `budget/testing/world.ts`).
- **Budget** (`budget.ts`): `mayStart` always `ok`; `preflight()` refuses only `route-unknown`; the
  rest are `warnings()` and "Needs you" lines (`… (recorded, not enforced)`); `warnPreflight()` logs
  `budget.warning {kind: 'preflight', rule}` at start (`startBudget`) and on each sweep when the set
  changes; notices still go out (day/p80/p100) and each is also `budget.warning {kind}`;
  `SentNotice.enforced`; the sweep releases every held run (resume order kept).
- **Ledger** (`ledger.ts`): caps (`run-cap`, `call-cap`) are `budget.warning` once per step (at admit,
  and at close for a last call over the cap), the call is admitted; `open-calls` not applied.
  Facts with no cap are allowed. Usage mode with no price table records at $0.
- **Pricing** (`price.ts` `recordCallPrice`/`recordUnrecordedPrice`): no table → $0 unpriced; own row
  → `priceCall`; a model with no own row → $0 unpriced (not the highest row); lost count → api's
  `maxCallUsd` estimate when the table has rows.
- **Spec**: `prices`/`monthlyBudgetUsd` optional with `plan: api`; a tier with no price row is a
  `report-only` notice (`model-map.tier-unpriced` in the text). `maxBudgetUsd` and its ceiling stay
  required (not asked to change). Schema descriptions and subset reasons reworded.
- **Proxy**: no code change needed (it relays the meter; the service meter answers no cap refusal);
  comments, plus a test that a record-only meter forwards every call.
- **CLI/Slack**: `over the cap: recorded, not enforced`; 80%/100% text "reported only; work goes on";
  config line `budget record-only: …`; "under the monthly figure again"; reason `budget` note now
  names the provider limit.
- **e2e**: (bj) caps reported, run goes on; (bk) background triage starts at 81%; (bl) accepted run
  starts at 100%, no hold; (bq) warning at start, work starts, plus a `plan: api` with no prices or
  month case. `modelsYaml` takes `price: null`, `monthlyBudgetUsd: null`.
- **Docs**: plan-v0.7 decision-59 note; README §9 (intro, 9.3 to 9.7, exit-check lines).

## Kept (security, not budget)

Key only at the proxy; exact host/method/path; server-tool/remote-MCP/priced-beta guard; subscription
token refusal; key-file checks; lease; drift ends the step; 401/402/403/404 classes requeue (a
spend-limit answer still holds the run in the budget queue until the next sweep); harness digest; an
admission that cannot be written, or a meter the proxy cannot reach, still refuses the call.

## Checks

`tsc -b` whole tree clean; depcruise clean; Biome clean on my files. Tests green: service budget,
wiring, observe, apply, main, loop (DB); spec, cli, slack, proxy, route-key; e2e (bj)–(bq), (bm),
(b), (aq) on the key route and with `ASF_E2E_ROUTE=seat` ((aq) once failed a seconds-rounding line).

## Not mine, seen

- `service/src/run` DB tests: one failure parked on `waitKind: level` (decision 60 work in progress,
  `run/level.ts`, V8-OC1); intake tests failed `level-unreadable` mid-run for the same reason.
- `service/src/wiring.ts` Biome organizeImports: the new `./account.js` import (V8-OC1).
