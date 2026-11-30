# Code Health

> Final design, 2026-11-30, from draft v0 and reviews A, B, C in `drafts/`. Closes the scope item "Code health: cleanup agents and duplication tripwires" (Q30). Research: S-394 to S-407, S-031, S-141 (S-394, S-395, S-396, S-399 partial reads; S-141 abstract only). Fits F-006, F-007, the [factory-as-code spec](../factory-as-code/README.md), [agents](../agents/README.md), [agent requests](../agent-requests/README.md), [onboarding](../onboarding/README.md), [identity](../identity/README.md), [context](../context/README.md) and [delivery](../delivery/README.md).

## Summary
Code written with agents decays in a known way: warnings and complexity rise and stay, while the speed gain lasts two months [S-394]. Prompts do not stop it [S-031], and agents skip an instructed check or loosen the limit [S-400]. So health is guarded by **ratchets**: one job in the client's own CI compares each change with the commit it branched from and fails if anything got worse. Old debt is ignored by the gate and paid down by **cleanup campaigns**, which reuse the existing `raise` and `migrate` skills: a fixed tool finds targets, a person accepts the campaign once, and each small pull request needs one click. Everything that sets a limit lives under `.github/**`, which no agent can merge.

Spec delta: none. Service code: none. New surface: one CI job template, one status name, one `require` line, two reference files.

## Service vs skill
| Client CI (holds with the factory off) | The service (all existing) | Skills and people |
|---|---|---|
| The `code-health` job: ratchets for people and agents alike | `mergeTiers.*.require`; always-human `.github/**`; agent-raised work never auto-merges; lane `maxOpenPRs`; raise caps | Which tools (`core:onboard` proposes, a person commits); what to clean (`raise`); how to sweep (`migrate`); whether a campaign is worth it (a person) |

`core:verify` may run the same commands inside a run as a convenience. Only CI counts [S-400].

## 1. The ratchet job
One rule: **the count at the pull request head may not exceed the count at its merge base** [S-397, S-398, S-407].

- **No stored baseline.** The job runs each tool on the merge base and on the head, with the same pinned tool and config, and compares counts per rule. There is no committed file an agent can regenerate, and no absolute budget for two pull requests to race past. Where the tool has a from-ref mode the job uses it (jscpd `--baseline-from-ref`, a Sonar new-code gate [S-398, S-397]); elsewhere it is one comparison step *(spike 1)*.
- **Everything that sets a limit is always-human.** The workflow pins exact tool versions and installs them itself, not from the app's manifest. It passes one explicit config path, `.github/code-health/`, with config discovery off. So `package.json`, `pyproject.toml`, nested linter configs and dependency updates cannot move a limit. A tool whose discovery cannot be switched off is not used as a ratchet *(unverified per tool)*. `.github/**` is a built-in always-human path, so no `areas` entry and no spec field are needed.
- **A file-based baseline** (an ArchUnit freeze store [S-399]) is allowed only under `.github/code-health/`. Changing it is always a person's full review.
- **The job always reports**, with no path filter, and passes when nothing relevant changed. A required status that never reports would hang docs-only pull requests.
- **The job prints base → head counts** in its summary. That is the evidence on every pull request, computed by CI, never the agent's claim.

| Default ratchet | Tool example | Why |
|---|---|---|
| Lint warnings and complexity, per rule | The client's linter | The strongest and most lasting effect [S-394] |
| Inline suppressions, per rule | The linter's directive report; omitted where it has none | Agents suppress instead of fixing [S-400]; per rule stops swaps |
| New clones, exact and near-miss | jscpd [S-398] | Agents rewrite instead of reuse [S-031, S-141]; the weakest measured signal (+7%, not significant [S-394]) |

Architecture rules [S-399] and dead-code counts [S-407] are added as onboarding gaps only where the client already has the tool. There is no small-change exemption (the 20-line rule is Sonar's [S-397]), so clones cannot be split under it. jscpd's semantic mode embeds code, locally or through an API [S-398]; it stays off. Change size is already `maxLines`. **Not gates:** composite health scores [S-395], coupling numbers [S-400], survey opinion [S-396].

## 2. How red blocks a merge
Two layers, set by different hands.

| Layer | Set by | Red or missing means |
|---|---|---|
| **Factory:** `code-health` in `mergeTiers.autoMerge.require` and `approveMerge.require` | The local policy that `core:onboard` proposes and a person merges. Not in `core`, or every client without the job drops to full review | Full review. No agent and no one-click merge, ever. A person can still merge |
| **Forge:** `code-health` is a required status on the default branch | A person with forge admin, at onboarding. The App cannot: it has no admin and no `workflows` permission ([identity](../identity/README.md)), so a person also commits the job from the template | Nobody merges without the bypass below |

The onboarding report lists a missing job or a missing required status as a gap. `core:onboard` proposes no app for `autoMerge.apps` while either is missing.

**Degraded mode.** Forge plan without required statuses: the factory layer alone holds, so red means full review. No CI, or no tool for the language: no ratchets, no campaigns, and delivery's number 8 reads "not measured" (section 4).

**Bypass: merge over red.** A hotfix or a revert may be red, because a revert re-adds deleted code. The exit is the forge's own bypass, limited by the ruleset to named people *(unverified per forge plan)*. The founder ticks it and merges; the gate stays on. Agents cannot use it: the App is not on the bypass list. Because the baseline is the merge base, the next pull request is compared with the new main and is not red. A merge over red stays visible on the forge as a merged pull request with a failed check.

## 3. Cleanup campaigns
No new skill and no lane. A campaign is one app, one finding type, one work item.

1. **Scan.** The `raise` skill on a `schedule` trigger ([agents](../agents/README.md)) runs the finders listed in a reference file and raises one item for the top type. The finder command is the evidence the service re-runs ([agent requests](../agent-requests/README.md)). Cadence is deployment config. An unanswered item expires and may be raised again; `maxOpenRaised` bounds that.
2. **Accept.** A person accepts the brief once. Their level sets the lane, and its `maxOpenPRs` is the slot. The item is agent-raised, so nothing auto-merges.
3. **Sweep.** `migrate` runs it: sample, tune, sweep ([onboarding](../onboarding/README.md) 8). A reference file adds the cleanup rules: the tool's own fix first; one `CODEOWNERS` area and under `approveMerge.maxLines` per pull request [S-401, S-402]; a text match elsewhere in the repo vetoes a deletion [S-404]; skip published entry points and apps with dependents; formatter last; regenerate a conflicted pull request [S-401].
4. **Done.** A person closes the item. Nothing needs tightening: the ratchet already holds the lower count.

**One click or full review.** Sweep pull requests touch only code, so they are approve-merge: one click. A change under `.github/code-health/` (a file-based baseline, an ignore entry, a limit) is always full review, and sweeps never make one. A refused target becomes an ignore entry with a reason, added by the reviewer.

**Budget.** Review slots, not agent time [S-402]. No percentage target; Shopify reserves 25% of time as a reference [S-406]. Large debt (a rewrite) is a person's request. Pause: close the item, or remove the schedule.

## 4. Input for the heartbeat
[Delivery](../delivery/README.md) owns the heartbeat; this design adds no number, digest line or store. It defines the one input delivery reads for number 8, **health-gate trips**:

- **A trip** is one pull request whose latest `code-health` check run on its final head commit concluded failed. Re-runs and earlier commits of the same pull request do not add trips. A pull request merged while failed (the bypass) is a trip and is marked as such.
- **Source:** the forge's check runs, by name, per app, with the lane from the run link. Context already counts the same events as "failed checks by name".
- **No trip is recorded** in degraded mode; delivery shows the number as not measured.

Debt left and other trends are detail behind that number's link (delivery), read from the job summary or the client's own tool. A worsening trend is delivery's "miss" line, not a line of this design.

## 5. Licences
jscpd and Vulture are MIT, Knip ISC, ArchUnit Apache-2.0 [S-398, S-407, S-399]. **OpenRewrite:** the core and build plugins are Apache-2.0, but many recipes and the newer language modules are under the Moderne Source Available License, which forbids paid services that run them [S-407]. The reference file names no recipe. **Owner decision (2026-11-30):** Apache-2.0 OpenRewrite modules only, enforced by a CI check that allows only Apache-2.0 modules; no Moderne-licensed recipes [S-560]. This leaves out `rewrite-static-analysis` and `rewrite-migrate-java`, among 29 modules under that licence [S-560]. Onboarding flags any such recipe already in a client's CI.

## Invariants
Pointers only: the spec's always-human paths and "a model may raise a change to more review, never lower it"; agent requests 1 and 2; signals 1 and 3; identity's CI credential check. New: **none**.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Ratchets | Lint and suppressions; clones report-only for a month | All three | + the client's own quality gate behind the same status |
| Forge required status | Where the plan allows | Yes | Yes |
| Bypass list | The founder | Ship-level engineers | Repo admins |
| Scan | Off until asked | Weekly | Weekly per app |
| Accepts campaigns | The founder | A Ship-level engineer | Code owners |

## Values check
| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to a named use | Pass: one job template, one status name, one `require` line, two reference files. Use: the owner's scope item, F-006 |
| 2 | Own tool, every door | Pass: no new action |
| 3 | Vendor replaceable by configuration | Pass: the client edits the job; the status name stays |
| 4 | Nothing written that a proven project provides | Pass: tools are borrowed; the comparison step is the thin layer *(spike 1)* |
| 5 | Holds if the agent is fooled | Pass: CI decides; job, versions, config and baselines are under `.github/**`; baselines come from the merge base; the App cannot bypass |
| 6 | Finishes alone; widening needs a human merge | Pass: a red run fixes or stops; limits are human-merged |
| 7 | Non-engineer, no local setup | Pass: one gate in CI; anyone can request a cleanup |
| 8 | Evidence from an executed run | Pass: base → head counts from CI on every pull request |
| 9 | Client holds and understands it | Pass: job, config and tools are in the client's repo and CI |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| "Red blocks merge at any tier" was not a mechanism | A, B | Two layers: `require` (full review) and a forge required status a person sets | The App has no admin |
| Red blocks hotfixes and reverts | C | The forge's bypass for named people; the gate stays on | Otherwise founders switch it off [S-398] |
| Config in `package.json`, nested files, tool versions | A, C | Pinned in the job; one config path under `.github/code-health/`; no `areas` entry | Built-in always-human path; no field |
| Committed baselines, count budgets | A, C | Head against merge base; no stored number | Nothing to reset or race |
| `core:cleanup`, `cleanup` lane, spike 1 | A, B | Cut: `raise` scans, `migrate` sweeps, the accepter's lane caps | Existing parts; no service code |
| One click against full review | A, B | Code-only sweeps one click; `.github/code-health/` always full review | Sweeps never touch limits |
| Slice evidence is the agent's claim | C | The CI job prints the counts | No new service re-run |
| Two heartbeat numbers, spike 2, three digest lines | A, B | Cut; the input for delivery's number 8 defined | Delivery owns the heartbeat |
| Skipped jobs, no CI, no required statuses | C | Job always reports; degraded mode stated | Fail closed |
| Shared-package deletions, gaming | C | Reference-file skips; per-rule counts; no exemption | Bounded by a human click |
| Re-acceptance after 90 days, stall guard | C | Not added: `maxOpenPRs` stops the sweep; delivery's merge rate (number 5) shows the stall | No new timer |
| Five signals; "one per app"; tidy-what-you-touch | A, B, C | Three defaults; `maxOpenPRs` is per lane; role rule cut | Defaults, not options |
| Licences section | B | One caveat kept | Touches the consulting model |
| Citations (S-031, S-401, S-406, S-394, S-398, 90 days, 20 lines) | A | Corrected | As review A |

**Spike before build:** (1) the comparison step for one linter, with its run time on a large repo.

**Deferred:** auto-merge for a cleanup type with a long record [S-404]; model review of modularity [S-400]; stale feature flags [S-403]; mutation testing [S-400].

## Owner questions (business)
None open. Answered 2026-11-30 ([decision log](../decisions/README.md#round-7-owner-answers-2026-11-30), Round 7, L2): Apache-2.0 modules only; no Moderne-licensed recipes, so no legal read is needed.
2. Is cleanup work part of a retainer, or priced per campaign?
