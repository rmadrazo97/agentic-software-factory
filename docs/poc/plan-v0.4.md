# v0.4 Observation build plan

> **Status: v1, reviewed — 2026-11-30** ([review changes](#review-changes)). It extends the [v0.1 plan](plan.md) ("v0.1 §n"), the [v0.2 plan](plan-v0.2.md) and the [v0.3 plan](plan-v0.3.md) ("v0.3 §n") and rewrites none. It adds no design: sources are the [roadmap](../08-roadmap.md) (v0.4), [telemetry](../telemetry/README.md), [delivery](../delivery/README.md) (the heartbeat only), the [spec](../factory-as-code/README.md) (`explain`), [runtime](../runtime/README.md) and decisions 13, 26 and 27. Its own choices are marked *(ours)*; see [§13](#13-owner-choices).
>
> **Numbering.** Checked against the reviewed v0.1 to v0.3 plans: migration `20261203…` follows `20261201…` (v0.2) and `20261202…` (v0.3); invariants 29 to 37 follow 21 to 28; scenarios (an) to (au) follow (am). V4-0 changes a number only if the built v0.3 differs.

## 1. Goal and "you can now"

**Goal.** See what the factory did without reading Postgres: traces of fixed fields in the owner's Langfuse, a weekly digest, the effective config with its origins, and text that expires.

```
factory digest                  # this week: the heartbeat block, "Needs you", counts, export backlog
factory digest --week 2026-W50  # recomputed from the run log; nothing is stored
factory explain                 # every effective value, its origin file:line, the ceiling that bounds it
factory explain agent/build --diff origin/main    # before/after, for a .factory/ pull request
factory status                  # health now shows: export on|off, backlog rows, oldest unsent age
#   in Langfuse: one trace per run, a step span per sandbox lifetime, guardrail spans for refusals
#   after 30 days: request, brief, report, review and question text is gone; the log rows stay
```

## 2. Scope

| In v0.4 | Out (rung) |
|---|---|
| OTLP/HTTP protobuf export of run, step, `run.end`, one `generation` per step (harness result, marked evidence) and today's security events | Per-call `generation` spans from the proxy log, the memory queue, spike 1 (v0.7). `credential.*`, `egress.denied` (v0.6, v0.7), `raise.cap_hit` (v0.5), the other events (v0.8) |
| Export from run-log rows with a cursor and retry; backlog on health and in the digest | A Collector, sandbox spans, tool or prompt views (cut in telemetry) |
| The weekly digest at every door, with the heartbeat numbers ring 0 can compute | Numbers 4 and 7 (three reviewers), 8 (v0.5), the baseline, the "miss" line, the no-owner rule, handover (v0.8) |
| `unverified` as one count | Raising, evidence re-runs (v0.5). Until then the count is 0 |
| `factory explain`, with `--diff` | The CI job that posts the diff: a workflow the owner adds by hand (§11) |
| The text expiry job; brief bodies redacted; the run log pruned at 12 months, sent or not | Deletion on request, the Langfuse alert, service pages, dump lifecycle (v0.6, v0.8) |

**New surface, counted (value 1).** One action (`digest`); one local verb (`explain`); one adapter package with one dependency (plus `protobufjs` for the fake); one seam method (`flush`) and two optional attribute fields; one migration (one table, two columns, one check, a replaced trigger function); one service module (`observe`); five log events; one fake. No `.factory/` field and no config block: the standard `OTEL_*` variables only.

## 3. How each part works

**3.1 Export.** Every span is built from `run_log` rows (telemetry invariant 3). Nothing is emitted inline.
1. **The map.** `EXPORT_MAP` in `api/src/export.ts` has one entry per `LogEventName`: `null`, or a rule naming the span kind, event name, type, level and the `data` keys that become extras. The type is exhaustive: a new log event does not compile until it is classified.
2. **The tick** (every 30 seconds *(ours)*) reads up to 500 rows after `factory_state.export_cursor`, joins each run's fixed columns, calls the `Telemetry` seam, then `flush()`. On success the cursor moves.
   - **Failure.** A network error, a timeout, `401`, `403`, `404`, `408`, `429` or `5xx` moves nothing, and the retry backs off to 15 minutes at most. Any other `4xx` can never succeed: the batch is counted in `export.failed` and the cursor moves, because the run log is the record. `export.failed` is written once when a failure streak starts and when its status changes, not per tick.
   - **Commit order.** Row IDs are handed out before commit, so a row can become visible below the cursor. Every log insert takes `pg_advisory_xact_lock_shared(EXPORT_LOCK)`; `exportBatch` reads its upper bound (`max(id)`) under `pg_try_advisory_xact_lock(EXPORT_LOCK)` and skips the tick when a writer is in flight *(ours)*. The same bound applies when export is off.
   - **Own timer.** The tick is not awaited by the loop that drives runs: a hanging endpoint delays no step (telemetry 3).
3. **IDs are derived**, so a replay is the same span *(ours)*. Trace ID: the run's UUID as 32 hex. Span ID: 8 bytes of SHA-256 over `run:<id>`, `step:<id>` or `log:<row id>`. Events without a run go on the day's `factory` trace, whose ID hashes `factory:<environment>:<UTC date>`; its zero-length root span `factory` has a derived ID too and is sent with each batch that uses the trace.
4. **Spans.** `run.created` gives the zero-length root `<lane>/<agent>`; a terminal `run.transition` gives `run.end`; `step.ended` gives the backdated step span and one `generation` with `source: harness-result`; events are zero-length spans under the step, else the run, else the `factory` trace. A step with no run (triage, v0.2's session `verify`) goes on the `factory` trace with `session.id` set *(ours)*. `commitsExported` is 1 when a `build` or `fix` step's `run_steps.commit_sha` is set, else 0.
5. **Events mapped today:** `brief.accepted`, `publish.refused`, `merge.decision`, `kill_switch`, `gate.refused` (from `request.refused`, `brief.refused`, `run.start_refused`, a refused `door.auth`) and `isolation.unavailable` (start check `sandbox-refused`, `ERROR`). Every span carries the whole allow-list and the `langfuse.*` aliases.
6. **`user.id`** is an opaque UUID from the new `person_ids` table, never the forge ID or login. `acceptor` and `actor` extras use the same ID; the mapper translates the log's `actor` column and never passes it on. A row is created only for the configured owner: a refused stranger gets no row and no `user.id`.
7. **The adapter** (`packages/telemetry-otlp`) builds the protobuf body with OpenTelemetry's own serializer and posts it with Node's `fetch`: 10-second timeout, no redirects, `https` unless the host is loopback. Spans rejected in a partial success are counted in `export.failed`. The adapter builds the resource itself: `service.name` and `deployment.environment.name` only. Other keys in `OTEL_RESOURCE_ATTRIBUTES`, and any host, process or user attribute, are dropped.
8. **Off is valid.** With no endpoint the wiring passes `noopTelemetry`, the cursor follows the log and health says `export: off`.
9. **Configuration.** Telemetry's four standard variables. `scripts/poc.sh` fills `OTEL_EXPORTER_OTLP_HEADERS` from `~/.config/asf/otlp-headers` (0600) *(ours)*; the file holds both of telemetry's headers, `x-langfuse-ingestion-version=4` included. The endpoint and headers go to the adapter's constructor in `wiring.ts` only; `ServiceConfig` holds `telemetry {enabled, environment}` and nothing else. The value is never logged, shown or stored.

**3.2 The digest.** One pure function, `buildDigest(rows, reverts, items, window, reader)`. It reads the run log, the forge mirror and the item table, never traces (decision 26), and stores nothing.
- **Heartbeat block** (delivery's rules, unchanged): 1 changes released, 2 lead time, 3 change fail rate, 5 merge rate, 6 model cost per accepted change. Number 6 counts every run, failed ones included, and is labelled "harness-reported, at list price, not a bill" on route `seat`. Number 8 reads "not measured". Numbers 4 and 7 are hidden: ring 0 has one reviewer.
- **PoC inputs** *(ours)*. Completion is the item's move to `merged`: the PoC has no tracker door and no release step, so 1 and 2 are labelled "merged, not released". Number 3 counts reverts only: default-branch commits in the window, read from `Forge.mirror`, whose message holds git's `This reverts commit <sha>` for a `merge.decision` `mergeSha`. Only that SHA is read from the message. "Hotfix" has no rule yet and the label says "reverts only" (§13, call 9). No seam method is added.
- Footer, always: "measured from events; not a with-and-without-AI comparison".
- 1 and 2 render with 3, and 5 beside 3. Every number shows its count. Under 10 events the window is four weeks; under 10 there, counts only. The first four weeks read "early weeks".
- **Below the block:** "Needs you" (three rows at most, then a count; a row is key, app, kind and age, never a title); runs failed at a limit, with their branch; refusals by check; `unverified: <n>`, never a row; the export backlog when it is not zero.
- **No per-person number.** `DigestView` has no requester, reviewer or actor field, and the function takes none.
- **Doors.** `digest {week?}` on CLI, MCP and Slack. The Slack door posts the week that just ended, once, from Monday 08:00 local *(ours)*. The service holds no Slack client (v0.1 §10: the door polls), so the door calls `digest {week, claimPost: true}`; the service writes `digest.posted {week}` if no such row exists and answers `claimed: true` once. The door posts only on `claimed`, so a restart of either side posts nothing twice; a crash between claim and post loses that post, and `factory digest --week` still shows it. `claimPost` is refused on the other doors. `digest` is not on v0.3's `/session` tool list.

**3.3 `explain`.** A spec verb like `validate` and `install`: local, in the CLI, on the person's checkout. `SpecApi.explain(files, target?)` returns rows `{path, value, origin {file, line} | 'built-in' | 'pack', bound?: {by, value}}` from the resolve and combine code the service applies. `--diff <ref>` runs it at both commits and prints changed rows. `service.yaml` and the `OTEL_*` variables are never read.

**3.4 Text expiry.** An hourly tick *(ours)* of the `observe` module.
1. `deleteExpiredTexts(now)` deletes `run_text` rows past `expires_at`, and any row whose `created_at` is more than 30 days before the database's own `now()`: a backstop that needs no caller to be right. Every reference is `ON DELETE SET NULL` (v0.1 §8, v0.3 §6).
2. **Brief bodies** live in `briefs.body`, not in `run_text`. The job sets `body = '{}'` and `redacted_at` on briefs whose `created_at` is more than 30 days before the passed `now` and whose item has no live run *(ours)*. `sha256`, version and acceptor stay.
3. Readers fail closed. `brief` and `get_step_input` answer `text-expired`; `retry` on a redacted brief is refused with the same code. `status` still answers, with `title: null` and its log events.
4. A sweep that deleted something writes one `text.expired` row. `TEXT_TTL_DAYS = 30` replaces every call-site value.

**3.5 Run-log retention.** The append-only trigger is replaced deliberately (wave-0 note). `UPDATE` and `TRUNCATE` stay refused for every role. `DELETE` passes only for rows older than 12 months by the database clock. Sent or not: telemetry refills an outage "up to retention", and decision 27's number is not conditional (§13, call 5). A daily tick calls `pruneLog()`, which uses the database's `now()` like the trigger, and writes `log.pruned {rows, unsent}`. State rows are not deleted in v0.4 (§13, call 5).

## 4. Changes per package

Paths under `core/`. `spec/schemas`, `sandbox-poc`, `forge-github`, `harness-claude`, `launcher` and `packs/core` do not change.

| Package | Change |
|---|---|
| `packages/api`, `packages/seams`, `packages/service/src/context.ts` | §5 |
| `packages/telemetry-otlp` (new) | `src/{index,spans,ids,guard,post}.ts`: the `Telemetry` adapter of 3.1 |
| `packages/store` | Migration (§6). `src/**`: `exportBatch`, `advanceExportCursor`, `exportBacklog`, `opaqueId`, `redactBriefs`, `pruneLog`, `digestRows` |
| `packages/spec` | `src/explain/**`; origins kept through `src/resolve/**` and `src/combine/**` |
| `packages/cli` | `digest`, `explain`; `status` prints the export line |
| `packages/mcp`, `packages/slack` | The `digest` tool and command; the Slack weekly template |
| `packages/service` | New `src/observe/**` (export tick, digest, expiry, prune). `wiring.ts`, `health.ts`, `loop.ts`, `config.ts` |
| Root files | `package.json` manifests, `pnpm-workspace.yaml` (catalog pins), lockfile, `.dependency-cruiser.cjs`, `vitest.workspace.ts`, `tsconfig.json`, `OWNERS` for the new package |
| `scripts/poc-setup.sh`, `scripts/poc.sh`, `README.md` | The headers file, `--no-otlp`; runbook: Langfuse project, key, retention, `explain` workflow |
| `e2e` | §9 |

## 5. Contract deltas (wave A, one agent, applied first)

All additive to `api` as extended by v0.3 §5.

**`packages/api/src/`**

| File | Delta |
|---|---|
| `export.ts` (new) | `EXPORT_MAP` (3.1). `ATTRIBUTE_ALLOW_LIST`: each exported key with its value pattern (code, SHA, key, host, count, enum). `EVENT_LEVELS`, `OBSERVATION_TYPES`. `traceIdFor`, `spanIdFor`, `factoryTraceId` |
| `events.ts` | New: `export.failed {rows, status}`, `text.expired {texts, briefs}`, `log.pruned {rows, unsent}`, `digest.posted {week}`, `person.created {}`. All counts and codes |
| `actions.ts` | New `digest {week?, claimPost?}` → `DigestView`, all three doors, `mutates: false` (`claimPost`: Slack door only, 3.2; the output gains `claimed?`). `DigestView`: `window`, `heartbeat[]{n, label, value \| null, count, note?}`, `needsYou[≤ 3]{key, app, kind, ageDays}`, `needsYouMore`, `limitFailures[]`, `refusals[]{check, count}`, `unverified`, `export {on, backlog, oldestAgeSeconds}`; `.strict()`, no person field and no title. `status` health gains `export`. Errors: `text-expired`, `bad-week` |
| `config.ts` | `SpecApi` gains `explain`. `ExplainRowSchema` |
| `states.ts` | `TEXT_TTL_DAYS = 30`, `LOG_RETENTION_MONTHS = 12`, `DIGEST_NEEDS_YOU_MAX = 3` |
| `store.ts` | The seven queries of §4. `EXPORT_LOCK` (3.1) |

**`packages/seams/src/`**
```ts
interface Telemetry { /* v0.1's five, unchanged */ flush(): Promise<{ sent: number; rejected: number }> }  // throws ExportFailed(status)
// RunAttrs, GenAttrs, EventAttrs gain `at?: Date`; all four gain `logId?: number` (span ID and backdating).
// StepAttrs already has its two dates; its `runId` becomes optional and it gains `workItemKey?` (run-less steps, 3.1).
// StepAttrs.commitsExported stays required (3.1 step 4).
```
The five v0.1 calls still never throw; only `flush` rejects. `noopTelemetry.flush` resolves zeros and `RecordingTelemetry` gains `flush`. New `fakes/otlp-collector.ts`: an in-process `node:http` server on `127.0.0.1:0` that decodes `ExportTraceServiceRequest` with `protobufjs` and the vendored OTLP `.proto` text (a TypeScript string constant, because `tsc` copies no other file to `dist`), so the decoder is independent of the encoder. It records headers and spans and can answer `503`, hang, or return a partial success. `telemetryContract` already exists in `contract/small.ts`: it is extended there (allow-list, derived IDs, level always set, no baggage, a fixed resource), and v0.1's case stays.

**`packages/service/src/context.ts`**
```ts
interface Exporter { tick(): Promise<{ sent: number; backlog: number }> }        // never throws
interface Digests { build(week: IsoWeek, reader: Caller): Promise<DigestView> }
interface Retention { sweep(): Promise<{ texts: number; briefs: number; logRows: number }> }
// ModuleName gains 'observe'; ACTION_OWNERS.digest = 'observe'; ServiceContext gains the three
```

**Root.** `telemetry-otlp` depends on `@asf/seams` and `@opentelemetry/otlp-transformer` (Apache-2.0); `seams` gains dependency `protobufjs` (BSD-3-Clause): a regular one, because dependency-cruiser treats `src/fakes` as shipped code. Both licences are already allowed; the gate checks the whole tree. The serializer is a `0.x` package, pinned exactly in the catalog; if its input type needs `@opentelemetry/api` or `sdk-trace-base` types, V4-0 declares them too and S4 says so. dependency-cruiser treats the package as an adapter: it imports only `seams`, and only `wiring.ts` imports it.

## 6. Data model

One forward-only migration (`-- Up Migration` on line 1, no other marker line). The prefix is provisional:
```
20261203000000000_observation.sql
  person_ids:    opaque_id uuid PK DEFAULT gen_random_uuid(), forge_id bigint NOT NULL UNIQUE, created_at
                 GRANT SELECT, INSERT, DELETE TO asf_service          -- the ID-to-person row (telemetry)
  factory_state: export_cursor bigint NOT NULL DEFAULT 0
  briefs:        redacted_at timestamptz NULL;  CHECK (redacted_at IS NULL OR body = '{}'::jsonb)
  run_text:      no new check (see below); UPDATE clamps expires_at of older rows to created_at + 30 days
  run_log:       CREATE OR REPLACE FUNCTION run_log_append_only(): UPDATE, TRUNCATE refused as before;
                 DELETE allowed only when OLD.at < now() - interval '12 months'
                 GRANT DELETE ON run_log TO asf_service;  CREATE INDEX run_log_at ON run_log (at)
```
- **The trigger function** serves the row trigger and the `TRUNCATE` statement trigger: it tests `TG_OP` before it touches `OLD` and returns `OLD` for an allowed delete (a `NULL` return would skip the delete silently). It reads no table. Nothing references `run_log`, so a delete cascades nowhere.
- **No `run_text` check.** `created_at` is the database's `now()` and `expires_at` comes from the service's `Clock`: a check tying them fails under a moved test clock and, by milliseconds, inside a transaction. The constant and 3.4's backstop enforce the 30 days instead.
- `person_ids` gets `REVOKE ALL … FROM PUBLIC` like every v0.1 table.

The digest and the backlog are computed on read. No digest, span or alert table.

## 7. Safety and privacy invariants

Tests are `inv-NN`; numbers continue v0.3 §7 and are provisional.

| # | Invariant | Enforced by | Test |
|---|---|---|---|
| 29 | Only allow-listed fields leave (telemetry 2) | Typed attrs; `guard.ts` drops and counts any key outside `ATTRIBUTE_ALLOW_LIST` and any value that fails its pattern, resource attributes included | One refusal per key class. `telemetryContract`. Random `data` objects yield no unknown key |
| 30 | No text in traces | The exporter reads `run_log` and fixed run columns only, and never calls `getText` | E (an): canaries (an email, `sk-ant-…`, a sentence, a file path, a URL path, the owner's login) planted in the request, brief, step output and `stderr` appear in no collector payload |
| 31 | No per-person data leaves or is counted | `user.id` is the opaque ID; no pattern admits a login, email or forge ID; `DigestView` is strict | Schema test: no person key. E (an), (ar) |
| 32 | Export never touches a run (telemetry 3) | Rows are written first; the tick runs on its own timer, outside every run transaction, and never throws; the cursor waits for in-flight writers | E (ao). Store: a row committed late, below a newer visible row, is still exported |
| 33 | The key is the service's only | Headers come from the environment; never in a run's `env`, a log row, `config`, health or an error | Unit: `Route.prepare` and the sandbox `env` hold no `OTEL_*`. Snapshot of health and `config` |
| 34 | Text is gone after 30 days and the record stays | 3.4 and its database-clock backstop; `TEXT_TTL_DAYS` | Store: after 31 days the text row is gone, the brief body is `{}` (amended by the undo of factory line V1: an accepted undo keeps `undo`, which holds no text), every log row and `sha256` remain. E (ap) |
| 35 | The log loses only what is past retention, and loses all of it | The trigger of §6; no `UPDATE` path | Store: deleting an 11-month row, `UPDATE` and `TRUNCATE` are refused for owner and service; a 13-month row goes, sent or not. E (au) |
| 36 | What a digest sends is counted and checked | `unverified` is a number; three rows at most; posts are fixed fields with no title, masked again in the door | Snapshot per door. E (aq) |
| 37 | Nothing read from the backend acts (telemetry 4, decision 26) | The adapter has no read call; the response body is parsed for one count | Unit: a response carrying instructions or a redirect changes nothing |
| 15, 16 (extended) | New events hold no free text; missing data fails closed | Event shapes; expired text, an unreadable cursor or a bad week refuses | Unit per reader |

**Accepted, not passed.** Run-log rows hold forge numeric IDs in `actor` and `data`, and `work_items` holds a login. They never leave the store, but dropping a `person_ids` row does not yet anonymise them (§13, call 4). Text the service already published to the forge (pull request bodies, review brief comments) stays there: it is the repo's record, outside this job. On Hobby, traces stay until the owner deletes them (§11).

## 8. Work packages

Rules as v0.1 §14 and v0.2 §8: after wave A, a change to `api`, `seams`, `context.ts`, a manifest or a migration is V4-0's own pull request, merged first.

| ID | Owns | Builds | Needs | Acceptance |
|---|---|---|---|---|
| **V4-0** Contracts | `packages/api/**`, `packages/seams/**`, `packages/service/src/context.ts`, `packages/store/migrations/**`, the root files of §4, the scaffold of `packages/telemetry-otlp` (`package.json`, `tsconfig.json`, an empty `src/index.ts`), one new file `packages/store/src/observation-migration.test.ts` (V4-1 owns it afterwards), and, in the same pull request only, throwing stubs or placeholder entries where a widened type breaks another package (`store/src`, `spec/src`, the three doors' `digest` handlers, `service` wiring, an empty `observe` module that registers `digest`) | §5, §6 | v0.3 done, every v0.1 to v0.3 test green; S4 | `tsc` passes across the workspace; the licence gate and dependency-cruiser pass. The migration applies over a v0.3 database with rows. The fake decodes a hand-written request. Human-merged |
| **V4-1** Store | `packages/store/src/**` | §4's queries | V4-0 | inv-34, inv-35. The cursor never passes an unsent row: a test holds one writer open while a later row commits (3.1). Every log insert takes the shared lock. `opaqueId` is stable under concurrent first use |
| **V4-2** OTLP adapter | `packages/telemetry-otlp/src/**` | 3.1 steps 3 to 7 | V4-0 | `telemetryContract` on the fake: inv-29, inv-37. A replayed row yields the same IDs. `http://` to a non-loopback host is refused |
| **V4-3** Explain | `packages/spec/src/**` (not `generated/`) | 3.3 | V4-0 | Every leaf of the four spec examples has an origin. A bounded value names its ceiling. Rows equal the service's `EffectiveConfig` |
| **V4-4** CLI | `packages/cli/**` | `digest`, `explain`, `--diff`, the status line | V4-0 | Temp git repos: `--diff` prints only changed rows |
| **V4-5** MCP and Slack | `packages/mcp/**`, `packages/slack/**` | The tool, the command, the weekly template | V4-0 | The tool schema equals the catalogue's. No post holds a text field (inv-36) |
| **V4-6** Export | `packages/service/src/observe/export*.ts` | The tick and the row-to-attrs mapper; exports `createExporter(ctx): Exporter` | V4-0 | On `RecordingTelemetry`: a test per `EXPORT_MAP` entry; parent rules; inv-32 with a throwing seam |
| **V4-7** Digest | `packages/service/src/observe/digest*.ts` | 3.2; exports `createDigests(ctx): Digests` | V4-0 | A table test per heartbeat rule and small-count window. An empty week renders counts of 0 |
| **V4-8** Retention | `packages/service/src/observe/{retention,index}.ts` | 3.4, 3.5, the module export | V4-0 | Fake clock: sweeps are idempotent; a live run's brief is redacted only after it ends |
| **V4-9** Wiring and e2e | `packages/service/src/{wiring,health,loop,config}.ts`, `e2e/**` | Adapter choice by environment; the observe timers, apart from the run loop (3.1); health; §9 | V4-1 to V4-8 | Every scenario, v0.1 to v0.4, green locally and in CI |
| **V4-10** Setup | `scripts/poc-setup.sh`, `scripts/poc.sh`, `README.md` | §4 scripts row | V4-2 | `shellcheck`. `--no-otlp` runs clean twice. The headers file is created 0600 and never echoed |

| Wave | Who | Rule |
|---|---|---|
| S4 | The owner (§12) | Results in `core/spikes/s4/RESULTS.md` before V4-0 |
| A | V4-0 | Merged by the owner before wave B |
| B | V4-1 to V4-8, in parallel | Cross-module calls go through `context.ts`, stubbed in unit tests |
| C | V4-9, V4-10 | Fixes go back to the owning package |
| D | The owner's manual run (§10) | Closes v0.4; starts the H5 clock |

## 9. Tests and end-to-end scenarios

Build rules are v0.1 §14 and §15, unchanged. The collector fake listens on loopback inside the test process: no test opens a network connection, and CI gains no job, secret or Langfuse account.

Scenarios after v0.3's (z) to (am):
- **(an)** A full run with canaries planted, the host name and an extra `OTEL_RESOURCE_ATTRIBUTES` key among them. The collector holds one trace: root, steps, `generation`, `brief.accepted`, `merge.decision`, `run.end`. Every key is allow-listed, `user.id` is a UUID, and no canary appears.
- **(ao)** The collector is down for a whole run, then returns. The run merges on time; health and the digest show the backlog; the refill arrives in order, with the same span IDs on a replay.
- **(ap)** The clock moves 31 days. `brief` answers `text-expired`; the request, report and review text rows are gone; `status <key>` still lists every log event; `retry` is refused.
- **(aq)** A week with five merged changes, one limit failure and four items waiting. `digest` is equal on all three doors, shows three "Needs you" rows and "1 more", and `unverified: 0`. The Slack post happens once across a restart of the door and of the service, and holds no title.
- **(ar)** A `publish.refused` and a refused MCP token: two `guardrail` spans at `WARNING`, the second on the `factory` trace with no `user.id`.
- **(as)** No endpoint: no socket opens, the cursor follows the log, health says `export: off`.
- **(at)** `explain --diff` on a pull request that lowers `maxOpenPRs`: one changed row with both origins.
- **(au)** Rows are planted with `at` 13 months back (the trigger and `pruneLog` use the database clock, which a test clock cannot move). They are pruned, sent or not, and `log.pruned` counts the unsent ones; every newer row remains.

## 10. Exit check

1. Every acceptance test of §8 and scenario of §9 is green in CI.
2. On ring 0, with the owner's real Langfuse project (the roadmap's exit):
   - **Langfuse holds no text.** The owner searches the project for phrases from three real briefs and reads one trace, attribute by attribute, against telemetry's table.
   - **The digest shows `unverified` only as a count**, on CLI, MCP and Slack.
   - **A text row older than 30 days is gone and its log row remains**: on the first real row to reach day 31.
3. Telemetry spikes 2 to 5 are recorded (§12).
4. The Slack door posted one week's digest, and one `.factory/` pull request carried an `explain --diff`.
5. The H5 clock's start date is written down. Its result is not this rung's exit.

## 11. What stays manual

- Creating the owner's Langfuse organisation and project (Cloud Hobby, EU) and an ingest key; writing the headers file.
- Spike S4, and reading traces.
- Deleting traces in Langfuse: Hobby has no retention setting, and the service holds no key that can delete.
- Adding the workflow that posts `explain --diff` on `.factory/` pull requests (a `.github/` change, the owner's).
- Rotating the ingest key yearly and after a factory-level kill.
- Deleting old database dumps: they hold text for their own lifetime (runtime).

## 12. Spike S4 (the owner, by hand, before wave A)

Telemetry spikes 2 to 5, against the real Langfuse project with a hand-built OTLP body.

| # | Question | If "no" |
|---|---|---|
| 2 | Does a zero-length root span plus a later `run.end` render as one readable trace? | Send the root only at the end; a waiting run is then seen in `status` only |
| 3 | Can `level` be filtered and counted per day? | No Langfuse alert later; the digest count stands alone (it already does on Hobby) |
| 4 | Does Langfuse price a `generation` from model and tokens? | Number 6 stays harness-reported; revisit at v0.7 |
| 5 | Are spans backdated by hours or days accepted, and does a re-sent span ID replace the first? | Refill is capped at the accepted age, with one digest line for the gap. If re-sends duplicate, the cursor moves before the post |

## 13. Owner choices

| # | Call | Recommendation |
|---|---|---|
| 1 | OpenTelemetry's serializer as a dependency, or a hand-written protobuf encoder | The dependency (value 4), without the SDK tracer: spans are built from rows |
| 2 | A `telemetry-otlp` package, cut as empty in v0.1 | Add it now: it has a named use, and the adapter rule keeps the dependency out of the service code |
| 3 | A brief body older than 30 days while its run is still live | Skip it until the run ends; the next sweep redacts it. A waiting run expires after 14 days, so the delay is bounded |
| 4 | Forge IDs in existing log rows and the login in `work_items` | Leave them on ring 0, where the only person is the owner. Rewrite to opaque IDs before a second person exists (v0.8), with deletion on request |
| 5 | The 12 months (decision 27 gives the owner a veto), state rows, and a row still unsent at 12 months | Keep 12. Prune `run_log` only; the PoC ends before any state row is that old. Delete the unsent row and count it: the backlog was on health and in every digest for a year, and the number is decision 27's |
| 6 | Service pages for the `ERROR` cases | With v0.6. Only `isolation.unavailable` can occur today, and v0.1's Slack notice already reports it |
| 7 | The other *(ours)* defaults: export tick, hourly sweep, Monday post, the headers file | Keep |
| 8 | v0.6 before v0.4 and v0.5? | The roadmap's one swap, decided at v0.3's exit. This plan needs nothing from v0.5 to v0.7 |
| 9 | Number 3 without a hotfix rule (3.2) | Reverts only, labelled so. Add hotfixes when onboarding's rule is written down as a script |
| 10 | Run-less steps (triage, session `verify`) in traces | On the day's `factory` trace, so their cost is visible. The other choice is not to export them |

## Review changes

Review of 2026-11-30 against the roadmap, telemetry, delivery, runtime (retention), decisions 13, 26 and 27, the reviewed v0.1 to v0.3 plans and the wave-0 code (`api`, `seams`, the initial migration, `context.ts`, `.build/notes`). Numbering was checked and stands (see the note at the top).

| Issue | Fix |
|---|---|
| **Blocker, safety.** The cursor could pass a row whose transaction committed late: a security event would never be exported | 3.1 step 2: an advisory lock bounds each batch; inv-32; V4-1 test |
| **Blocker, privacy.** `DELETE` needed "already exported": with a failing endpoint, rows holding forge IDs outlived decision 27's 12 months without limit | 3.5, §6, inv-35, (au): age only; `log.pruned {rows, unsent}`; §13 call 5 |
| **Blocker, privacy.** `OTEL_RESOURCE_ATTRIBUTES` and serializer defaults could send a host name or other keys outside the allow-list | 3.1 step 7: a fixed resource; inv-29; (an) |
| **Blocker, build.** The `run_text` check tied the database clock to the service clock: inserts fail under a moved test clock and inside a transaction | §6: check dropped; 3.4 step 1: a database-clock backstop; inv-34 |
| **Blocker, build.** The trigger and `pruneLog(now)` used different clocks, so (au) could not pass; the shared trigger function's `OLD` and return value were unstated | 3.5, §6, (au) |
| **Blocker, build.** "The service posts to Slack": the service has no Slack client and `digest` could not write its marker | 3.2: the door claims the post with `claimPost`; §5; (aq) |
| **Blocker, build.** Number 3 had no input: the `Forge` seam lists no merged or reverted pull request | 3.2: reverts from the mirror and `mergeSha`; §13 call 9 |
| **Blocker, build.** Widened types (`Telemetry`, `StoreQueries`, `SpecApi`, `ACTIONS`, `ServiceContext`) break `tsc` outside V4-0's paths; the migration test had no owner; `telemetryContract` already exists; `protobufjs` as a dev dependency fails dependency-cruiser | V4-0 row; §5 |
| A permanent `4xx` blocked the cursor for ever; `export.failed` was written every tick; a hanging endpoint could delay the run loop | 3.1 step 2; V4-9 |
| Steps with no run had no trace; the `factory` trace had no root; `commitsExported` had no source | 3.1 steps 3 and 4; §5 seams; §13 call 10 |
| A refused stranger would get a `person_ids` row; the log's `actor` column holds a forge ID | 3.1 step 6 |
| "Needs you" rows and the Slack post could carry titles; `status` was said both to refuse and to list events after expiry | 3.2, §5 `DigestView`, inv-36; 3.4 step 3 |
| Delivery's footer, "every run counts", the flat-rate label and the PoC meaning of "released" were missing | 3.2 |
| Forge-held text and Hobby traces were not named as outside expiry | §7, accepted |

