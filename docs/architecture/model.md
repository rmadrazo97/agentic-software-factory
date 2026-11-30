# Architecture model

> Single source for the diagrams and the control panel. Design phase: nothing is built. Paths are design folders under `docs/` (each a `README.md`); F-numbers are in `research/findings/`; status is from `research/SCOPE.md`.

## 1. Components

| ID | Name | One line | Kind | Design | Findings | Scope items |
|---|---|---|---|---|---|---|
| C1 | Doors | CLI, remote MCP and chat: thin clients of one API with the same actions (`request`, `accept`, `ask`, `raise`, `replay`); `factory start` launches a person's own agent | door | `adr/0003`, `model-access` | F-004, F-005, F-025 | CLI, MCP, chat, setup by size, everyone builds |
| C2 | Factory service | Headless: queue, gates, merge tiers, digest, apply, checkout and publish, kill switch, heartbeat script. One image | service | `runtime`, `signals`, `agent-requests`, `delivery`, `cost` | F-003, F-006, F-008, F-011, F-012, F-014, F-022, F-024 | lanes, ownership, digest, autonomous merge, intake, trace, budgets, heartbeat |
| C3 | Run store | Postgres: run table, run log (the audit record), credential registry, per-run spend | store | `runtime`, `identity`, `telemetry` | F-011, F-013, F-016 | agent runtime, attribution, run tracing |
| C4 | Sandbox and runner | Disposable microVM per run holding a pinned harness and the app; no credentials, no telemetry | sandbox | `runtime`, `agents`, `security` | F-011, F-019, F-015, F-007 | sandboxes, runners, booting client apps, model and harness updates |
| C5 | Run proxy | One Envoy per sandbox, outside it: the only way out; injects model and test credentials; counts spend | proxy | `identity`, `runtime`, `model-access`, `cost` | F-013, F-015, F-024, F-025 | agent credentials, zero trust, cost per change |
| C6 | Factory as code | `.factory/` in the client's control repo: Factory, Agent, Policy, lock, model map, value files | client-owned | `factory-as-code`, `adr/0004` | F-009, F-010 | factory as code, stacks as code, data boundaries, approvals by risk |
| C7 | Core pack | `implementer` and `sre` agents plus skills: triage, interview, spec, plan, verify, onboard, new-product, raise, context-review, shadow | skill-pack | `agents`, `onboarding`, `new-product`, `shadowing` | F-001, F-008, F-010, F-017, F-019, F-028 | roles, skills, specs, onboarding, history analysis, new product, shadowing, QA gates |
| C8 | Context | Markdown in the client's git (`AGENTS.md`, `context/**`, decisions); certified by merge; asked with checked quotes | client-owned | `context` | F-018 | shared context, company knowledge, living context, data context, self-improvement |
| C9 | Forge, CI, tracker | The client's GitHub, CI (deploy, release step, `code-health`, licence check, script sensor), tracker and support tool | client-owned | `signals`, `code-health`, `compliance`, `identity` | F-014, F-023, F-021, F-007 | customer signals, code health, checks, visual evidence |
| C10 | Model providers | Anthropic API (default), OpenRouter, cloud on request; client-owned metered account, one model ID per tier | external | `model-access`, `cost` | F-025, F-024 | provider terms, benchmarks and routing |
| C11 | Telemetry backend | Langfuse by default, fed by OTLP from the service with fixed fields only; never read back | external | `telemetry` | F-016 | telemetry |
| C12 | Kit and add-on packs | Compliance sheet and cover pages, CI templates, launch table, security pack; our firm's operator rules | skill-pack | `compliance`, `security`, `operator-model`, `value`, `business` | F-015, F-020, F-021, F-026, F-027 | compliance, legal, security agents, operator model, on-call, proving value, business |

## 2. Overview connections

| From | To | Label | Crosses boundary |
|---|---|---|---|
| C1 | C2 | door actions | yes |
| C2 | C3 | run rows, log | no |
| C2 | C4 | create, files, destroy | yes |
| C4 | C5 | all egress | yes |
| C5 | C10 | model calls, keyed | yes |
| C5 | External hosts (no component) | package registries, read-only; `allowHosts`. Never the forge | yes |
| C2 | C5 | load credentials, stop | no |
| C2 | C9 | checkout, publish, merge | yes |
| C9 | C2 | webhooks, CI, alerts | yes |
| C9 | C6 | protected-branch read | no |
| C6 | C2 | apply merged state | yes |
| C7 | C6 | pinned by lock | yes |
| C8 | C2 | read at the protected-branch commit; reaches C4 only in the service's checkout (`putFiles`) | no |
| C2 | C11 | fixed-field spans | yes |
| C1 | C10 | person's own seat | yes |
| C12 | C9 | templates, human-committed | yes |

## 3. Trust boundaries

| Zone | Components |
|---|---|
| Person's machine | C1 (CLI, own agent, shadow prep script) |
| Factory service (one host per client) | C2, C3, C5 |
| Sandbox | C4 |
| Client accounts, CI, forge | C6, C8, C9, installed C7 |
| External providers | C10, C11; pack sources (C7, C12) |

| Boundary | Rule | Design |
|---|---|---|
| Person → service | Gates are server-side; accept needs a forge-authenticated session | `adr/0003`, `security` |
| Person → service | Non-member items start no run except triage until a member accepts the brief | `signals` |
| Service → sandbox | Runs read the approved brief only; files move by `putFiles`/`getFiles`; no host mounts | `signals`, `runtime` |
| Sandbox → service | Everything coming out is data; never executed, never widens rights | `security` |
| Sandbox → network | Proxy is the only route; default-deny; `egress: open` refused with private code | `runtime`, `security` |
| Proxy → providers | Service-injected key or federated token only; no subscription login; pinned model, no fallback | `model-access`, `security` |
| Service → forge | No forge credential in the sandbox; publish only to the run's branch and PR; a run never approves or merges | `identity` |
| Forge → service | Policies, `CODEOWNERS` and lock read from the protected branch, never the PR head | `factory-as-code` |
| Service → production | Runs never get a production credential; deploy is the client's CI | `identity`, `new-product` |
| Service → telemetry | Fixed attributes only; export never blocks a run | `telemetry` |
| Run → later run | Nothing carries over except the branch, the PR or a raised request | `security` |
| Our firm → client | Per-client 30-minute host grant; we never merge `.factory/**` alone | `operator-model` |
| Client → client | One factory per client; nothing shared; learning only through packs | `adr/0001`, `security` |

## 4. Lifecycle of a work item

| # | State | Entry | Exit | Human gate |
|---|---|---|---|---|
| 1 | Created | Member request, signal on a tracker item, agent `raise` (under caps), or event trigger | Triage starts | — |
| 2 | Triaged | `core:triage` (no tools) drafts a brief and picks a route: Direct, Brief, Spec, Program (F-008) | Brief ready | — |
| 3 | Awaiting accept | Brief shown in the "Needs you" digest (max 3, checked evidence) | Accept or close; an undecided agent raise expires at 14 days (private raises never expire) | **Accept**: member approves brief text, becomes accountable; level (Ship, Build, Propose) sets the lane |
| 4 | Queued | Accepted brief stored; app trigger allowed; budget and `maxOpenPRs` have room | Worker claims the run | — |
| 5 | Running ⇄ waiting | Sandbox and proxy created; waiting destroys them | Green checks, or a limit | Answers to parked questions |
| 6 | In review | PR with evidence and a brief written in a fresh session | Merge tier decided by fixed checks (F-006) | **Auto-merge**: none. **Approve-merge**: one click. **Full review**: human review |
| 7 | Merged | Service merges after tier checks; tracker status "Merged" | Production deploy | Always-human paths need a code owner |
| 8 | Released | Client CI step reads keys in deployed commits, completes the item | Person replies to the customer | **Go-live / deploy** is client-owned |

Terminal outcomes: **released** (completed), **cancelled** or closed by a person, **expired** (undecided raise, 14 days), **failed** (`limit` before green checks, to the digest), **rolled back** (item reopens). Sources: `signals`, `agent-requests`, `runtime`, `cost`, `delivery`.

## 5. End-to-end flows

**(a) Request to released change**
1. Person: asks through any door (`adr/0003`).
2. Triage skill: routes and drafts the brief (F-008).
3. Member: accepts on the accept screen, which lists credentials (`signals`, `identity`).
4. Service: checks out without denied paths, starts sandbox and proxy (`runtime`).
5. `implementer`: builds and verifies; service exports commits to the run's branch (`agents`).
6. Service: after green checks, a fresh session writes the review brief; fixed checks pick the tier (F-006).
7. Human or service: merges per tier (`factory-as-code`).
8. Client CI: deploys and marks the item released (`signals`).
9. Person: replies to the customer (`signals`).

**(b) Onboarding an existing codebase** (`onboarding`)
1. `core:onboard`: prints an estimate and waits for a person.
2. Skill: detects stacks, commands and apps; asks on ambiguity.
3. Skill: baselines build and tests as found; flags flaky tests.
4. Fixed scripts: history aggregates and secret scan, before any model call.
5. Skill: assesses readiness level 1–4 and proposes `Policy.apps` triggers.
6. Skill: drafts `AGENTS.md`, system map, `conventions` and `verify-<app>` skills.
7. Human: merges the control-repo PR, then the app PR; the app is live.
8. Human: merges later level changes to widen triggers.

**(c) Starting a new product** (`new-product`)
1. Skill and owner: one-page pitch; owner approves.
2. Person: client-owned accounts, region, branch protection.
3. Person: official scaffolder, one commit, CI added.
4. `core:onboard`: lists the app at level 2; human merges.
5. Runs: walking skeleton in test mode behind an access gate.
6. Runs: baseline checklist and `HANDOVER.md`; level 3, then 4.
7. Founder: go-live checklist, live keys, removes the gate.

**(d) Learning loop** (`context`)
1. Reviewer: corrects a run on its PR.
2. Run: adds a one-line lesson to the narrowest `AGENTS.md` in the same PR.
3. Run or `ask`: raises a gap with a suggested line; service checks the quote at `path@commit`.
4. Person: accepts the gap; a fix run works it.
5. Service: computes per-path counts with fixed scripts.
6. Curator (`core:context-review`, schedule lane): proposes edits of at most 20 lines, one open PR per repo.
7. Owner: merges, which certifies; context paths never auto-merge.
8. Skill or rule changes: factory-change proposal, shadow-compared by a person (`agent-requests`).

**(e) Model access routes** (`model-access`)
1. Person: picks the route by PR to the model map at onboarding (`cost`).
2. Anthropic API (default): client-owned Console organisation, workspace key held at the proxy, workspace spend limit.
3. OpenRouter: client's own vendor key (BYOK), concrete slug; the proxy fails closed on provider or model drift.
4. Proxy: strips inbound auth, injects the key, counts spend per call (`identity`, `cost`).
5. `factory start <item> --agent <name>`: launches the person's logged-in agent locally; the brief arrives only as an MCP tool result; work lands as a `session` PR.
6. Launcher: clears API-key variables; the person's seat pays; the factory never sees the login.
7. Personal mode (route `seat`): enabled for the owner's PoC only (decision 47), on the owner's own machine, repos and seat. For any client: refused until Anthropic confirms in writing and an isolation spike passes.

**(f) Security alert: browser scripts** (`security`)
1. Sensor (client CI, no model): hashes inventoried scripts and headers on a schedule.
2. Sensor: on change, opens its own "Unverified script change" PR for the script's owner.
3. Sensor: posts fixed fields to the `alert` trigger.
4. `sre` alert run: reads fixed fields and inventory only, never the script; publishes nothing.
5. Run: benign is counted in the digest; unclear is one `raise`; suspected malicious is one private `raise`.
6. Service: pages operator chat once per key for a private raise.
7. Person: accepts; the fix never auto-merges; a person opens any quarantine change.
8. Reviewer: records the lesson as an inventory line in a human-merged PR.

**(g) Shadowing a task into a production line** (`shadowing`)
1. Person: names one task and records a take.
2. Fixed script, on their machine: cuts frames and transcript, scans and masks; the person picks frames.
3. `factory start`: opens the drafting session on the person's own seat.
4. `core:shadow`: segments, labels, generalises, asks why; the person confirms.
5. Skill: drafts `SKILL.md` plus an outcome check in the client's CI, as a draft PR.
6. Person shadowed: reviews first; a second `.factory/**` owner merges.
7. CI and person: check self-test, no-skill baseline, five shadow runs at full review.
8. Human: attaches the skill to a lane by a later Policy PR.

**(h) Client engagement**
1. Engagement lead: paid Readiness Assessment, credited to month one (`business`, `operator-model`).
2. Operator and client: host in the client's cloud account, GitHub App, compliance sheet signed (`operator-model`, `compliance`).
3. Client: merges onboarding PRs, value criteria and baseline before the first lane opens (`onboarding`, `value`).
4. Service: lanes open by readiness level; queues sized by `maxOpenPRs` (`onboarding`).
5. Service: weekly heartbeat of at most eight numbers in the digest (`delivery`).
6. Service and client: value note at weeks 12 and 24: better, no better, cannot tell (`value`).
7. Client: four exit checks recorded in `HANDOVER.md` (`delivery`).
8. After exit: with no active owner for 8 weeks, nothing auto-merges (`delivery`).

## 6. Factory as code layers

| Layer | Holds | Changed by |
|---|---|---|
| `.factory/factory.yaml` (Factory) | Packs, policies, runners, lanes, apps | Human-merged PR |
| `.factory/agents/*.md` (Agent) | Role card, `extends`, skills, tools, runner | Human-merged PR |
| `.factory/policies/*.yaml` (Policy) | Levels, per-app triggers, readers and credential names, areas, merge tiers, ceilings, data boundaries, pack allowlist | Human-merged PR; can only tighten |
| `.factory/skills/` and packs (Pack) | Agent Skills `SKILL.md`; pack tag in `factory.yaml` | `factory install` |
| `.factory/factory.lock` | Pack commit and content hash | Generated, committed |
| Also under `.factory/` | Model map, `value/` criteria, baseline and notes | Human-merged PR |
| Service config (never in manifests) | Sandbox adapter, concurrency and size, backup target, credential registry values, tool and harness registrations, `OTEL_*` export target | Operator, once |
| Service invariants (no field) | No self-approval, no forge or production credential in a run, proxy-only egress, fail closed | Not configurable |
| Always human | `.factory/**`, `.github/**`, `CODEOWNERS`; accept; registering credentials and tools; kill switch; go-live. Never auto-merge: instruction and skill files, harness and MCP config, sandbox definitions, package-manager config | — |

CLI manifest verbs: `validate`, `install`, `explain`. Merging to the protected branch is the apply step (`factory-as-code`).

## 7. Status per component

| ID | Status | Note |
|---|---|---|
| C1–C11 | green | Every design item in SCOPE is green; several behaviours are marked *(spike)* in their designs |
| C12 | green, with yellow business items | Compliance, operator model and value are green (counsel reviews compliance before first use). Pricing, demand and competitors, and small-company evidence are yellow: first proposal in F-027, to validate in pilots |

No red items.
