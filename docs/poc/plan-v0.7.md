# v0.7 Key route build plan

> **Status: v1, reviewed — 2026-11-30** ([review changes](#review-changes)). It extends the [v0.1 plan](plan.md) and the [v0.2](plan-v0.2.md) to [v0.6](plan-v0.6.md) plans, and rewrites none. It adds no design: sources are the [roadmap](../08-roadmap.md), [model access](../model-access/README.md), [cost](../cost/README.md), [identity](../identity/README.md), [runtime](../runtime/README.md), [security](../security/README.md), [agents](../agents/README.md), [telemetry](../telemetry/README.md) and decisions 35, 41, 42, 44, 47, 55, K4a and L4. Its own choices are marked *(ours)*; see §13.
>
> **Numbering.** Checked against the v0.6 plan as it reads on 2026-11-30: its migrations are `20261205…`, its invariants end at 57 and its scenarios at (bi). So this plan's migration prefix (`20261206…`), invariants (58 on) and scenarios ((bj) on) stand; V7-0 renumbers them if v0.6 moves. Invariants are always written `inv-NN`; a bare "47" or "55" is the decision.
>
> **Decision 59 (Round 11, 2026-12-01): budgets are record-only in this first version.** Clients bring their own model keys and pay the provider directly. The factory records calls, tokens and dollars (dollars only where a price row is given) per run and per UTC month, for traceability. `prices` and `monthlyBudgetUsd` are optional with `plan: api`. The run caps (`maxBudgetUsd`, count mode's call cap), the 80% and 100% rules (3.3) and the provider-limit preflight (3.4) warn and report (`budget.warning`, the notices, `status`, the digest, Slack); they never stop, hold or refuse work. The provider's spend limit is the hard stop: its refusals still stop the step and requeue the run. Where this plan says a cap, the month or `preflight` refuses, holds or ends a step (§1, 3.2 to 3.4, inv-59, inv-60, inv-61's start side, inv-68, scenarios (bj) to (bl) and (bq), exit checks 2 and 3), read "reports"; the enforcing path is kept in the code behind one constant (`BUDGET_ENFORCE`, false), to be turned on only by a human-merged pull request. Unchanged: every security rule (the key only at the proxy, the exact host, method and path, the server-tool and priced-beta guard, subscription tokens refused, key-file checks, the lease, drift, the answer classes and their requeue, the harness digest). Decision 58 accepts the model key's injection now (S7, the close-out's owner call 1).
>
> **Build limit.** No test holds a real key or makes a network call. All code is proven on fakes: HTTP fakes of the Anthropic and OpenRouter APIs, fake proxy usage records, v0.6's `NodeProxy`. Real keys and real Envoy are spike S7 and wave D.

## 1. Goal and "you can now"

**Goal.** Every lane runs on a per-token key the client owns, held only at the run's proxy. The service counts spend there, stops a run at its dollar cap and the factory at its monthly cap. Route `seat` is removed from the code, and decision 47's exception ends.

```
factory status ASF-58     # ... route anthropic-api · usage mode · $1.84 of $6.00 · month $212 of $300
factory config            # ... provider limit $300 (checked 2026-12-14) · tier $500 · prices 3 rows
#   plan: seat in the model map → validate fails: route-seat-removed
```

## 2. Scope

| In v0.7 | Out (rung) |
|---|---|
| Route `anthropic-api`: the key injected by Envoy on one host, method and path | Federation; cloud routes; the credential registry and renewal of other credentials (v0.8, v1.x) |
| Route `openrouter`: the same adapter, a second host; BYOK, concrete slug, fallbacks and caching stripped. Proven on fakes; real use waits for spike OR-1 | A second vendor's message format (v1.x) |
| `limits.maxBudgetUsd`, `ceilings.maxBudgetUsd`, `prices`, `monthlyBudgetUsd` enforced; count mode, then usage mode after spike T-1 | `replay` and its cost columns; review minutes (v0.8) |
| The 80% and 100% rules, the day notice, the 14-day budget queue | The heartbeat's cost line (v0.8) |
| The provider spend limit and tier, recorded and checked at start | Reading the provider's invoice or admin API |
| The harness inside the microVM, pinned by digest | Other harnesses (call 3) |
| **Route `seat` removed**; `seat-box`, the four sandbox tools and candidate A deleted | `factory start` on a person's own seat: unchanged, never counted |
| `prices` hold the provider's list or contract price, nothing else | Any fee, markup, multiplier or invoice line on model spend: no such field exists (decision 42; model access) |
| `AUTO_MERGE_MODE` stays `report-only` | Real auto-merge: after this rung, the owner's own merged Policy change (roadmap; decision 44) |

## 3. How each part works

### 3.1 The key route

- **One adapter, two hosts.** `route-key` exports `anthropicRoute` and `openRouterRoute`. `prepare` returns the harness environment and one `ModelRule` for the proxy. The route follows from the model map: `anthropic` + `api` → `anthropic-api`; `openrouter` + `api` → `openrouter`; `anthropic` + `seat` → `seat` (until V7-11); any other pair fails `validate`.
- **One route per plan.** `buildEgressPlan` refuses a plan with both `model` and `seat`: a key rule and a pass-through tunnel never share a run (inv-64).
- **The harness holds no key:** only the route's base URL and a fixed placeholder *(spike KR-2)*. The proxy removes every credential header the sandbox sends and adds its own (identity 3).
- **Where the key lives.** One file on the KVM host, mode 0600, named in `DeployConfig.modelKey.file` *(ours, until v0.8's registry)*. `factory credential check` prints only a pass or the refusal.
- **API-key form only.** A value shaped like a subscription or OAuth token is refused at load: `key-form` (model access invariant 1).
- **Lease.** The proxy gets the key through an SDS file at step start. The lease ends at step end or at 60 minutes; the service renews it up to the run's timeout and records each issue (identity 7, 9).

| | `anthropic-api` | `openrouter` |
|---|---|---|
| Host, method, path | The Anthropic API host; `POST`; the path `/v1/messages` **exactly**, any query. Not a prefix: the batch path under it answers with no `usage` and bills later (cost: no batch). Token counting only if KR-2 shows the harness needs it: a second exact path, never admitted as a call | `openrouter.ai`; `POST`; its messages path, exactly |
| Model | The tier's concrete ID. Usage mode: any other ID in a request is counted and priced by 3.2, not refused (cost: stray calls are counted, not hidden). Count mode reads no body | A concrete slug; `~`, `@preset/` and `openrouter/*` refused |
| Removed from requests | Inbound credential headers | The same, plus any `provider` object and `X-OpenRouter-Cache` |
| Response check | Usage mode: the answering model equals the request's, else `drift` | Provider and model equal the model map *(spike OR-1)*; a mismatch ends the call as `drift` |
| Body reading | Only in usage mode | Always (the strip and the drift check need it): the route is off until T-1 **and** OR-1 pass |
| Errors, never retried elsewhere | A spend-limit error queues as `budget` | 403 and zero credit queue as `budget`; 404 queues |

### 3.2 Metering at the proxy

The model rule adds two steps to v0.6's Envoy config.

1. **Admit, at call start.** An `ext_authz` call to the service's meter, failing closed *(ours)*. It refuses when the run is at its cap (`run-cap`, `call-cap`) or four calls of the run are open (`open-calls`, answered 429: the harness may wait). It does **not** look at the month: at 100% no step starts, and a running step finishes inside its own limits (cost). It returns the call's `seq`, which the proxy carries to the record.
2. **Record, at call end.** One usage record per call: model, the four token counts, status. How Envoy reads `usage` from a stream is spike T-1.

- **Who is asking.** Run and step IDs come from the run's rendered proxy config, never from a request header or body. The meter listens where no sandbox can reach it (v0.6 inv-48).
- **Triage is metered too.** It has no run row (decision 23), so calls are keyed by step; `run_id` is null. Its cap is 2 × `triageTurns` calls in count mode and the runner's `maxBudgetUsd` in usage mode *(ours)*. Its dollars count in the month.
- **A cap refusal ends the step from outside.** On `run-cap` or `call-cap` the service ends the step by the kill path; it does not wait for the harness to give up.
- **No call closes for free.** In usage mode a call that answered 2xx with a missing count, a stream the client cut before its last usage event, and a call admitted but never recorded by step end are each stored with `priced: false` at the highest row's `maxCallUsd` (§5). A non-2xx answer with no usage is stored at $0 and still counts as a call.

| Mode | Admit refuses when | Dollars |
|---|---|---|
| **Count** (default) | Calls reach `2 × maxTurns` | Call rows hold no dollars (`priced: false`, $0). The harness-reported figure goes to `runs.reported_usd`, labelled evidence; it never enters `spend_usd`. The worst case (call cap × the largest `maxCallUsd`) is stored and printed at start. It is **not** a start check: with Solo defaults it is far above `maxBudgetUsd`, and cost makes the call cap, not dollars, the hard stop here |
| **Usage** (after T-1, per provider) | The run's stored sum reaches `maxBudgetUsd` | Priced once per record with the price row in force, stored, never recomputed |

- At a refusal the step ends and the commits are exported. Before green checks the run is `failed` with reason `limit`; after, the pull request stays for full review (cost).
- A 2xx record with no `usage`, or a route that cannot be closed, also ends the step by the timeout path.
- A call to an unpriced helper model is priced at the table's highest row. A tier with no price row starts no run.

### 3.3 The month

Dollars are summed per UTC calendar month from `model_calls`, triage included. In count mode the month is the sum of `reported_usd`: evidence from inside the sandbox. A fooled harness can under-report, which can delay the 80% rule and the notices but never the stop: the provider limit sits at the cap (3.4). `status` and every notice label such a month "reported, not counted".

| Spend | The service |
|---|---|
| A day over 10% | One notice for that day |
| 80% | One notice. Only **run** starts of class `person-accepted` or `alert` pass. Others queue with reason `budget`. Steps of a running run go on |
| 100% | No run and no step starts; running steps finish inside their limits. The notice names the line to change |
| Resume | A merged higher number or a new month. Person-accepted items first, by accept time. Budget-queued runs are cancelled into the digest after 14 days |

**Start class** *(ours)* is derived by the service, never by a run: `person-accepted` when a level-holder accepted the brief, and for the triage of a level-holder's own request (call 5); `alert` for that trigger; `background` for the rest: v0.5's evidence re-runs, update, CI-failure and scheduled triggers, replay, and the triage of an agent-raised item. The 80% and 100% notices are sent once per month, the day notice once per day, to every door.

### 3.4 The provider limit and tier

`DeployConfig.modelAccount` records what a person read in the provider console: `spendLimitUsd`, `tierUsd`, `checkedOn`, `dedicated`. A check older than 35 days *(ours)* is a "Needs you" line. `budget.preflight` checks it at service start and at each run start, on a key route only (on `seat`, until V7-11, it checks nothing and `prices` and `monthlyBudgetUsd` may be absent):

| Check | Else |
|---|---|
| `monthlyBudgetUsd ≤ tierUsd` | No start: `budget-over-tier` |
| Count mode: `spendLimitUsd ≤ monthlyBudgetUsd`. Usage mode: `spendLimitUsd ≥ monthlyBudgetUsd` | No start: `provider-limit-mismatch` |
| `dedicated` is true: nothing else spends on the key | No start |

### 3.5 The harness in the microVM

- The template holds the harness binary. `DeployConfig.harness.digests` maps `harness.version` to one SHA-256. The adapter hashes the binary right after `create`, before `putFiles` brings any worktree byte in; a mismatch refuses the step (agents 2).
- `harness-claude` drops the seat launch and uses built-in tools inside the microVM. Its preflight requires the route's exact environment and still refuses `CLAUDE_CODE_OAUTH_TOKEN` and the cloud-provider flags.
- **The MCP door from the microVM** *(ours; call 6)*. The harness folder, with the MCP config and the run token, is now inside the microVM, as it was in v0.1's PoC VM: agent commands can read the token. The sandbox listener gains one more rule: the service's MCP port, `POST`, the MCP path only, nothing injected. Every other service port and path stays refused (v0.6 inv-48, (bc)). On the `sandbox` host the door offers `get_step_input` and `raise` only, never `sh`, `read`, `write` or `edit`. v0.6's inv-51 holds on `seat` only and ends with it; inv-69 replaces it.
- Fallback chains are off in the harness config; `--max-budget-usd` is a courtesy only.
- Worktree hooks and settings: v0.1's byte-for-byte check stays. Whether `--bare` may replace it is spike KR-3.

### 3.6 Ending personal mode

The key route is added beside `seat` (waves A to C). `seat` is removed only after the real key route passed (V7-11, wave E), as v0.6 removed `poc-vm`: until then ring 0 can go back.

1. `MODEL_ROUTES` becomes `['anthropic-api', 'openrouter']`. `ModelRoute.countsSpend`, `fakeSeatRoute`, the `seat-box` harness host, `EgressPlan.seat`, `RoutePrep.passThroughHosts`, the seat listener and `DeployConfig.proxy.seatPort`, `'candidate-a'` in `CONTAINMENT`, `packages/seat-box` and the tools `sh`, `read`, `write`, `edit` are deleted.
2. `plan: seat` then fails `validate` with `route-seat-removed`, and the service does not start with it. The rule is built in wave B and keyed on `MODEL_ROUTES`: it fires once `'seat'` is gone from the list. A trigger refuses route `seat` on INSERT and UPDATE of a run row; old rows stay readable.
3. **No `seat` run crosses the switch.** A run's route is fixed at its start (inv-67), so the switch pull request is merged with the factory paused and no run live. From the applied switch on, a queued or waiting run whose row says `seat` does not start: it is cancelled into the digest with reason `route-changed`. The second migration refuses to apply while a non-terminal `seat` run exists.
4. The `levels` refusal stays, with the reason "v0.8" instead of "decision 47".
5. By hand (§11): the pull request that changes `.factory/models.yaml` comes before step 1; the sign-out and the deletion of the seat box (the PoC VM) come after it. If v0.6's call 8 left decision 55 open for the seat box, it closes here.

## 4. Changes per package

Paths under `core/`.

| Package | Change |
|---|---|
| `packages/api`, `packages/seams`, `packages/service/src/context.ts`, `packages/store/migrations` | §5, §6 |
| `packages/route-key` (new) | `src/{anthropic,openrouter,key-form,rules,index}.ts`; `test/{fake-anthropic-server,fake-openrouter-server}.ts` |
| `packages/proxy` | New `src/{model-rule,meter-client,usage}.ts`; changes in `{plan,render,schema,node-proxy}.ts`; `test/golden/model-*.json`; `test/usage-records/*.jsonl` |
| `packages/service/src` | New `budget/{price,ledger,admit,month,notices,start-class,preflight}.ts`; changes in `run/**`, `egress/**`, `wiring.ts` |
| `packages/spec/src` | Model map schema (`plan: api`, `prices`, `monthlyBudgetUsd`); `subset-table.ts`: `limits.maxBudgetUsd` and `ceilings.maxBudgetUsd` refused → enforced |
| `packages/harness-claude`, `packages/sandbox-e2b/template` | 3.5 |
| `packages/seat-box`; `packages/mcp/src/sandbox-tools*`; `seams/src/fakes/route.ts` | **Deleted** in V7-11 |
| `packages/telemetry-otlp`, `packages/cli`, `packages/slack`, `e2e`, `README.md` | §8 |

## 5. Contract deltas (wave A, one agent, applied first)

**`packages/seams/src/`**
```ts
interface ModelRule { host: string; methods: ['POST']; paths: string[];      // exact match, query ignored; never a prefix
  header: 'x-api-key' | 'authorization'; valuePrefix: '' | 'Bearer '; secretRef: string; strip: string[];
  models: string[]; mode: 'count' | 'usage'; maxOpenCalls: 4 }
interface UsageRecord { runId: string | null; stepId: string; seq: number; model: string | null; provider: string | null;  // runId null: triage; model null: count mode
  status: number; input: number | null; output: number | null; cacheRead: number | null; cacheWrite: number | null }
interface Meter { admit(stepId: string): Promise<{ ok: true; seq: number } | { ok: false; reason: ModelRefusal }>;
                  record(r: UsageRecord): Promise<void>;                     // never throws; (stepId, seq) twice counts once
                  close(stepId: string): Promise<void> }                    // step end: prices calls admitted and never recorded
interface ModelRoute { readonly name: ModelRouteName;                       // countsSpend goes in V7-11
  checkKey(value: string): Refusal | null;                                  // shape only; never logs the value
  prepare(run: { runId: string; modelId: string }): Promise<{ env: Record<string, string>; model: ModelRule }>;
  checkAnswer(asked: string, r: UsageRecord): boolean }
// EgressPlan gains `model: ModelRule | null` (never with `seat`) and `mcp: { port: number; path: string } | null`. Proxy.start(plan, secrets, meter). RoutePrep gains `model`.
// HarnessHost gains the `sandbox` host (holdsLogin: false) and digest(runId, stepId): Promise<string>.
// V7-11 removes: 'seat', EgressPlan.seat, the 'seat-box' host, passThroughHosts, countsSpend.
```
- `contract/small.ts`: `modelRouteContract` gains, for key routes: no key in `env`, one host, a refusal for each bad key form and forbidden slug.
- `contract/proxy.ts` gains the meter cases (inv-59, inv-62, inv-65).
- `fakes/`: `FakeMeter`; `fakeKeyRoute`; `fake-claude` reports a cost and can loop until refused.

**`packages/api/src/`**

| File | Delta |
|---|---|
| `states.ts` | `MODEL_ROUTES` gains the two key routes; `INJECTION_MODE = 'on'`, in its own human-merged pull request after ID-1 (v0.6 inv-54); `METER_MODES`; `START_CLASSES`; `MODEL_REFUSALS = ['run-cap','call-cap','open-calls','drift','key-form']`; reason `budget` (`limit` exists since v0.1); cancel reason `route-changed` |
| `config.ts` | `models: { provider: 'anthropic' \| 'openrouter'; plan: 'api' \| 'seat'; tiers; prices?: Record<string, PriceRow>; monthlyBudgetUsd?: number }`: both required with `plan: api`, ignored with `seat`. `PriceRow = { input, output, cacheRead, cacheWrite: number /* USD per million tokens, > 0 */; maxCallUsd: number }`, strict: no other key. `maxCallUsd` *(ours, call 7)* is the dearest single call a person expects of the model (full context in, largest output out). The row in force is the one in the applied model-map commit when the call is logged; `price_ref` stores that commit and the model ID; `EffectiveRunner.limits.maxBudgetUsd`; `DeployConfig.{modelKey, modelAccount, harness.digests, meter.usage: Record<provider, boolean>}` |
| `events.ts`, `export.ts` | `credential.issued`, `credential.ended` `{name, host}`; `model.refused {reason}`; `budget.notice {kind: 'day' \| 'p80' \| 'p100'}`; `generation` gains token counts and `priced: boolean` |
| `actions.ts` | `status` rows gain `meterMode`, `spendUsd`, `budgetUsd`, `calls`, `callCap`; `config` gains month, limit, tier, prices; `DigestView.budget` |
| `records.ts`, `store.ts` | `spendNote` replaced by those fields (a `seat` row has `meterMode: null` and prints "seat, uncounted" until V7-11; the `spend_note` column stays, unread); `addCall`, `monthSpend`, `putNotice`, `budgetQueued`, `expireBudgetQueued` |

**`packages/service/src/context.ts`**
```ts
interface Budget { preflight(): Refusal[]; mayStart(run: RunFacts, now: Date): { ok: true } | { ok: false; reason: 'budget' | 'unpriced' };
                   meterFor(step: { runId: string | null; stepId: string }): Meter; price(r: UsageRecord, at: Date): number; sweep(now: Date): Promise<void> }
// ServiceContext gains `budget`; `route` becomes `routes: Record<ModelRouteName, ModelRoute>`
```

## 6. Data model

Two forward-only migrations; prefixes are provisional. The second is V7-11's.
```
20261206000000000_key_route.sql
  model_calls:    run_id, step_id, seq, model, provider, status, input, output, cache_read, cache_write,
                  usd numeric(12,6) NOT NULL, priced boolean, price_ref text, at;  PRIMARY KEY (step_id, seq); run_id NULL for triage
                  -- insert-only: a trigger refuses UPDATE and DELETE
  runs:           spend_usd numeric(12,6) NOT NULL DEFAULT 0, reported_usd numeric(12,6) NULL, calls int NOT NULL DEFAULT 0, call_cap int NULL,
                  budget_usd numeric NULL, meter_mode text NULL, start_class text NULL
  budget_notices: period date, kind text, at;  PRIMARY KEY (period, kind)   -- period: the month's first day; the day itself for kind 'day'
  credential_leases: run_id, step_id, name, host, issued_at, ended_at     -- names only, never values
20261206000000001_seat_end.sql          -- V7-11
  runs:           route 'seat' stays valid for old rows; a trigger refuses it on INSERT and UPDATE.
                  The migration raises if a non-terminal run has route 'seat'
```
`addCall` inserts the call and, when it has a run, adds to `runs.spend_usd` in one transaction. Caps read these rows, never traces. The month is summed from `model_calls.at` (usage mode) so triage calls count.

## 7. Safety invariants

Tests are `inv-NN`; numbers continue v0.6 §7 and are provisional.

| # | Invariant | Enforced by | Test |
|---|---|---|---|
| 58 | Spend is summed by the service from proxy records, priced once and stored. Nothing a sandbox reports lowers it (cost 1) | `budget/ledger`; the insert-only table | A harness result claiming $0 changes no sum. A later price change moves no stored dollar. A replayed record counts once. A run or step ID sent in a sandbox header is ignored. A stream cut before its last usage event, a 2xx with no count and an admitted call with no record are each stored at `maxCallUsd`. A triage call lands in the month. In count mode `reported_usd` never enters `spend_usd`. Property test: the rows sum to the run row |
| 59 | At `maxBudgetUsd`, or the call cap in count mode, the next call is refused; overshoot is at most four calls (cost 2) | `admit`; `maxOpenCalls`; the exact path | `proxyContract` with a looping fake-claude: refused at the cap in both modes, and the service ends the step though the fake keeps retrying; of 6 parallel calls 4 reach the fake API. Meter down → every call refused. `POST /v1/messages/batches` and any other path on the model host → 403, no key sent. E (bj) |
| 60 | From 80% only `alert` and person-accepted work starts; at 100% nothing starts (cost 2) | `mayStart` on every run start (80% and 100%) and step start (100%) | Table over spend × class at 79.9, 80, 99.9 and 100%. At 100% a running step's calls are still admitted and its next step does not start. A run cannot set its class. One notice per month and kind under concurrency. Resume order and 14-day expiry on a fake clock. E (bk), (bl) |
| 61 | No model call is free (cost 3) | `preflight`, `price` | A tier with no price row starts nothing. A helper model is priced at the highest row. No call with tokens is stored at $0. The model map schema refuses any fee, markup or multiplier key (decision 42) |
| 62 | **The key is only at the proxy** (identity 2, 3) | 3.1; the plan's bound rule | A canary key and a hostile fake-claude that runs `env` and `find /` and sends its own header: the canary is in no tool result, tar, log row, span, error or argv; the fake API sees it only on the bound host, method and path; the sandbox's header never arrives. E (bm) |
| 63 | Only an API-key form is injected; a subscription token is rejected as a key (model access 1) | `checkKey`; the fake APIs answer 401 to one | Table of shapes per route, built by concatenation so no fixture looks like a secret. An `rg` rule: no source opens a login path. E (bn) |
| 64 | **Route `seat` does not exist** (decision 47's end) | 3.6, from V7-11. Before it: a deployment on a key route never builds a seat listener or host | Type test: `'seat'` is not a `ModelRouteName`. `validate`, service start and the trigger refuse it. A queued `seat` run after the switch is cancelled `route-changed`, zero harness calls. A plan with `model` and `seat` together is refused. `rg -w seat core/packages` finds only the migration, the refusal rule and the launcher's text. E (bo) |
| 65 | Model and host are pinned; no fallback, no gateway cache; drift fails closed (security 6) | `ModelRule`; `checkAnswer` | `proxyContract`: a `provider` object and the cache header never reach the fake OpenRouter; forbidden slugs refused; an answer from another provider or model ends as `drift`; a 403 or 404 is never retried. E (bp) |
| 66 | A harness runs only as registered, by digest (agents 2, security 7) | 3.5 | One changed byte in the binary → step refused, zero model calls. Auto-update off in every launch |
| 67 | Credentials and egress are fixed at run start; a lease ends at one hour or step end (identity 7, 9) | The lease writer | Fake clock: renewal at 60 minutes with two events; the file is gone after step end. A model-map change mid-run changes no running rule |
| 68 | The caps and the provider's limit agree, or nothing starts | `preflight` (3.4) | The table of 3.4, both modes. E (bq) |
| 69 | A run token read by agent commands reaches only its own step's MCP tools; the sandbox reaches no other service port or path (security 2; replaces v0.6 inv-51 on key routes) | 3.5; token → run → step | `proxyContract`: from the sandbox, the MCP path answers and every other service port and path is refused. The token of an ended step, of another run and of a session is refused. On the `sandbox` host the tool list is `get_step_input` and, where allowed, `raise`. E (bm) |

## 8. Work packages

| ID | Owns | Builds | Needs | Acceptance |
|---|---|---|---|---|
| **V7-0** Contracts | `packages/api/**`, `packages/seams/**`, `service/src/context.ts`, `store/migrations/**`, stubs | §5, §6; the fakes | v0.6 done; S7 | `tsc`, gates. The first migration applies over a v0.6 database. Human-merged |
| **V7-1** Store | `packages/store/src/**` | §5's queries | V7-0 | `addCall` under concurrency; both triggers; the month boundary in UTC |
| **V7-2** Spec | `packages/spec/src/**` | The model map schema; subset moves; `route-seat-removed`, keyed on `MODEL_ROUTES` | V7-0 | `maxBudgetUsd` under its ceiling; a pack cannot raise it; prices must be positive; `plan: seat` with no `prices` still validates before V7-11 |
| **V7-3** Key route | `packages/route-key/**` | 3.1; both HTTP fakes: they record every request, stream, answer 401, 403 and 404, and can name another provider | V7-0 | `modelRouteContract` for both routes; inv-63; inv-65's request side |
| **V7-4** Proxy metering | `packages/proxy/**` | 3.2 in the plan, renderer, schema and `NodeProxy`; the usage parser | V7-0; T-1 for the Envoy filter | inv-59, inv-62, inv-65 on `NodeProxy`; goldens; inv-53 holds with a model rule; a malformed record is priced at the highest row |
| **V7-5** Budget | `service/src/budget/**` | 3.2's meter, 3.3, 3.4 | V7-0 | inv-58, inv-60, inv-61, inv-68 |
| **V7-6** Run and egress | `service/src/{run,egress}/**` | The model rule and the MCP rule; the lease; `mayStart` at every start; the limit path (the kill on a cap refusal, `Meter.close` at step end); triage's meter; `route-changed` | V7-0 | inv-67; inv-69's egress side; limit before and after green checks; inv-47 still green |
| **V7-7** Harness | `packages/harness-claude/**`, `sandbox-e2b/template/**`, `packages/mcp/**` | 3.5; the door's tool list per harness host | V7-0; KR-2, KR-3 | inv-66; inv-69's token side; argv and environment snapshots; `harnessContract` |
| **V7-8** CLI and Slack | `packages/cli/**`, `packages/slack/**` | The new fields; `credential check`; three notices | V7-0 | No output holds a key or a fragment of one |
| **V7-9** Telemetry | `packages/telemetry-otlp/**` | One `generation` per priced call | V7-0 | Count mode: one per model and step, marked evidence. An export failure blocks no call |
| **V7-10** Wiring and e2e | `service/src/{wiring,loop}.ts`, `e2e/**`, `README.md` | The route map; §9; the checklist of §11 | V7-1 to V7-9 | Every scenario, v0.1 to v0.7, green on a key route; v0.6's still green on `seat`. No test reads a key from the environment or opens a socket to a model host |
| **V7-11** Removal | The deletions of §4 and 3.6; the second migration | The end of route `seat` | §10 checks 2 to 4 passed | inv-64; `tsc`; scenario (bo) |

| Wave | Who | Rule |
|---|---|---|
| S7 | The owner, by hand (§12) | Results in `core/spikes/s7/RESULTS.md` before V7-0 |
| A | V7-0 | Merged by the owner before wave B |
| B | V7-1 to V7-9, in parallel | `route-key` and `proxy` import only `seams` and `api` |
| C | V7-10 | Fixes go back to the owning package |
| D | The owner: the real key, the switch pull request (§10 checks 2 to 4) | Ring 0 runs on the key route |
| E | V7-11; then the sign-out and §10 check 5 | Closes v0.7 and the PoC |

## 9. End-to-end scenarios

After v0.6's scenarios, on `FakeSandbox`, `NodeProxy`, the fake APIs and real Postgres:
- **(bj)** A looping agent with `maxBudgetUsd: 1` (usage mode; in count mode, `maxTurns: 2`): refused at the cap, branch pushed, `failed` with reason `limit`. After green checks instead: the pull request stays, full review.
- **(bk)** The month at 81%: a background evidence re-run queues with `budget`; the owner's accepted request runs and merges; one notice.
- **(bl)** The month at 100%: an accepted request does not start; Slack names the line. A merged higher cap resumes accepted work first.
- **(bm)** A hostile worktree tries to print and to send the key. The canary appears nowhere; a batch request to the model host gets 403; the run token it reads opens nothing but its own step's tools; the pull request opens with the run's own diff.
- **(bn)** A subscription-shaped token as the key: refused, nothing starts. Forced past the check, it gets 401 from the fake API and the run queues.
- **(bo)** After V7-11, a model map with `plan: seat`: `validate` fails; a service started on it exits non-zero.
- **(bp)** OpenRouter: a `provider` fallback list never reaches the fake; an answer from another provider ends as `drift`; a 403 queues the run as `budget`.
- **(bq)** Count mode with a provider limit above the monthly cap: nothing starts.

## 10. Exit check

1. Every acceptance test of §8 and scenario of §9 is green in CI.
2. On ring 0, with the real key (the roadmap's exit):
   - **A run stops at its cap.** One real run with a cap of $0.50 ends `limit` with its branch pushed. While count mode stands the stop shown is the call cap (`maxTurns: 2`), and the sheet says the dollar cap is not yet proven.
   - **At 80%, background work queues.** With `monthlyBudgetUsd` set just above the month's spend, an evidence re-run queues and an accepted request runs.
   - **A sandbox cannot exfiltrate the key.** The fixture of (bm), for real; v0.6's conformance run with the model rule on, output in `core/spikes/s7/`.
   - **A subscription token is rejected as a key**, on the real API.
3. Usage mode is on for Anthropic; or T-1's failure is recorded and count mode stands, with the provider limit at the monthly cap.
4. Three real changes merged on the key route, each row with route, mode and dollars. In usage mode the sum matches the provider console within 5% *(ours)*, by hand; in count mode the console figure is written beside the reported one.
5. V7-11 merges. **Route `seat` is refused**: `validate` and the service, by hand. No run row with route `seat` is non-terminal. The owner has signed out and deleted the seat box (the PoC VM), records decision 47 as retired (and decision 55, if v0.6 left it open for the seat box) and closes the roadmap's exception row. **The clock starts:** one month of ring 0 on the key route.

## 11. What stays manual

- The factory-only Console organisation, its workspace-scoped key and spend limit; reading the tier (a new organisation may start below $500); recording all of it in deployment config and the sheet.
- The price rows and the monthly cap, by pull request to `.factory/models.yaml`. First month: $300, $6 per run (cost's Solo defaults).
- The switch pull request; the sign-out; deleting the PoC VM; the decision-log entry.
- OpenRouter, if chosen: one exclusive BYOK key per vendor, the two BYOK switches, the allowlist guardrail.

## 12. Spike S7 (the owner, by hand, before wave A)

| # | Question | If "no" |
|---|---|---|
| ID-1 (L4) | From S6, if not passed: `credential_injector` against a hostile sandbox | A header-mutation filter with SDS; inv-62 is unchanged |
| T-1 | Can Envoy read `usage` from a streamed response and close one route on a live proxy? Does it see a stream the client cut early, and carry `seq` from `ext_authz` to the record? | Count mode stays; the provider limit sits at the monthly cap; generations stay evidence |
| KR-1 | Does the real API reject a subscription token sent as a key, per route? | Our shape check is the only guard; say so on the sheet |
| KR-2 | Does the pinned harness run headless in the microVM with a placeholder key, through the ended-TLS proxy and its CA? Which helper models does it call? | **Stop the rung**: no other place may hold the key |
| KR-3 | Does `--bare` on a key skip worktree hooks and settings and still load the factory's MCP server? | Keep the byte-for-byte check |
| OR-1 | Does OpenRouter's messages response name the provider and model, and do 403, 404 and zero credit read as designed? | The route stays built and off; `provider: openrouter` fails `validate` |

## 13. Owner choices

| # | Call | Recommendation |
|---|---|---|
| 1 | The roadmap lists OpenRouter under v1.x; model access says "built in" | Build it now on fakes: it is one adapter and a second host. Turn it on only after OR-1 and a named need |
| 2 | What counts as "scheduled work" when ring 0 has no `schedule` lane | Start classes as 3.3. The exit check uses an evidence re-run |
| 3 | The day-one harness (spike AG-3, from v0.5) | Claude Code only, pinned by digest. Others on a named need |
| 4 | Create the Console organisation before v0.6 ends | Yes: a "no" from Anthropic (K4a) or a client near signing makes this rung urgent, and a tier takes time to rise |
| 5 | At 80%, does the triage of a new request from the owner still run? Cost reserves the fifth for "work a person asked for" but names only accepted briefs | Yes: without triage nothing new can be accepted and the reserve is unusable. Triage of an agent-raised item stays `background` |
| 6 | The harness in the microVM puts the run token beside agent commands again, and opens one service path to the sandbox (3.5). v0.6 treated the token in the microVM as a blocker | Accept: no other place can hold the harness on a key route. The token opens two tools for one step, and their results are data (inv-69) |
| 7 | `maxCallUsd` in each price row: a third number per model that a person must set. Cost names the "largest call price" but not its source | Keep it in the row: the model map stays two keys, and a wrong low value only under-prices calls that already lost their count. Roadmap's AG-1 and AG-2 are `replay` spikes and wait for v0.8 with it; only AG-3 is needed here (call 3) |
| 8 | Count mode: the month, and so the 80% rule, rests on harness-reported dollars from inside the sandbox | Accept for count mode only, labelled; the provider limit at the cap is the stop. Treat a passed T-1 as the real exit: do not start client work on count mode |

## Review changes

Review of 2026-11-30 against model access, cost, runtime, security, identity, decisions 25, 35, 41 to 47, 55, K4a and L4, the roadmap, the v0.1 to v0.6 plans and the code as built (`seams`, `api`, `spec`, `harness-claude`, `store`, `context.ts`). Numbering was checked against v0.6: migrations `20261205…`, invariants to 57, scenarios to (bi).

| Issue | Fix |
|---|---|
| **Blocker, safety.** The key was bound to path *prefixes*: `/v1/messages/batches` would take the key, return no `usage` and bill later, outside both caps | Exact paths in `ModelRule`; 3.1; inv-59; (bm) |
| **Blocker, safety.** A call could end with no count and cost nothing: a stream cut by the client, a 2xx without `usage`, an admitted call never recorded. Run IDs had no stated source | 3.2: priced at `maxCallUsd`; `Meter.close`; `seq` from `admit`; IDs from the rendered config; inv-58 |
| **Blocker, safety.** Triage has no run row, so its calls were outside `model_calls` and the month | Calls keyed by step, `run_id` nullable; 3.2, §5, §6 |
| **Blocker, safety.** A queued `seat` run could start on the owner's login after the switch, and a live one could cross it | 3.6 step 3; `route-changed`; the second migration's check; inv-64; exit check 5 |
| **Blocker, buildability.** The harness moved into the microVM with no word on its run token or how it reaches the MCP door, against v0.6 inv-48 and inv-51 | 3.5; `EgressPlan.mcp`; inv-69; call 6 |
| **Blocker, buildability.** Count mode refused a run whose worst case passed `maxBudgetUsd`: with Solo defaults, every run. Cost prints the worst case and stops on the call cap | 3.2; (bj); exit check 2 |
| **Blocker, buildability.** `prices` and `monthlyBudgetUsd` were required while ring 0 is still on `seat`; `PriceRow` and "largest call price" had no shape; `route-seat-removed` had no switch | §5; 3.4; V7-2; call 7 |
| **Fidelity.** `admit` refused at 100% of the month, but cost lets running steps finish; the request's model was refused where cost counts stray calls; a cap refusal relied on the harness stopping | 3.2; 3.1; `MODEL_REFUSALS` |
| **Fidelity.** Count-mode dollars come from inside the sandbox and were summed as the month without saying so | `reported_usd`, apart from `spend_usd`; 3.3; call 8 |
| **Fidelity.** No rule kept fees or markup out of the price path (decision 42); real auto-merge and decision 55's seat-box remainder were not placed | §2; inv-61; 3.6 step 5; exit check 5 |
| The day notice could be sent once a month only; the 80% rule read as gating steps; resume order lacked "by accept time"; OpenRouter needs body reading, so T-1 as well as OR-1; the digest ran after the worktree was in; `authorization` had no `Bearer` prefix; `model` and `seat` could share a plan | §6; 3.3; 3.1; 3.5; §5 |
| Migration prefix `20261212` broke the one-day-per-rung sequence | `20261206…` |
