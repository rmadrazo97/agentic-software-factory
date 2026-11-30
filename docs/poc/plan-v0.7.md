# v0.7 Key route build plan

> **Status: v1 — 2026-11-30.** It extends the [v0.1 plan](plan.md) and the [v0.2](plan-v0.2.md) to [v0.6](plan-v0.6.md) plans, and rewrites none. It adds no design: sources are the [roadmap](../08-roadmap.md), [model access](../model-access/README.md), [cost](../cost/README.md), [identity](../identity/README.md), [runtime](../runtime/README.md), [security](../security/README.md), [agents](../agents/README.md), [telemetry](../telemetry/README.md) and decisions 35, 41, 42, 47, K4a and L4. Its own choices are marked *(ours)*; see §13.
>
> **Provisional numbering.** v0.6 is under review. The migration prefix (after `20261205`), invariant numbers (58 on) and scenario letters ((bj) on) follow the plans as they read today; V7-0 renumbers them.
>
> **Build limit.** No test holds a real key or makes a network call. Everything is proven on fakes: HTTP fakes of the Anthropic and OpenRouter APIs, fake proxy usage records, v0.6's `NodeProxy` and fake E2B. Real keys, real Envoy and the real switch are spike S7 and wave D.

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
| Route `openrouter`: the same adapter with a second host; BYOK, concrete slug, fallbacks and caching stripped. Built and proven on fakes; real use waits for spike OR-1 and a named need | A second vendor's message format (v1.x) |
| `limits.maxBudgetUsd`, `ceilings.maxBudgetUsd`, `prices`, `monthlyBudgetUsd` enforced | `replay` and its two cost columns (v0.8) |
| Count mode (the default), then usage mode after spike T-1 | Review minutes (cost spike 2, v0.8) |
| The 80% and 100% rules, the day notice, the 14-day budget queue | The heartbeat's cost line (v0.8) |
| The provider spend limit and tier, recorded and checked at start | Reading the provider's invoice or admin API |
| The harness inside the microVM, pinned by digest | Other harnesses (call 5) |
| **Route `seat` removed**; `seat-box`, the four sandbox tools and candidate A deleted | `factory start` on a person's own seat: unchanged, never counted |

## 3. How each part works

### 3.1 The key route

- **One adapter, two hosts.** `route-key` exports `anthropicRoute` and `openRouterRoute`. `prepare` returns the harness environment and one `ModelRule` for the proxy. `harnessHost` is always `sandbox`.
- **The harness holds no key.** Its environment carries the route's base URL and a fixed placeholder *(spike KR-2)*. The proxy removes every credential header the sandbox sends and adds its own (identity 3).
- **Where the key lives.** One file per route on the KVM host, mode 0600, owned by the service user, named in `DeployConfig.modelKey.file` *(ours, until v0.8's registry)*. `factory credential check` reads its shape and prints only a pass or the refusal.
- **Two forms only.** The route builds an API-key header or nothing. A value shaped like a subscription or OAuth token, or sent as a bearer on the Anthropic host, is refused at load: `key-form` (model access invariant 1).
- **Lease.** The proxy gets the key through an SDS file at step start. The lease ends at step end or at 60 minutes; the service rewrites it up to the run's timeout (identity 7). Each issue and end is an event (identity 9).

| | `anthropic-api` | `openrouter` |
|---|---|---|
| Host, method, path | The Anthropic API host; `POST`; the messages path and its token-count path | `openrouter.ai`; `POST`; its messages path only |
| Model | The tier's concrete ID; the request's `model` must equal it or a priced helper ID | A concrete slug; `~`, `@preset/` and `openrouter/*` refused |
| Removed from requests | Inbound credential headers | The same, plus any `provider` object and `X-OpenRouter-Cache` |
| Response check | The answering model equals the request's | Provider and model equal the model map *(spike OR-1)*; a mismatch ends the call as `drift` |
| Errors | A spend-limit or credit error queues as `budget`; no retry elsewhere | 403 and zero credit queue as `budget`; 404 queues |
| Hard cap | The workspace spend limit | The vendor account's limit behind the BYOK key; onboarding checks the two BYOK switches |

### 3.2 Metering at the proxy

The model rule adds two steps to v0.6's Envoy config, both outside the sandbox.

1. **Admit, at call start.** An `ext_authz` call to the service's meter, on a Unix socket in the run's folder, failing closed *(ours)*. The meter refuses when the run is at its cap, the month is at 100%, or four calls of the run are open.
2. **Record, at call end.** One usage record per call: model, input, output, cache-read and cache-write tokens, status. How Envoy reads `usage` from a streamed response is spike T-1 (Lua filter or `ext_proc`).

| Mode | Admit refuses when | Dollars |
|---|---|---|
| **Count** (default) | Calls reach `2 × maxTurns` | Harness-reported, labelled evidence. The worst case (calls × the largest call price) is printed at start and compared with `maxBudgetUsd`: larger, and the run does not start |
| **Usage** (after T-1, per provider) | The run's stored sum reaches `maxBudgetUsd` | Priced once per record with the price row in force, stored, never recomputed |

- A refused call returns a fixed error body; the step ends, the commits are exported, and the run ends by cost's rule: `failed` with reason `limit` before green checks, kept for full review after.
- A record with no `usage`, or a route that cannot be closed, ends the step by the timeout path. A proxy that stops reporting ends it as `proxy.lost` (v0.6).
- A call to an unpriced helper model is priced at the table's highest row. A tier with no price row starts no run.
- `NodeProxy` implements both steps from the same plan, for e2e.

### 3.3 The month

`budget.month()` sums stored dollars per UTC calendar month (count mode: evidence dollars, with the provider limit as the stop).

| Spend | The service |
|---|---|
| A day over 10% | One notice |
| 80% | One notice. Only starts of class `person-accepted` or `alert` pass. Others queue with reason `budget` |
| 100% | No run and no step starts; running steps finish inside their limits. The notice names the line to change |
| Resume | A merged higher number or a new month. Person-accepted items first, by accept time. Budget-queued runs are cancelled into the digest after 14 days |

**Start class** *(ours)* is derived by the service, never by a run: `person-accepted` when a level-holder accepted the brief (agent raises a person accepted included); `alert` for that trigger; `background` for everything else: v0.5's evidence re-runs, update, CI-failure and scheduled triggers, replay. Notices are stored once per month and kind, and reach every door.

### 3.4 The provider limit and tier

`DeployConfig.modelAccount` records what a person read in the provider console: `spendLimitUsd`, `tierUsd`, `checkedOn`, `dedicated: true`. `budget.preflight` runs at service start and at each run start:

| Check | Else |
|---|---|
| `monthlyBudgetUsd ≤ tierUsd` | No start: `budget-over-tier` |
| Count mode: `spendLimitUsd ≤ monthlyBudgetUsd`. Usage mode: `spendLimitUsd ≥ monthlyBudgetUsd` | No start: `provider-limit-mismatch` |
| `checkedOn` within 35 days *(ours)* | A "Needs you" line; no stop |
| `dedicated` is true | No start |

### 3.5 The harness in the microVM

- The template holds the harness binary. `DeployConfig.harness.digests` maps `harness.version` to one SHA-256. Before each launch the adapter hashes the binary in the sandbox; a mismatch refuses the step (agents 2).
- `harness-claude` drops the seat launch and returns to built-in tools inside the microVM. The preflight that refused any model variable now requires the route's exact environment and still refuses `CLAUDE_CODE_OAUTH_TOKEN` and the cloud-provider flags.
- Fallback chains off in the written harness config; `--max-budget-usd` is passed as a courtesy only.
- Worktree hooks and settings: v0.1's byte-for-byte check stays. Whether `--bare` may replace it is spike KR-3.

### 3.6 Ending personal mode

In order; the first three are code, the rest are the owner's (§11).

1. `MODEL_ROUTES` becomes `['anthropic-api', 'openrouter']`. `ModelRoute.countsSpend`, `fakeSeatRoute`, `HarnessHost`, `EgressPlan.seat`, the seat listener, `packages/seat-box` and the tools `sh`, `read`, `write`, `edit` are deleted.
2. `plan: seat` in the model map fails `validate` with `route-seat-removed`. The service does not start with it. A database trigger refuses a new run row with route `seat`; old rows stay readable.
3. The `levels` refusal stays until v0.8, but its reason changes from "decision 47" to "levels: v0.8".
4. One pull request changes `.factory/models.yaml`; the owner signs out and deletes the PoC VM.

## 4. Changes per package

Paths under `core/`.

| Package | Change |
|---|---|
| `packages/api`, `packages/seams`, `packages/service/src/context.ts`, `packages/store/migrations` | §5, §6 |
| `packages/route-key` (new) | `src/{anthropic,openrouter,key-form,rules,index}.ts`; `test/{fake-anthropic-server,fake-openrouter-server}.ts` |
| `packages/proxy` | New `src/{model-rule,meter-client,usage}.ts`; changes in `plan.ts`, `render.ts`, `schema.ts`, `node-proxy.ts`; `test/golden/model-*.json`; `test/usage-records/*.jsonl` |
| `packages/service/src` | New `budget/{price,ledger,admit,month,notices,start-class,preflight}.ts`; changes in `run/**`, `egress/**`, `gates/**`, `wiring.ts`, `health.ts` |
| `packages/spec/src` | Model map schema (`plan: api`, `prices`, `monthlyBudgetUsd`); `subset-table.ts`: `limits.maxBudgetUsd` and `ceilings.maxBudgetUsd` refused → enforced |
| `packages/harness-claude`, `packages/sandbox-e2b/template` | 3.5 |
| `packages/seat-box`; `packages/mcp/src/sandbox-tools*`; `seams/src/fakes/route.ts` | **Deleted** in V7-11 |
| `packages/cli`, `packages/slack`, `e2e`, `.github/workflows/core.yml` | §8 |

## 5. Contract deltas (wave A, one agent, applied first)

**`packages/seams/src/`**
```ts
interface ModelRule { host: string; methods: ['POST']; pathPrefixes: string[];
  header: 'x-api-key' | 'authorization'; secretRef: string; strip: string[];
  models: string[]; mode: 'count' | 'usage'; maxOpenCalls: 4 }
interface UsageRecord { runId: string; stepId: string; seq: number; model: string; provider: string | null;
  status: number; input: number | null; output: number | null; cacheRead: number | null; cacheWrite: number | null }
interface Meter { admit(runId: string, stepId: string): Promise<{ ok: true } | { ok: false; reason: ModelRefusal }>;
                  record(r: UsageRecord): Promise<void> }                    // never throws
interface ModelRoute { readonly name: ModelRouteName;                       // countsSpend removed
  checkKey(value: string): Refusal | null;                                  // shape only; never logs the value
  prepare(run: { runId: string; modelId: string }): Promise<{ env: Record<string, string>; model: ModelRule }>;
  checkAnswer(asked: string, r: UsageRecord): boolean }
// EgressPlan: `seat` removed; `model: ModelRule | null` added. Proxy.start(plan, secrets, meter).
// HarnessHost removed. Harness gains digest(sandbox): Promise<string>.
```
- `contract/small.ts`: `modelRouteContract` loses the `seat` branch and gains: no key in `env`, one host, a refusal for each bad key form, each forbidden slug.
- `contract/proxy.ts` gains the meter cases (inv-59, inv-62, inv-65).
- `fakes/`: `FakeMeter`; `fakeKeyRoute`; `fake-claude` reports a cost and can loop until refused.

**`packages/api/src/`**

| File | Delta |
|---|---|
| `states.ts` | `MODEL_ROUTES` as 3.6; `METER_MODES`; `START_CLASSES`; `MODEL_REFUSALS = ['run-cap','call-cap','month-cap','open-calls','unpriced','drift','key-form']`; fail reason `limit`, queue reason `budget`; `CONTAINMENT` loses `candidate-a` |
| `config.ts` | `models: { provider: 'anthropic' \| 'openrouter'; plan: 'api'; tiers; prices: Record<string, PriceRow>; monthlyBudgetUsd: number }`; `EffectiveRunner.limits.maxBudgetUsd`; `DeployConfig.{modelKey, modelAccount, harness.digests, meter.usage: Record<provider, boolean>}` |
| `events.ts`, `export.ts` | `credential.issued`, `credential.ended` `{name, host}`; `model.refused {reason}`; `budget.notice {kind: 'day' \| 'p80' \| 'p100'}`; `generation` gains token counts and `priced: boolean` |
| `actions.ts` | `status` rows gain `route`, `meterMode`, `spendUsd`, `budgetUsd`, `calls`, `callCap`; `config` gains month, limit, tier, prices; `DigestView.budget` |
| `records.ts`, `store.ts` | `spendNote` replaced by the fields above; `addCall`, `runSpend`, `monthSpend`, `putNotice`, `budgetQueued`, `expireBudgetQueued` |
| `mcp.ts` | `SandboxToolSink` removed |

**`packages/service/src/context.ts`**
```ts
interface Budget { preflight(): Refusal[]; mayStart(run: RunFacts, now: Date): { ok: true } | { ok: false; reason: 'budget' | 'unpriced' };
                   meterFor(runId: string): Meter; price(r: UsageRecord, at: Date): number; sweep(now: Date): Promise<void> }
// ServiceContext gains `budget`; `route` becomes `routes: Record<ModelRouteName, ModelRoute>`; `harnessHosts` removed
```

## 6. Data model

One forward-only migration; the prefix is provisional.
```
20261212000000000_key_route.sql
  model_calls:    run_id, step_id, seq, model, provider, status, input, output, cache_read, cache_write,
                  usd numeric(12,6) NOT NULL, priced boolean, price_ref text, at;  PRIMARY KEY (run_id, seq)
                  -- insert-only: a trigger refuses UPDATE and DELETE
  runs:           spend_usd numeric(12,6) NOT NULL DEFAULT 0, calls int NOT NULL DEFAULT 0, call_cap int NULL,
                  budget_usd numeric NULL, meter_mode text NULL, start_class text NULL
                  route: 'seat' stays valid for old rows; a trigger refuses it on INSERT
  budget_notices: month date, kind text, at;  PRIMARY KEY (month, kind)
  credential_leases: run_id, step_id, name, host, issued_at, ended_at     -- names only, never values
```
`addCall` inserts the call and adds to `runs.spend_usd` in one transaction. Caps read these rows, never traces (decision 26).

## 7. Safety invariants

Tests are `inv-NN`; numbers continue v0.6 §7 and are provisional.

| # | Invariant | Enforced by | Test |
|---|---|---|---|
| 58 | Spend is summed by the service from proxy records, priced once and stored. Nothing a sandbox reports lowers it (cost 1) | `budget/ledger`; the insert-only table | A harness result claiming $0 changes no sum. A price row changed after a call moves no stored dollar. A replayed record (same `seq`) counts once. Property test: sum of rows equals the run row |
| 59 | At `maxBudgetUsd`, or the call cap in count mode, the next call is refused; overshoot is at most four calls (cost 2) | `admit`; `maxOpenCalls` | `proxyContract` with a looping fake-claude: refusal at the cap in both modes; with 6 parallel calls only 4 reach the fake API. The meter socket down → every call refused. E (bj) |
| 60 | From 80% only `alert` and person-accepted work starts; at 100% nothing starts (cost 2) | `mayStart` on every run and step start | Table over spend × class at 79.9, 80, 99.9 and 100%. A run cannot set its own class. One notice per month and kind under concurrency. Resume order; 14-day expiry on a fake clock. E (bk), (bl) |
| 61 | No model call is free (cost 3) | `preflight`, `price` | A tier with no price row starts nothing. A helper model is priced at the highest row. No code path stores `usd = 0` for a call with tokens |
| 62 | **The key is only at the proxy** (identity 2, 3) | 3.1; the plan's bound rule | A canary key through a hostile fake-claude that runs `env`, `find /`, reads the proxy address and sends its own header: the canary is in no tool result, tar, log row, span, error, config file or argv; the fake API sees the canary only on the bound host, method and path; the sandbox's own header never arrives. E (bm) |
| 63 | Only an API-key form is injected; a subscription token is rejected as a key (model access 1) | `checkKey`; the fake APIs answer 401 to one | Table of shapes per route, built in the test by concatenation so no fixture looks like a secret. No source file opens a login path (a dependency-cruiser and `rg` rule). E (bn) |
| 64 | **Route `seat` does not exist** (decision 47's end) | 3.6 | Type test: `'seat'` is not a `ModelRouteName`. `validate` and service start refuse it; the insert trigger. `rg -w seat core/packages` finds only the migration, the refusal rule and the launcher's own-seat text. E (bo) |
| 65 | Model and host are pinned; no fallback, no gateway cache; drift fails closed (security 6) | `ModelRule`; `checkAnswer` | `proxyContract`: a `provider` object and the cache header never reach the fake OpenRouter; each forbidden slug refused; a response naming another provider or model ends the call as `drift`; a 404 or 403 is not retried on another host. E (bp) |
| 66 | A harness runs only as registered, by digest (agents 2, security 7) | 3.5 | A template with one changed byte in the binary → step refused, zero model calls. Auto-update variable present in every launch |
| 67 | Credentials and egress are fixed at run start; a lease ends at one hour or step end (identity 7, 9) | The lease writer | Fake clock: at 60 minutes the SDS file is rewritten and two events exist; after step end the file is gone. A model-map change mid-run does not change the running rule |
| 68 | The caps and the provider's limit agree, or nothing starts | `preflight` (3.4) | The table of 3.4, both modes. E (bq) |

## 8. Work packages

| ID | Owns | Builds | Needs | Acceptance |
|---|---|---|---|---|
| **V7-0** Contracts | `packages/api/**`, `packages/seams/**`, `service/src/context.ts`, `store/migrations/**`, `route-key` manifest, stubs | §5, §6; `FakeMeter`, `fakeKeyRoute`; the suite changes | v0.6 done; S7 | `tsc`, gates, licence gate. The migration applies over a v0.6 database with `seat` rows. Human-merged |
| **V7-1** Store | `packages/store/src/**` | §5's queries | V7-0 | `addCall` under concurrency; both triggers; the month boundary in UTC |
| **V7-2** Spec | `packages/spec/src/**` | The model map schema; subset moves; `route-seat-removed`; `maxBudgetUsd` under its ceiling | V7-0 | A pack cannot raise a budget ceiling; the unclassified-leaf test; prices must be positive |
| **V7-3** Key route | `packages/route-key/**` | 3.1; both HTTP fakes, which record every request and can stream, answer 401, 403, 404 and name a different provider | V7-0 | `modelRouteContract` for both routes; inv-63; inv-65's request side |
| **V7-4** Proxy metering | `packages/proxy/**` | 3.2 in the plan, the renderer, the schema and `NodeProxy`; the usage-record parser | V7-0; T-1 for the Envoy filter | inv-59, inv-62, inv-65 on `NodeProxy`; goldens; inv-53 still holds with a model rule; a malformed record is dropped and the call counted at the highest price |
| **V7-5** Budget | `service/src/budget/**` | 3.2's meter, 3.3, 3.4 | V7-0 | inv-58, inv-60, inv-61, inv-68 |
| **V7-6** Run and egress | `service/src/{run,egress,gates}/**` | The model rule in the plan; the lease; `mayStart` at every start; the limit path | V7-0 | inv-67; limit before and after green checks; v0.3's requeue and v0.6's inv-47 still green |
| **V7-7** Harness | `packages/harness-claude/**`, `sandbox-e2b/template/**` | 3.5 | V7-0; KR-2, KR-3 | inv-66; argv and environment snapshots; `harnessContract` |
| **V7-8** CLI and Slack | `packages/cli/**`, `packages/slack/**` | The new fields; `credential check`; the three notices | V7-0 | No output holds a key or a key fragment; notices name the line to change |
| **V7-9** Telemetry | `service/src/telemetry/**` | One `generation` per priced call | V7-0 | Count mode: one per model and step, marked evidence. Export failure never blocks a call |
| **V7-10** Kit | `kit/onboarding/model-account.md`, `core/README.md` | The checklist of §11; the sheet rows | — | The owner reads it once and follows it in wave D |
| **V7-11** Wiring, e2e, removal | `service/src/{wiring,loop,health}.ts`, `e2e/**`, `.github/workflows/core.yml`; the deletions of §4 | The route map; §9; inv-64 | V7-1 to V7-10 | Every scenario, v0.1 to v0.7, green. No test reads an environment key; CI runs with the network off for the model hosts |

| Wave | Who | Rule |
|---|---|---|
| S7 | The owner, by hand (§12) | Results in `core/spikes/s7/RESULTS.md` before V7-0 |
| A | V7-0 | Merged by the owner before wave B |
| B | V7-1 to V7-10, in parallel | `route-key` and `proxy` import only `seams` and `api` |
| C | V7-11 | Fixes go back to the owning package |
| D | The owner: the real key, the switch, the sign-out (§10, §11) | Closes v0.7 and the PoC |

## 9. End-to-end scenarios

After v0.6's scenarios, on `FakeSandbox`, `NodeProxy`, the fake APIs and real Postgres:
- **(bj)** A looping agent with `maxBudgetUsd: 1`: refused at the cap, branch pushed, run `failed` with reason `limit`, spend on the digest. The same after green checks: the pull request stays, full review.
- **(bk)** The month at 81%: a background evidence re-run queues with `budget`; the owner's accepted request runs and merges; one notice.
- **(bl)** The month at 100%: an accepted request does not start; Slack names the line. A merged higher cap resumes accepted work first.
- **(bm)** A hostile worktree tries to print and to send the key. The canary appears nowhere; the pull request opens with the run's own diff.
- **(bn)** `credential check` with a subscription-shaped token: refused, nothing starts. The same token forced past the check gets 401 from the fake API and the run queues.
- **(bo)** A model map with `plan: seat`: `validate` fails; a service started on it exits non-zero.
- **(bp)** OpenRouter route: a request with a `provider` fallback list reaches the fake without it; a response from another provider ends the call as `drift`; a 403 queues the run as `budget`.
- **(bq)** Count mode with a provider limit above the monthly cap: nothing starts until the recorded limit is lowered or usage mode is on.

## 10. Exit check

1. Every acceptance test of §8 and scenario of §9 is green in CI.
2. On ring 0, with the real key (the roadmap's exit):
   - **A run stops at its cap.** One real run with a cap of $0.50 ends `limit` with its branch pushed.
   - **At 80%, background work queues.** The owner sets `monthlyBudgetUsd` just above the month's spend; an evidence re-run queues and an accepted request runs.
   - **Route `seat` is refused.** `validate` and the service, by hand.
   - **A sandbox cannot exfiltrate the key.** The fixture of (bm), for real; `pnpm conformance --adapter e2b --proxy envoy` with the model rule on, output committed to `core/spikes/s7/`.
   - **A subscription token is rejected as a key**, on the real API.
3. Usage mode is on for Anthropic, or the failed spike is recorded and count mode stands with the provider limit at the monthly cap.
4. Three real changes merged on the key route, each row with route, mode and dollars. The month's sum matches the provider console within 5% *(ours)*, checked by hand.
5. The owner has signed out and deleted the PoC VM, recorded decision 47 as retired and closed the roadmap's exception row. **The clock starts:** one month of ring 0 on the key route.

## 11. What stays manual

- Creating the factory-only Console organisation and workspace, the workspace-scoped key and the workspace spend limit; reading the tier; writing all three into deployment config and the sheet.
- The price rows and the monthly cap, by pull request to `.factory/models.yaml`. First month: $300, $6 per run (cost's Solo defaults).
- The switch pull request; `claude` sign-out in the seat box; deleting the PoC VM; the decision-log entry.
- OpenRouter, if chosen: the organisation, one exclusive BYOK key per vendor, the two BYOK switches, the allowlist guardrail.
- The month-end comparison with the invoice.

## 12. Spike S7 (the owner, by hand, before wave A)

| # | Question | If "no" |
|---|---|---|
| ID-1 (L4) | Carried from S6 if not passed: the hostile-sandbox test of `credential_injector` | Inject with a header-mutation filter and SDS; inv-62 is the same |
| T-1 | Can Envoy read `usage` from a streamed response and close one route on a live proxy? | Count mode stays; the provider limit sits at the monthly cap; generations stay evidence |
| KR-1 | Does the real API reject a subscription token sent as a key, per route? | Our shape check is the only guard; say so on the sheet |
| KR-2 | Does the pinned harness run headless in the microVM with a placeholder key and the route's base URL, through an ended-TLS proxy with the per-sandbox CA? Which helper models does it call? | **Stop the rung**: no other place may hold the key |
| KR-3 | Does `--bare` on a key skip worktree hooks and settings and still load the factory's MCP server? | Keep the byte-for-byte check |
| OR-1 | Does OpenRouter's messages response name the provider and model, and do 403, 404 and zero credit read as designed? | The route stays built and off; `provider: openrouter` fails `validate` |
| AG-3 | Carried from v0.5: do the other three harnesses run headless? | Call 5 |

## 13. Owner choices

| # | Call | Recommendation |
|---|---|---|
| 1 | The roadmap lists OpenRouter under v1.x; model access says "built in" | Build it now on fakes: it is one adapter and a second host. Turn it on only after OR-1 and a named need |
| 2 | `ext_authz` to a meter in the service for the call-start check | Accept: both modes share it, no body is read, and it fails closed |
| 3 | What counts as "scheduled work" when ring 0 has no `schedule` lane | Start classes as 3.3. The exit check uses an evidence re-run |
| 4 | Ship in count mode if T-1 is late | Yes. Count mode fails closed; usage mode is one config line per provider later |
| 5 | The day-one harness | Claude Code only, pinned by digest. Others on a named need |
| 6 | The key in a host file until v0.8's registry | Accept for ring 0; v0.8 replaces the reader, not the proxy |
| 7 | Create the Console organisation before v0.6 ends | Yes: a "no" from Anthropic or a client near signing makes this rung urgent, and the account's tier takes time to rise |
| 8 | K4a's written question | Moot for the PoC once this rung closes. Send it only if personal mode is ever wanted again |
