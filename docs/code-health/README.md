# Code Health — Design Draft v0

> Status: **draft for review** · 2026-11-30 · Closes scope item "Code health: cleanup agents and duplication tripwires" (Q30). Research: S-394 to S-407, S-031, S-141, F-006, F-007. S-395, S-396, S-399 and S-401's siblings are partial reads; S-141 is an abstract only. Builds on [agents](../agents/README.md), [agent requests](../agent-requests/README.md), [factory-as-code](../factory-as-code/README.md), [onboarding](../onboarding/README.md), [context](../context/README.md) and [telemetry](../telemetry/README.md). It points to their invariants and does not repeat them. *(spike)* marks behaviour not yet proven.

## Summary
Code written with agents decays in a known way: warnings and complexity rise and stay, and the speed gain is gone after two months [S-394]. Prompts do not stop it: agents skip the check or raise the limit [S-031, S-400]. So health is guarded by **ratchets**: the client's own tools, in the client's own CI, fail any change that makes the code worse than it is today, and ignore old debt. Old debt is paid down by a **cleanup lane**: a fixed tool finds targets, the `sre` agent edits, checks decide, and one small pull request at a time waits for one click. A person accepts each cleanup campaign once. Two numbers go in the weekly heartbeat. Spec delta: none. New surface: one skill.

## Who does what
| Client CI enforces (holds with the factory switched off) | The service enforces (all existing) | Skills and people decide |
|---|---|---|
| The ratchets, as one required status, `code-health`, for people and agents alike | `mergeTiers.*.require`; `areas[].maxTier`; lane `maxOpenPRs`; raise caps; always-human `.github/**` | Which tools and limits (`core:onboard` proposes, a person merges) |
| | Agent-raised work never auto-merges (agent requests 2) | What to clean next (`core:cleanup`); whether a campaign is worth it (a person) |

`core:verify` runs the same commands inside the run so the agent can fix early. That is a convenience: agents ignore instructed checks [S-400], so only CI counts.

## 1. Signals: ratchets on new code
One rule for every signal: **record today as the baseline, fail only on what is new, let the baseline only shrink** [S-397, S-398, S-399, S-407]. A gate on all existing debt gets switched off [S-398]. The design names capabilities; the tools are examples for the stack, and the client swaps one by editing its CI job.

| Signal | Ratchet | Example tools | Why |
|---|---|---|---|
| Complexity, size, lint warnings | No new issue in changed code | The client's linter with complexity rules; a Sonar new-code gate | The strongest and most lasting effect [S-394, S-397] |
| Duplication | No new clone against the base branch; changes under 20 new lines exempt | jscpd `--baseline-from-ref`, exact and near-miss modes; Sonar 3% on new code | Agents rewrite instead of reuse [S-031, S-141, S-398] |
| Architecture rules | Violations frozen; the list is shrink-only | ArchUnit freeze; dependency-cruiser baseline | Bounds where code may be wired [S-399] |
| Dead code | An issue budget that only goes down, one type at a time | Knip `--max-issues`; Vulture at 100% confidence | [S-407] |
| Inline suppressions | The count may not rise | The linter's own directive report | Agents suppress instead of fixing [S-400] |

- **Change size** is already `maxLines` [S-396].
- **Not gates:** composite health scores (a weak predictor, and one vendor's [S-395, S-031]); coupling numbers (noise [S-400]); survey opinion (it rises while stability falls [S-396]).
- **Installed by onboarding** as a gap-fix pull request: one CI job, baselines as found, so a dirty codebase never starts red. Our default: `core:onboard` does not propose an app for `autoMerge.apps` without `code-health` in `require`.
- jscpd's semantic mode sends code to an embedding model. It stays off; `dataBoundaries` and egress apply [S-398].

## 2. What a regression does to the merge tier
A model never moves a tier here; paths and statuses do.

| Event | Effect | Mechanism (existing) |
|---|---|---|
| `code-health` red | No merge at any tier, for anyone. The run fixes it inside its limits, or stops and hands over the failing output | Required status on the forge |
| `code-health` missing | Full review | Listed in `mergeTiers.*.require`; unset fails closed |
| The change edits a threshold, baseline, ignore list or the tool's config | Full review | A `Policy.areas` entry with `maxTier: full-review`, proposed by onboarding; the CI job itself is `.github/**` |
| The change touches a hotspot | Full review | Onboarding's suggested areas [S-395] |
| `core:verify` sees a reimplemented helper or unrelated tidying | May ask for more review, never less | Agents: the brief is advisory |
| A trend worsens | A digest line. A person tightens policy; nothing loosens by itself | F-006 |

A legitimate exception is an entry in the tool's ignore file with a reason, so it is always a full-review change [S-400, S-407].

## 3. Cleanup lane
A `cleanup` lane in `factory.yaml`: `triggers: [schedule]`, `agent: core:sre`, `maxOpenPRs: 1`. It adds `core:cleanup` to the `sre` skills. `Policy.apps.<name>.triggers` gates it, so it runs only on apps at readiness level 3, where tests can be trusted [S-401].

A cleanup is a **campaign**: one app, one type (unused exports, clones in one area, one frozen rule), one work item.

1. **Scan.** A scheduled run executes the fixed finders and raises **one** item for the top type, with the finder command as evidence. The service re-runs it (agent requests). The key is app plus type; closing it as "not worth it" blocks it for 90 days [S-401].
2. **Accept.** A person accepts the brief once. The item is agent-raised, so no cleanup pull request ever auto-merges (agent requests 1 and 2).
3. **Sweep.** Each later schedule run takes one slice of the accepted campaign *(spike 1)*:
   - **Find:** the fixed tool lists targets. The slice stays inside one `CODEOWNERS` area and under `approveMerge.maxLines` [S-401, S-402].
   - **Edit:** the tool's own fix where it has one, else the agent. For deletions, any text match of the symbol elsewhere in the repo vetoes it [S-404]. The formatter runs last [S-401].
   - **Check:** client CI, `code-health`, and the finder re-run showing a lower count. Tests decide that behaviour is unchanged.
   - **Publish:** one pull request with the command, the counts before and after, and the veto result.
4. **Done.** When the count reaches the brief's target, a person tightens the ratchet (warn to error, budget to zero) so the debt cannot return [S-401, S-403].

- **One at a time.** The lane's budget of 1 means an unreviewed cleanup blocks only cleanup [S-405]. A conflicted pull request is regenerated, not repaired [S-401].
- **No memory.** A refused target goes into the tool's ignore file, by the reviewer. Runs read nothing from earlier runs (security 1).
- **Standing, not a sprint.** Debt returns within months of a one-off sweep [S-403].
- Model-found targets (near-identical routes, a change that touches 40 files [S-400]) have no re-runnable command. v1 does not scan for them.

## 4. Debt budget
The budget is counted in **review slots**, because review is the limit, not agent time [S-402].
- **Tidy what you touch.** `implementer` tidies only files its change already edits. Anything else is a raise [S-406].
- **One slot for cleanup:** the lane's `maxOpenPRs: 1`, each pull request one click. As a reference, never a target: 10 to 20% of merged changes [S-401, S-406].
- **Large debt** (a rewrite) is a person's request with a normal brief. The factory proposes none.
- **Pause:** remove the lane. That is a human-merged change.

## 5. Trend numbers
No score, no new store. Numbers are compared with the onboarding baseline, per lane [S-394].

| Number | Source | Shown in |
|---|---|---|
| Ratchet trips: failed `code-health` checks, autonomous and human lanes | The service's "failed checks by name" (context) | Heartbeat |
| Debt left: frozen violations, known clones, dead-code budget | The `code-health` job on the default branch *(spike 2)* | Heartbeat |
| Cleanup pull requests merged with no review round, per type | Service counts | Digest; the shadow signal of F-006 [S-402] |
| Changes to thresholds and ignore lists | Service counts per path | Digest [S-400] |
| Revert rate per lane | Onboarding's delivery baseline | Beside the above: structure and stability are read together [S-396] |

## 6. Licences
- jscpd and Vulture are MIT, Knip ISC, ArchUnit and Piranha Apache-2.0 [S-398, S-407, S-399, S-403].
- **OpenRewrite:** the core and the build plugins are Apache-2.0. Many recipes and the newer language modules (JavaScript, Python, C#, Go) are under the Moderne Source Available License, which forbids paid services that run them. New releases need a signed-in repository [S-407].
- **Decision:** `core:cleanup` names no recipe. A client may run Apache-2.0 recipes. A source-available recipe runs only in the client's own CI, under the client's name, after a legal read. Onboarding flags them.
- Sonar and CodeScene are used only where the client already has them.

## 7. Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Ratchets | Linter complexity, duplication, suppressions | + dead-code budget; architecture rules once a boundary is decided | + the client's own quality gate behind the same status |
| Cleanup lane | Weekly, 1 open | Twice a week, 1 open | Daily, up to 3 open, one per app |
| Accepts campaigns | The founder | A Ship-level engineer | Code owners |
| Heartbeat | Two lines | Two lines, per lane | Per app |

## 8. Invariants
Existing: signals 1 and 3; agent requests 1 and 2; identity 6; security 1; context 4; the spec's always-human paths and "a model may raise a change to more review, never lower it". New: **none**.

## 9. New surface and spec delta
**Spec delta: none.** No kind, field, ceiling, action or invariant. New: one skill (`core:cleanup`), one status name by convention (`code-health`), one lane entry and one `areas` entry in what onboarding proposes, and one numbers-only read of a check summary *(spike 2; if it fails, the heartbeat links the check)*. Named use: the owner's scope item and F-006 implication 4.

## 10. Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to a named use | Pass: section 9 |
| 2 | Own tool, same actions on every door | Pass: no new action; accept and requests are the existing ones |
| 3 | Vendor replaceable by configuration | Pass: the client edits its CI job; the status name stays |
| 4 | Nothing written that a proven project provides | Pass: every finder and gate is borrowed |
| 5 | Holds if the agent is fooled | Pass: CI on the forge decides; limits and ignore lists are full-review paths; suppressions are counted. "Single type" is skill prose, bounded by size and a human click |
| 6 | Finishes alone; widening needs a human merge | Pass: a full lane queues (attention wins); limits and budgets are human-merged |
| 7 | Non-engineer, no local setup | Pass: one set of gates; anyone can request a cleanup |
| 8 | Evidence from an executed run | Pass: command, counts and veto result on every pull request |
| 9 | Client holds and understands it | Pass: tools, baselines and limits are in the client's repo and CI |

## Deferred
Auto-merge for a cleanup type with a long unchanged record [S-404]; a scheduled model review of modularity [S-400]; stale feature flags, which need a credential for the flag tool [S-403]; mutation testing [S-400]; automatic tier changes from trends.

## For review
- **Spikes:** (1) a schedule run takes the next slice of an open accepted item, as `migrate` sweeps do; (2) the service reads counts from a check summary as numbers only.
- **Follow-ups for other owners:** onboarding step 4 proposes the `code-health` job and the `areas` entry; agents' role table gains "Cleanup: `core:cleanup`"; the spec has no place for schedule cadence.
- **Owner questions (business):** who pays for the legal read of the Moderne licence on Line A, where we operate the factory for a fee? Is the cleanup lane part of a retainer?
