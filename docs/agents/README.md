# Agents and Runners

> Final design, 2026-11-29, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Research: Q21 (S-388 to S-393; S-389 to S-393 are partial reads, S-392 abstract only), F-001, F-006, I-017, I-020, I-028. Builds on [factory-as-code](../factory-as-code/README.md), [runtime](../runtime/README.md), [identity](../identity/README.md), [security](../security/README.md), [signals](../signals/README.md), [telemetry](../telemetry/README.md) and [agent requests](../agent-requests/README.md). It points to their invariants and does not repeat them.

## Summary
`core` ships **two agents**, `implementer` and `sre`. Every other role is a skill. No agent reviews or approves: fixed checks and people decide what merges, and a review brief written in a fresh sandbox can only ask for more review. A factory starts with **one runner**, pinned exactly. A new harness or model is a **candidate runner**. It is scored on the client's own past work by one action, `replay`, which publishes nothing and is graded by tests the candidate never saw. A person promotes it by merging a `.factory/**` change. Manifest delta: none.

## Service vs skill
| The service enforces (holds with no skill loaded, ADR-0003) | Skills and people decide |
|---|---|
| Which agent, runner, tools and skills a run gets, from the protected branch | How to triage, spec, implement and verify |
| Exact pins: harness by digest, one model ID per tier. No start without both | Which candidate to try, and when |
| The step after green checks starts with no harness session | What the review brief says |
| A replay run publishes nothing; a fixed grader scores it | Whether the score justifies promotion |
| Cost and tokens per call, from the proxy log | — |

People merge every `.factory/**` change and edit the model map.

## Roles
A role becomes an agent only when it needs its own tools, skills or runner. Otherwise it is a skill, portable across harnesses (I-017).

| `core` agent | Lane | Delivers | Never |
|---|---|---|---|
| `implementer` | development | A pull request with evidence, from an approved brief | Approves, merges, edits `.factory/` |
| `sre` | maintenance | Fixes for alerts, CI failures, dependency and security updates. An `alert` run with no work item publishes nothing: at most one `raise` (signals 3; [security](../security/README.md)) | The same; holds no production credential (decision 7) |

| Role in the research | Where it lives |
|---|---|
| Triager | `core:triage`, the lane's `intake` skill ([signals](../signals/README.md)) |
| Analyst, architect, planner | `core:interview`, `core:spec`, `core:plan` |
| Reviewer, QA | `core:verify` and the per-app `verify-<app>` |
| Observer, security scan | The `raise` skill on a `schedule` trigger |
| Curator | `core:context-review` on a `schedule` lane ([context](../context/README.md)) |
| FinOps, runner scoring | Nobody: telemetry views and the `replay` table |

A client that wants an architect writes a local agent or takes one from a pack.

**Role card.** The Agent kind is unchanged. The body has at most **40 lines**: who you are, what you deliver, what you never do, when to stop, what evidence "done" needs. It names skills and never repeats them. It names no model, harness or vendor (ADR-0002) and no client facts. The limit is a lint in the pack's CI, not a schema rule. Stack facts live in the app's `AGENTS.md`, limits in Runner and Policy.

## Review
- Merge is decided by merge tiers (fixed checks) and people. A run never approves or merges (identity 6).
- When checks are green, the run resumes in a new sandbox from branch, brief and run log (runtime). The service restores **no harness session**, so `core:verify` reads the change without the plan that produced it and writes the review brief.
- The service then sets the status `factory/verify`. The `core` policy lists it in `mergeTiers.*.require`. A missing, failed or limit-stopped step leaves it unset, so the change gets full review.
- The brief is **advisory**: same model, same harness, and a diff can fool it. It can raise a tier, never lower one.

## Runners
- **Day one:** one runner, `default`: OpenCode on `tier/coding-mid`, for both agents. `core` names this tier only.
- **A pin is exact.** `harness.version` maps to one registered digest with auto-update off, as tools do (security 7). A tier maps to one exact model ID [S-388]; local weights are pinned by digest. Preview models are not mapped: their notice can be two weeks [S-388].
- **A map entry is write-once.** A new model gets a new tier name (`tier/coding-mid-2`), so every model change is a diff to `runners.<name>.model`. `core` sets no `ceilings.models`; a client lists its tiers locally.
- **A second runner needs a score.** The harness moves results as much as the model, and cost far more, so public rankings do not transfer [S-392, S-393].

## Scoring: replay
`replay --runner <name>` (Ship level; the caller is the requester) reruns past work on the candidate and on the incumbent, in the **same sandbox and limits** [S-391].

- **Set:** the newest merged items of the last 30 days that have an approved brief and merged test changes, including ones a person had to finish. Private and cancelled items are excluded. Each pair runs every item three times [S-390]. The set is fixed before the first run [S-389].
- **Run:** the item's agent starts from the stored brief and `factory.app_commit`. It has no work item, so it publishes nothing (signals 3): no branch, no pull request, no client CI. It has no `raise` tool. Rows expire with the original.
- **Grade (held-out):** in a fresh sandbox with no model, the service adds the merged change's test files to the candidate's diff and runs the baseline test command ([onboarding](../onboarding/README.md)). The tests were never in the checkout, and the sandbox cannot reach the forge.
- **Bounds:** only tiers on the accepted provider and plan (security 6); `dataBoundaries` apply. At most 200 runs per set, each inside the Runner's `limits`; the worst-case cost is shown first. Replays wait behind live work, and the digest shows their spend. Spans carry `factory.trigger: replay`.

| Measure | Use |
|---|---|
| Items passed 3 of 3, per pair | Decides |
| Regressions: incumbent passed, candidate did not | Decides; a person reads each |
| Cost and tokens per passed item | Decides |
| Cost of failed items; highest cost of a passed item | Shown; the second sizes `maxBudgetUsd` ([cost](../cost/README.md)) |
| Sandbox and install failures | Shown apart, never counted as fails [S-391] |
| Sample size and its bound (no regressions in 10 still allows about one in four) | Printed |

**Promote rule (our default).** No unread regression. Passes higher by three items or more; or within two (a tie [S-392]) and cost lower. Otherwise keep the pin. Under ten items the table is advisory.

## Upgrades
1. **Propose.** The pack update bot or a person opens a pull request adding `runners.next`, after the 7-day release age (security). One variable changes: harness or model [S-392]. A new provider first needs the compliance sheet.
2. **Score.** A person runs `replay --runner next`.
3. **Promote.** A second pull request sets `runners.default` to the candidate and removes `next`, with the table in it. Rollback is `git revert`: the old pin stays registered.
4. **Retirement.** Providers give at least 60 days [S-388]. The model map carries `retiresOn`; from 60 days out the "Needs you" digest shows the pin every time. A forced move needs a five-item replay and no unread regression. **There is no automatic fallback:** past the date, runs queue (security 6).

Skill and prompt changes are not replayed; they use shadow agreement on live decisions (F-006, I-028). We try each upgrade on our own factory first. That decides what to propose, never what a client promotes.

## Invariants
Existing: identity 6; signals 2 and 3; security 1, 2, 6 and 7; runtime 4; agent requests 1 and 2. New:
1. The step after green checks starts with no harness session.
2. A harness runs only as registered, by digest; a model ID behind a tier never changes.
3. A replay run has no work item, no `raise` and no forge effect, and waits behind live work.
4. A replay is graded only by the service, with tests from the merged original.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Agents | `core` two | + local agents on a named need | + pack agents |
| Runners | `default` | `default`; one more after a replay | Per lane, each after a replay |
| Replay set | 10 items | 20 | 30, across apps |
| Upgrade path | Merge `next`, run `replay`, read one table, merge or close; monthly at most | Two people | Code owners; change calendar |
| Too few items | Under 5: keep the pin. If forced, the founder reads every pull request (nothing auto-merges) | The same | Not expected |
| Providers | One | One | A second only with the compliance sheet |

## New surface
One door action (`replay`), one grader step, one status (`factory/verify`), one trigger value in telemetry, one model-map key (`retiresOn`), two digest lines, one pack lint, four invariants. No kind, field or ceiling. Named use: the owner's scope items "runners scored as pairs" and "pin, then pilot".

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to named uses | Pass: list above. Replay is heavier than a pilot lane; it closes a safety gap (unscored pairs on live work, forced moves unpiloted) |
| 2 | Own tool, same actions on every door | Pass: `replay` is a door action |
| 3 | Vendor replaceable by configuration | Pass: tiers and harness type only |
| 4 | Nothing written that a proven project provides | Pass: harnesses, Agent Skills, git and Langfuse views are borrowed |
| 5 | Holds if the agent is fooled | Pass: no brief means full review; the grader is held-out |
| 6 | Finishes alone; widening needs a human merge | Pass: runner and model changes are `.factory/**` diffs |
| 7 | Non-engineer, no local setup | Pass |
| 8 | Evidence from an executed run | Pass: the table is in the promotion pull request |
| 9 | Client holds and understands it | Pass: pins, set and scores are the client's |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Three agents, Lane `review` field | A, B, C | Two agents; `core:verify` after green, no session | No client named it; safety rests on merge tiers |
| Reviewer fails open | C | `factory/verify` in `require`; brief advisory | Fail closed with an existing field |
| Replay vs pilot lane vs offline | A, B, C | Offline `replay`, nothing published | Pilot lane is unpaired, single-run and slow for a solo; publishing broke signals 3 |
| Side effects, private items, `raise` | A, C | No work item, no forge write, no `raise` | Three blockers closed by one rule |
| Self-graded "passed" | A, C | Merged tests, applied by the service | Held-out by construction |
| Merged-only set, small samples | C | Both pairs re-run three times; bound printed; tie band | The incumbent no longer passes by construction |
| Probation | C | Cut | Merge tiers do not depend on the runner; revert is one click |
| Maintenance events | A | Brief items only in v1 | Events cannot be reproduced; reopen on a named need |
| Model repoint outside git | A | Write-once map entries | Promotion becomes a reviewed, revertible diff |
| `-next` tier vs `ceilings.models` | A | `core` sets none | Intersect would block a local tier |
| Replay cost | C | Run cap, queue order, digest line | No new field |
| New provider in a pilot | C | Refused (security 6) | No terms accepted |
| Retirement stops lanes | C | `retiresOn`, digest; no paging, no fallback | 60 days of weekly reminders; fallback would break security 6 |
| Harness tags mutable | C | Digest, auto-update off | Same rule as tools |
| Per-run `pilot`, `core:score`, extra tiers | A, B | Cut; a trigger value | Existing attributes do it |
| I-028 for small clients | A | Advisory under ten items | Matches the adopted verdict |
| Scheduled drift replay [S-388] | — | Cut | Digest pass rate and cost show drift |
| 40 lines | B, C | Pack CI lint | A check, not a schema |
| S-165 overread | A | Replaced by S-390 to S-393 | Read sources |

## Spikes before build
1. The baseline command list runs the merged tests with no model.
2. A 30-day-old commit still installs under the 7-day release age.
3. The four harness types run headless from service-written config and load the same skills.

## Owner questions
Business only: is the monthly upgrade pilot part of a retainer, or the client's own task?
