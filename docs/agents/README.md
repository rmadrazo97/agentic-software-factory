# Agents and Runners — Design Draft v0

> Status: **draft for review** · 2026-11-29 · Closes scope items "Roles and agent specs", "Runners for the autonomous lanes" and "Absorbing model and harness updates". Research: F-001, F-004, F-006, F-007, S-102, S-165, I-017, I-020, I-028. Q21 has **no source records yet**: the upgrade section rests on those and on [security](../security/README.md), and is marked *(unverified)* where a provider fact is assumed. Builds on: [factory-as-code](../factory-as-code/README.md), [runtime](../runtime/README.md), [identity](../identity/README.md), [telemetry](../telemetry/README.md), [signals](../signals/README.md), [agent requests](../agent-requests/README.md), ADR-0002, ADR-0003.

## Summary
`core` ships **three agents**: `implementer`, `sre` and `reviewer`. Every other "role" in the research is a **skill**. An agent file is a short role card; procedures stay in skills and limits stay in Runner and Policy. A factory starts with **one runner**. A second pair (harness + model tier) is added only after it wins on **the client's own replayed work**: one new door action, `replay`, reruns approved briefs on a candidate runner, the score comes from fixed checks and telemetry cost, and a human merges the promotion (I-020). Version upgrades use the same path. Manifest delta: one optional Lane field.

## Service vs skill
| The service enforces (holds with no skill loaded, ADR-0003) | Skills decide |
|---|---|
| Which agent, runner, tools and skills a run gets, from the protected branch | How to triage, spec, implement, verify, review and raise |
| Exact harness version and the pinned model behind a tier; a run does not start if either is unavailable (no fallback, security invariant 6) | Which items to replay and how to read the score |
| Limits, ceilings, sandbox, egress | When to stop and ask |
| A review run exports no commits and can only raise the merge tier | What the reviewer brief says |
| A replay run never merges and never enters the digest | Whether a candidate is worth a pilot |
| Model, tokens and cost per call, from the proxy log | — |

People merge every `.factory/` change (always-human path) and change the model map.

## Roles
F-001 named Triager/SRE, Implementer, Reviewer and FinOps. A role becomes an **agent** only when it needs its own context, tools or runner. Otherwise it is a skill: portable across harnesses (I-017), and no extra prompt to maintain.

| `core` agent | Lane | Does | Never |
|---|---|---|---|
| `implementer` | development | Turns an approved brief into a pull request with evidence (F-007) | Approves, merges, edits `.factory/` |
| `sre` | maintenance | Alerts, CI failures, dependency and security updates, cleanup (F-006) | The same; no production credential (decision 7) |
| `reviewer` | both, after checks are green | Reads the brief and the diff in a fresh sandbox, checks the validation contract (I-023), writes the reviewer brief (I-021) | Writes code, lowers a tier (F-006) |

The reviewer is a separate agent because F-001 principle 8 and F-007 need a second context that never saw the implementer's reasoning, and agents never call each other (identity). It runs last, so its cost is spent only on changes that passed everything cheaper (F-001 principle 4).

**Skills, not agents:**

| Role in the research | Where it lives |
|---|---|
| Triager | `core:triage`, the lane's `intake` step: tool-less, outputs a draft brief only ([signals](../signals/README.md)) |
| Analyst, architect, planner | `core:interview`, `core:spec`, `core:plan`, loaded by the implementer or by a person's own agent (F-008) |
| QA, validator | `core:verify` and the per-app `verify-<app>` (F-007); the reviewer loads them |
| Onboarder, product starter | `core:onboard`, `core:new-product`, run by a person through a door |
| Observer, cleanup, security scan | `raise` skill plus a `schedule` trigger on the maintenance lane ([agent requests](../agent-requests/README.md)) |
| FinOps | Nobody: telemetry cost views and the digest |
| Runner scoring | `core:score`, run by a person through a door |

A client that wants an architect or a domain reviewer writes a local agent or takes one from a pack, as the `startup` example already does.

## How a role is specified
The Agent kind stays as it is. F-001's AgentSpec fields map onto existing places, so nothing is said twice:

| AgentSpec idea (F-001) | Where it lives |
|---|---|
| Identity, mandate, exit criteria | Agent Markdown body |
| Procedures | `skills` |
| Stack facts, commands | The app's `AGENTS.md` (onboarding) |
| Permitted paths | Policy `areas` and merge tiers |
| Runtime limits | Runner `limits`, Policy `ceilings` |
| Tools | `tools`, bounded by `ceilings.tools` |

**Body rules** (a checklist in the pack's contribution guide, not a schema):
1. At most 40 lines: who you are, what you deliver, what you never do, when to stop and ask, what "done" needs as evidence (F-001 principle 9).
2. Name skills, never repeat their steps.
3. No harness tool names, model names or vendor features (ADR-0002). The service writes the harness config (security).
4. No rule that the service enforces is stated as if the prompt enforced it: prompts explain, ceilings bound (I-003).
5. No client facts in `core` bodies. Clients change lists with `extends` and leave the body empty.

## Runners per lane
The path already exists: lane → agent → `runner`. No routing engine and no per-task model choice: the model decides inside a run, and plain manifests decide which pair runs (I-026).

- **Day one: one runner, `default`.** OpenCode (MIT, many providers [S-097]) on `tier/coding-mid`. All three agents use it.
- **Tier names** in `core` are three: `tier/coding-small`, `tier/coding-mid`, `tier/reasoning-high`. The deployment's model map binds each to one **exact model ID** on the pinned provider and plan (security) *(unverified: every provider offers dated IDs)*.
- **A second runner needs evidence.** The best harness depends on the model [S-102], and harness changes drove most gains in 4 of 5 domains [S-165], so public benchmarks do not transfer. Typical second runners, each added only after a replay: a cheaper pair for dependency updates, a stronger pair for the reviewer.
- **Choosing a harness:** open source first; runs headless in the sandbox with service-written config; reads Agent Skills (I-017); reports cost and turns; manages its own context well [S-165].

## Scoring a pair: replay
**One action, `replay <work-item> --runner <name>`** (Ship level). The service starts the item's original lane and agent on the named runner, from the **approved brief and the app commit the original run started from**. Both are already stored: the brief at approval, the commit as `factory.app_commit`. Run logs last 30 days, so the replay set is the last 30 days of the client's own work, plus items still in flight (shadow on live work, I-028).

- The answer is not in the checkout, and the sandbox has no forge credential: held-out by construction [S-165].
- The run publishes a draft pull request on `factory/replay/**` so client CI runs. The service never merges it and closes it after scoring. It does not count against `maxOpenPRs`.
- Spans carry the existing environment value `pilot`, so production cost views stay clean.
- The candidate is an ordinary `runners.<name>` entry, merged by a human and bounded by `ceilings`.

**Score** (`core:score` builds the table from the service's records; it judges nothing):

| Measure | Source | Trust |
|---|---|---|
| Passed: required checks green, run `done` within limits | Service, CI | Truth |
| Regressions: items the incumbent passed and the candidate failed | Paired per item | Truth |
| Cost and tokens per passed change | Proxy log (telemetry) | Truth |
| Limit stops, denied actions, wall-clock time | Run log | Truth |
| Diff size against the merged original (I-025) | Git | Advisory |
| Reviewer brief on five items, read by a person | Reviewer run | Advisory |

**Promote rule:** no regression that a person has not read and accepted, and cost per passed change not higher unless the pass count rose. The rule is paired because small samples show no more. Promotion is a human-merged change to `runners` (I-020, decision 10). The score table goes in the pull request. Rollback is `git revert`.

Skill and prompt changes cannot be replayed (only the protected branch is applied); they keep shadow agreement on live decisions (F-006 implication 5).

## Upgrades: pin, then pilot
1. **Pin.** `harness.version` is exact; a tier maps to an exact model ID. Nothing floats, so nothing changes under a client unannounced.
2. **Propose.** The update bot that already opens pack pull requests opens one adding the new pair as `runners.next`, after the same 7-day age (security). A new model first gets a temporary tier, `tier/<name>-next`, in the model map and in `ceilings.models`.
3. **Pilot.** A person replays the default set and `core:score` posts the table.
4. **Promote.** A second pull request bumps the live runner and removes `next`. For a model, a person repoints the tier in the model map.
5. **Forced changes.** A provider retiring a model, or a security fix in a harness, skips the wait but not the replay; a five-item replay is the floor. The digest shows any pin with a known end date *(unverified: providers publish dates in a readable form)*.

Across clients: each factory pilots on its own work. We run every upgrade on our own factory first; that only tells us what to propose, never what to promote, and no client data moves (decision 14).

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Runners | `default` | `default`, plus one after a replay | Per lane, each after a replay |
| Replay set (our default) | 10 items | 20 | 30, spread over apps |
| Who replays and merges | The founder | Two people | Code owners |
| Upgrade rhythm | When the bot proposes; batch monthly | The same | Client's change calendar |

## Proposed delta
| Where | Change | If refused |
|---|---|---|
| Manifest, Lane | One optional field, `review` (Agent ref). The service runs it once the fixed checks are green | The brief comes from `core:verify` inside the implementer's run; plan-stripped review is lost |
| Service | One action, `replay`, and one invariant: "a replay run never merges, never enters the digest and counts against no review budget" | No per-client scoring; upgrades go live unpiloted |
| Telemetry | None: `pilot` is set per run instead of per deployment | — |

No new kind, no ceiling, no promotion field (stays deferred), no routing table.

## Open questions and spikes
1. *(spike)* The four harness types run headless with service-written config and load the same skills unchanged.
2. *(spike)* Replay from a 30-day-old commit: package drift and the 7-day release age may break installs.
3. Read Q21 sources (provider deprecation policies) before this leaves draft.
