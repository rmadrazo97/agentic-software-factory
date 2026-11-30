# Phase 3 — Operating model: stages, gates and artefacts of the production line

> Status: **Draft v0 — 2026-11-30** · Assembles the finished designs into one line; it adds no mechanism, field or invariant · Values: [values](values/README.md) ([ADR-0005](adr/0005-framework-values.md)) · Evidence: [F-001], [F-003], [F-006], [F-007], [F-008] · Lifecycle source: [architecture model](architecture/model.md) §4 and §5 · Invariants are cited by design and number ("signals 1", "identity 6") · "Ours" marks a default with no source; *(spike)* marks behaviour not yet proven.

## Summary

Every piece of work, whoever starts it, moves through the same twelve stages: intake, triage, spec, accept, plan, build, verify, review, merge tier, release, observe, learn. Three kinds of gate decide how far it goes:

- **Fixed checks** run by the service or the client's CI. No model decides one, and a model can only ask for more review ([F-006]).
- **Human approvals.** The main one is **accept**: a member approves the brief and becomes accountable for the change.
- **Service invariants**: rules with no setting, which hold even if the agent is fooled (value 5).

Every stage leaves an artefact in a place the client owns: git, the tracker, the run log or the telemetry backend. The line is sized to the client's review capacity, never to agent capacity ([F-003]). When something is missing, work queues or gets full review; it never passes by default.

New surface: none. Three places where the sources leave a point unsettled are listed under [Open points](#open-points).

## 1. The production line in one picture

Three diagrams show the line; this document is their text.

- [Diagram 03](architecture/diagrams/03-work-item-lifecycle.html): one work item, its eight states, waits and terminal outcomes.
- [Diagram 04](architecture/diagrams/04-request-to-release.html): request to released change across person, agents, service and client CI.
- [Diagram 11](architecture/diagrams/11-run-execution.html): one lane run: five sandbox verbs, a headless harness, the proxy as the only exit.

| # | Stage | Lifecycle state (model §4) | In one line | Gate kind |
|---|---|---|---|---|
| 1 | Intake | 1 Created | A request, signal, agent `raise` or event creates a work item | Fixed |
| 2 | Triage | 2 Triaged | `core:triage` drafts a brief and picks a route | None (advisory) |
| 3 | Spec or brief | 2 Triaged | The route sets the depth: Direct, Brief, Spec, Program | None (skill stop rule) |
| 4 | Accept | 3 Awaiting accept | A member approves the brief text and becomes accountable | **Human** |
| 5 | Plan | 4 Queued → 5 Running | The run starts from the accepted brief and plans | Fixed (run start) |
| 6 | Build | 5 Running ⇄ waiting | The agent works in a sandbox; the service exports commits | Fixed (limits, publish) |
| 7 | Verify | 5 → 6 | Executed evidence, client CI, then a review brief from a fresh session | Fixed |
| 8 | Review | 6 In review | A person reads a brief with evidence, only when the tier needs it | **Human**, by tier |
| 9 | Merge tier | 6 → 7 Merged | Fixed checks pick auto-merge, approve-merge or full review | Fixed, then human by tier |
| 10 | Release | 8 Released | The client's CI deploys and marks the item released | **Client-owned** |
| 11 | Observe | All | Run log, traces, digest, heartbeat, value note | None (reports and pages) |
| 12 | Learn | After merge | Corrections become context; factory changes are proposed, never applied | **Human** merge |

Terminal outcomes: released, cancelled, expired, failed, rolled back (model §4).

## 2. Stages

"Done by" names an agent, skill, service or person. Skills hold judgement; the service holds every rule (ADR-0003).

### 1. Intake

- **Entry:** A member asks through any door (CLI, MCP, chat); a signal is linked to a tracker item; an agent raises; an event fires.
- **Done by:** Person, the client's support tool, an agent's `raise` tool, the service.
- **Gate:** **Fixed.** The trigger is allowed for the app (`Policy.apps.<name>.triggers`). A raise is under `maxRaisedPerDay` and `maxOpenRaised`, one per run, with a new `dedupeKey`. Raise evidence is re-run by a fixed check, else labelled `unverified`.
- **Artefacts:** Work item with an opaque key; for a raise: key, evidence result, `raisedBy`.
- **Design:** [signals], [agent-requests], [spec].

### 2. Triage

- **Entry:** Item created.
- **Done by:** `core:triage`, the lane's `intake` skill. No tools. The only reader of raw item text, masked by the service.
- **Gate:** **None.** Routes are advisory. The only output is a draft brief (signals 2, decision 23).
- **Artefacts:** Draft brief, route, suggested near-duplicates.
- **Design:** [F-008], [signals].

### 3. Spec or brief

- **Entry:** Route chosen.
- **Done by:** `core:interview` (0–3 questions on Brief, at most 5 on Spec, each with a recommended answer), `core:spec`; for a new product, `core:new-product`.
- **Gate:** **None.** The skill stops when a fresh builder would have no material question. Risk flags push a change up a route.
- **Artefacts:** Direct: the request itself. Brief: intent and acceptance criteria. Spec: `SPEC.md`, delta requirements with WHEN/THEN scenarios, each linked to a test. This is the **validation contract** ([F-007]). Program: several small specs; `pitch.md` for a new product.
- **Design:** [F-008], [F-007], [new-product].

### 4. Accept

- **Entry:** The brief is in the "Needs you" digest: at most 3 per digest, checked evidence only.
- **Done by:** A member with a level, on the accept screen, which shows the whole brief and the credential names the run will get.
- **Gate:** **Human.** A forge-authenticated session (security 5, decision 24). The acceptor becomes requester and accountable human; their level (Ship, Build, Propose) sets the lane. A changed brief needs a new accept.
- **Artefacts:** Brief snapshot stored at accept; `brief.accepted` event.
- **Design:** [signals], [security], [identity].

### 5. Plan

- **Entry:** Accepted brief stored; budget, `maxOpenPRs` and sandbox slots have room; a worker claims the run.
- **Done by:** Service starts sandbox and proxy; `implementer` or `sre` runs `core:plan`.
- **Gate:** **Fixed, at run start.** The deployment can deliver the Runner's isolation (runtime 4); harness and model are pinned (agents 2); the model has a price row (cost 3); provider and plan match the model map (security 6); credentials are those listed for the app (identity 1); the requester still holds a level (identity 8).
- **Artefacts:** Run row; plan; a decision record drafted in the same pull request when a choice is made. A cross-app change is one item and one plan, with one pull request per repo.
- **Design:** [runtime], [agents], [onboarding], [context].

### 6. Build

- **Entry:** Sandbox running.
- **Done by:** The agent, through a pinned harness, in a disposable microVM. The service exports commits after each step and publishes them.
- **Gate:** **Fixed.** `maxTurns`, `maxBudgetUsd`, `timeoutMinutes`; proxy-only egress; the service publishes only to the run's branch and pull request, refuses hidden text in instruction files and stamps the key (signals 3, security 3).
- **Artefacts:** Branch `factory/**`; commits with `Refs: <key>` and the run link; pull request; spend per call on the run row; security events.
- **Design:** [runtime], [identity], [cost].

### 7. Verify

- **Entry:** Commits published.
- **Done by:** In the run: `core:verify` and the app's `verify-<app>` skill check the contract and capture evidence from executed commands. Then the client's CI. After green checks, a **fresh sandbox with no harness session** runs `core:verify`, which writes the review brief (agents 1).
- **Gate:** **Fixed.** Required status checks are green, including the `code-health` ratchet (head may not exceed merge base). The service sets `factory/verify`; missing, failed or limit-stopped leaves it unset, so the change gets full review.
- **Artefacts:** Evidence on the pull request (screenshots, traces, test output); CI check runs with base → head counts; reviewer brief; `factory/verify` status.
- **Design:** [F-007], [agents], [code-health].

### 8. Review

- **Entry:** Pull request with brief and evidence.
- **Done by:** Nobody at auto-merge. A person at approve-merge (one click) or full review. A code owner on always-human paths.
- **Gate:** **Human, by tier.** The brief is advisory: it can raise a tier, never lower one.
- **Artefacts:** Review comments and review events; a corrected run adds a one-line lesson to the same pull request.
- **Design:** [F-006], [agents], [context].

### 9. Merge tier

- **Entry:** Checks reported.
- **Done by:** The service, from policies, `CODEOWNERS` and lock at the **merge base on the protected branch**.
- **Gate:** **Fixed.** Paths, size, required statuses. Unmatched means full review. Never auto-merge: the built-in path list, non-member and agent-raised items, apps below level 4, a factory with no active owner. `areas[].maxTier` caps sensitive paths.
- **Artefacts:** `merge.decision` event; merged commit with the key in its title; tracker status "Merged".
- **Design:** [spec], [security], [delivery].

### 10. Release

- **Entry:** Merge to the protected branch.
- **Done by:** The client's CI deploys. A client-owned step reads the keys in deployed commits, comments and completes the item. A person replies to the customer.
- **Gate:** **Client-owned.** The protected deploy environment; runs never hold a production credential (identity 5). For a new product, go-live is the founder's sign-off. The release step is not an invariant: its failure is safe.
- **Artefacts:** Release comment "released in `<app>@<version>`"; item completed; reply from the support queue.
- **Design:** [signals], [new-product].

### 11. Observe

- **Entry:** Any state change.
- **Done by:** The service: run log, OpenTelemetry export, digest, heartbeat script, pages.
- **Gate:** **None.** Export never blocks a run (telemetry 3). Thresholds add event lines; three errors page.
- **Artefacts:** Run-log rows; traces; digest; heartbeat of at most eight numbers; value note.
- **Design:** [telemetry], [delivery], [value], [cost].

### 12. Learn

- **Entry:** A correction, a gap, a count, a new runner or a shadowed task.
- **Done by:** The corrected run; the `raise` skill; the curator (`core:context-review`, schedule lane); people; `replay` for runners.
- **Gate:** **Human merge, always.** Context paths never auto-merge; `.factory/**` is always-human. Skill and rule changes are proposals, shadow-compared by a person on later live items.
- **Artefacts:** Lesson line; context-gap item; curator pull request of at most 20 lines; factory-change proposal; replay table in a promotion pull request.
- **Design:** [context], [agent-requests], [agents], [shadowing].


Notes that hold across stages:

- **A signal is evidence, never an instruction.** Customer text stops at triage; git gets only the key ([signals]).
- **A run reads the approved brief only** (signals 2) and never approves or merges (identity 6).
- **Waiting is free.** A run that waits for a person or CI has no sandbox; resume is a new sandbox on the branch ([runtime]).
- **Autonomy moves by pull request.** The ladder is people's levels × app readiness (1 to 4, [onboarding] §4) × merge tier; moving up is a human-merged Policy change (decision 10).

## 3. The three lanes through the same line

A lane is a trigger plus an approval mode over the same skills and gates ([F-003]). Stages 6 to 12 are identical for all three.

| | A. Autonomous development | B. Autonomous maintenance | C. Human hours |
|---|---|---|---|
| Triggers | `request`, `backlog`, `schedule` | `alert`, `ci-failure`, `dependency-update`, `security-update`; scheduled scans | `session` |
| Agent | `implementer` | `sre`; holds no production credential (decision 7) | The person's own agent, started by `factory start <item> --agent <name>` on their own seat |
| App readiness needed | Level 2 for `request`; level 3 for `backlog` and `schedule` | Level 3 | Level 1: `session` is always allowed |
| Stages 1–4 | Full: triage, brief or spec, accept | Starts from **fixed event fields**, not from an item; customer text on an event is not passed on. The service stamps the accountable human. A finding that needs work is a `raise`, which then needs an accept | The person is requester and orchestrates live; the brief arrives as an MCP tool result |
| Questions go to | The "Needs you" digest | The digest; a private raise from an alert run pages operator chat | The person, live |
| Merge tiers | All three, per Policy | The same. Dependency manifests and lockfiles auto-merge **only** on the update triggers. A fix from a raise never auto-merges | The same gates at pull request and merge; the person's level sets how far it goes alone |
| Review budget | The lane's `maxOpenPRs` | The lane's `maxOpenPRs`; cleanup campaigns and the curator take slots, not agent time | Not counted or capped at the proxy; the seat pays ([cost], [model-access]) |
| Past 80% of the monthly budget | Only human-accepted briefs start | Only `alert` starts; update, CI-failure and scheduled runs queue | Unaffected |
| Lead time measured from | `brief.accepted` | Run start | `brief.accepted` |

One queue and one set of gates serve all three (value 7). No lane approves its own gates: a service invariant, not a field ([spec]).

## 4. Gates catalogue

**Fixed checks.** No model takes part.

| Gate | Where enforced | Fail-closed behaviour |
|---|---|---|
| Manifest validation and apply (parse, schema, resolve, guardrails) | CLI, CI and the service, from the merged commit | Nothing changes; the last valid version stays live; owners are alerted |
| Trigger allowed for the app | Service, at run start (`Policy.apps`) | Run refused; `gate.refused` |
| Readiness level 1–4 | Fixed checks in `core:onboard`; a person merges the Policy line | An app with no `Policy.apps` entry fails validation; no run |
| Raise caps and dedupe | Service | Raise refused; `raise.cap_hit`; counted in the digest |
| Raise evidence | Service re-runs the test or resolves the ID in the run log | `unverified`: admitted, counted, never pushed (decision 25) |
| Queue room: `maxOpenPRs`, concurrent sandboxes, monthly budget | Service | The run queues |
| Run start: isolation, pins, price row, model map, credentials, requester level | Service | The run does not start, or waits; `isolation.unavailable` pages |
| Run limits: turns, dollars, minutes | Service and the run's proxy, outside the sandbox | The next model call is refused; the step ends (cost 2, runtime 7) |
| Egress | Proxy; default-deny network | Denied and counted; `egress: open` refused with private code (security 4) |
| Publish: work item exists, no hidden text, mask, key stamped | Service | `publish.refused`; a run with no work item publishes nothing |
| CI required checks, `code-health` ratchet, contract checks | Client CI and forge branch protection | Factory layer: red or missing means full review. Forge layer: nobody merges without the named bypass |
| `factory/verify` | Service status, listed in `mergeTiers.*.require` | Unset means full review |
| Merge tier | Service, policies read from the protected-branch merge base | Unmatched or missing data means full review; a model can only raise the tier |
| Never-auto-merge and always-human paths | Service, built in; the forge's `CODEOWNERS` | A human always; no file can remove them |
| Quote check for `ask` and context raises | Service, at `path@commit` | Claim dropped; "not found" (context 2) |
| Replay grade | Service, fresh sandbox, held-out tests from the merged original | No promotion; the pin stays (agents 4) |

**Human approvals.**

| Gate | Who | Where | If nobody acts |
|---|---|---|---|
| Accept a brief | A member with a level | Accept screen, forge session | No run except triage; an undecided agent raise expires at 14 days (private ones never); approvals expire at 14 days |
| Approve-merge, full review | Reviewer; code owner on sensitive areas | Forge, from the digest | The pull request waits and holds its `maxOpenPRs` slot |
| Any `.factory/**`, `.github/**` or `CODEOWNERS` change: Policy, levels, runner promotion, lock, model map, budget | A client code owner. Our people never merge `.factory/**` alone (operator model 2) | Forge | Nothing widens |
| Register a credential or tool; attest `test` or `production` | A person | Service config | The run gets none (identity 1) |
| Clear `private` on a raise | A Ship-level member | Tracker door | The item stays private and never merges with public ones |
| Deploy and go-live | Client CI; the founder | Protected environment | Nothing ships |
| Merge over red | Named people on the forge bypass list; never the App | Forge | The gate stays on |
| Certify a shadowed skill | The person shadowed, then a second `.factory/**` owner | Forge | The skill stays a draft |
| Promote a factory release to ring 1 | A person of ours | Our release channel | No client is offered the release (operator model 4) |
| Kill switch | The client or us | Service: run, app or factory | — |

**Service invariants.** No field turns them off.

| Invariant | Source |
|---|---|
| A run never approves or merges; no lane approves its own gates | identity 6, [spec] |
| The sandbox holds no forge credential; runs never receive a production credential | identity 2, 5, 6 |
| The proxy is the only way out; credentials and egress are fixed at run start | runtime 2, identity 4, 7 |
| A non-member item starts no run except triage until a member accepts; its fix never auto-merges | signals 1, agent requests 1, 2 |
| A run reads the approved brief, never raw item text | signals 2 |
| Nothing a run writes is read by a later run, except its branch, pull request or a raised request | security 1 |
| Everything out of a sandbox, CI or a comment is data and never widens rights | security 2 |
| Guardrails come from the protected branch, never from the pull request that changes them | [spec] rule 7 |
| One model ID per tier, one provider and plan; no fallback | agents 2, security 6 |
| Spend is counted outside the sandbox; no model call is free | cost 1–3 |
| Security events are written to the run log first; export never blocks a run | telemetry 3 |
| With no active owner of `.factory/**`, nothing auto-merges | delivery 1 |
| Missing data fails closed | [spec] |

## 5. Artefacts catalogue

| Artefact | Lives in | Owner | Retention |
|---|---|---|---|
| Work item: key, status, linked signals, dedupe key and count | Client's tracker | Accountable human | The client's tool; deletion requests are answered there |
| Draft brief; brief snapshot stored at accept | Run log (Postgres on the client's host) | The accepting member | Text expires after 30 days (decision 27) |
| `SPEC.md` delta spec and scenarios (the validation contract); `pitch.md` | Client's app repo, as living specs | Requester or owner approves; code owners keep it | Git |
| Plan; decision record `context/decisions/NNNN-title.md` | The pull request; control repo | Code owners; append-only | Git |
| Branch and commits with `Refs: <key>` and the run link | Forge | Published by the service; the requester is accountable | Git |
| Pull request with reviewer brief and evidence | Forge | Requester; reviewer | Forge |
| Check runs: CI, `code-health` counts, `factory/verify` | Forge | Client CI; the service for `factory/verify` | Forge |
| Run rows and security-event rows: fixed fields, spend, no text | Run log | Client | 12 months (decision 27) |
| Nightly encrypted dump of the run store | Client-held storage; key in the client's vault | Client | Storage lifecycle rule; kit default 30 days |
| Traces: run, step, model call, security event; fixed fields only | Telemetry backend, the client's own organisation | Client | Follows the backend: 30 days where the plan has the setting (decision 28) |
| Release comment; "rolled back" comment; item completion | Tracker | The client's CI step | Tracker |
| Digest: "Needs you", counts, event lines | Every door; computed from the run log | Service | No store |
| Heartbeat numbers | Top of the weekly digest; recomputed | Service; [delivery] is their only home | No store; inputs as above |
| Value criteria, `baseline.csv`, `week-NN.md` notes | `.factory/value/` in the control repo | Client merges | Git |
| Lesson line; `AGENTS.md`, `context/**` | Client's repos | Code owners certify by merging | Git |
| Curator pull request; context-gap item | Forge; tracker | Owner of the path | Git; tracker |
| Factory-change proposal: text and an optional patch, attached | Tracker item; a person opens the pull request | A `.factory/**` owner | Tracker |
| Replay rows and table | Run log; the promotion pull request | The Ship-level caller | Rows expire with the original; the table stays in git |
| `.factory/` manifests, `factory.lock`, model map | Control repo | Client code owners | Git |
| `onboarding-report.md`, `verify-<app>` and `conventions` skills, `HANDOVER.md` | Client's repos | Client | Git |
| Shadowed `SKILL.md` and its outcome check | `.factory/skills/`; the app's test suite | Two certifiers | Git |

Nothing lives only in a sandbox (runtime 6), and nothing lives in a store only we control (value 9).

## 6. Cadences

| Cadence | What happens | Design |
|---|---|---|
| Per run | Limits enforced; commits exported after each step; each model call priced once; events written to the run log | [runtime], [cost] |
| Every few minutes | The reaper destroys sandboxes and proxies with no `running` row | [runtime] |
| Hourly (ours) | Script sensor in the client's CI, where the security pack is on | [security] |
| Nightly | Encrypted dump to client-held storage | [runtime], [delivery] |
| Daily or weekly digest | "Needs you" (at most 3), counts per agent, export backlog, event lines. Weekly at Solo, daily at SMB | [agent-requests] |
| Weekly heartbeat | At most eight numbers per app; six at Solo, on a rolling four-week window | [delivery] |
| Weekly, on a `schedule` lane | Curator (from Startup up); cleanup scan (off at Solo until asked). The interval is deployment config | [context], [code-health] |
| Monthly | Budget month (UTC). Runner upgrade at most monthly at Solo: `runners.next`, `replay`, promote or close | [cost], [agents] |
| 7 days | Minimum release age for packages, packs, harness and image updates; ring 0 runs during it | [security], [operator-model] |
| 14 days | Raise and approval expiry; budget-queued runs cancelled into the digest; `patch.stale` warning | [agent-requests], [cost], [security] |
| Weeks 12 and 24, then every 12 | Value note: better, no better, cannot tell. Weeks 1–4 are never judged; week 24 governs | [value] |
| 30 days | Run-log text expires; the monthly cap is re-sized to 120% of the measured month | [telemetry], [cost] |
| 60 days before `retiresOn` | The digest shows the retiring pin every time | [agents] |
| 8 weeks | No active owner: every merge becomes approve-merge | [delivery] |
| 90 days | Drill: account-owner login, health endpoint, kill switch, dump decrypted | [operator-model] |
| Release rings | Ring 0, our own factory; ring 1, every client, after a person promotes. Each client's own bot opens the pull request and the client merges. Security releases keep one day on ring 0 | [operator-model] |

## 7. Capacity and flow control

Human review is the binding constraint ([F-003]), so every limit below protects it or the budget.

| Control | Bounds | Default | At the limit |
|---|---|---|---|
| `maxOpenPRs` per lane, under `ceilings.maxOpenPRs` | Open factory pull requests: the review slots | Per client; curator lane `1` | New runs queue |
| "Needs you" digest | What is pushed to a person | 3 per digest | The rest waits; `unverified` items are one count |
| `maxRaisedPerDay`, `maxOpenRaised` | Agent-raised requests | 2 a day, 3 open (Solo); 5 and 10 (SMB) | Raise refused until a person decides |
| Concurrent sandboxes | Host load | Deployment config | Runs queue |
| Run limits | One run | 40 turns, $6, 30 min (Solo); 60, $10, 45 (Startup); from replay (SMB). Ours | Before green checks: `failed`, to the digest. After: full review |
| `monthlyBudgetUsd` | All model spend on the factory's key | $300, $1,500, $5,000 in month one (ours) | 80%: only human-accepted briefs and alerts start. 100%: nothing starts |
| Replay | Scoring spend | At most 200 runs per set; waits behind live work | Queues; from 80% of the monthly budget no replay starts |
| `ask` | Questions | 20 per person per day, built in | Refused |

**Queueing.** At a limit work queues; it is never dropped silently and never retried with a higher cap. On resume, human-accepted items go first, by accept time ([cost]).

**What stops the line.**

- **Kill switch**, at run, app or factory level: the service stops the proxy, then destroys the sandbox, then revokes tokens. A person pulls it; nothing kills automatically ([identity], [security]).
- **Budget**: at 100% of the monthly cap no run and no step starts until a person raises the number or the month ends.
- **No owner**: after 8 weeks without an active `.factory/**` owner, nothing auto-merges. Runs continue and pull requests queue under `maxOpenPRs`.
- **No accountable human**: if the requester's level is gone, the run waits and the digest asks for a new one (identity 8).
- **No isolation, no pin, no price, no provider**: the run does not start, or queues.
- **Our absence** stops releases, not the client's factory (operator model 4, 5).

## 8. Exceptions and failure paths

| Case | What happens | Design |
|---|---|---|
| Run hits a limit | Commits are exported. Before green checks the run ends `failed` with reason `limit` and goes to the digest with branch, spend and run log. After green checks the pull request stays and gets full review | [cost], [agents] |
| Service, host or proxy fails | Rows remain; the run is queued again from the last pushed commit, up to an attempt limit. Only Postgres and the branch are durable | [runtime] |
| Revert or rollback | A forge revert keeps the key. The release step comments "rolled back" and reopens the item, which leaves heartbeat number 1 and joins number 3 | [signals], [delivery] |
| Hotfix or revert is red on `code-health` | A named person merges over red with the forge bypass; the gate stays on and the merge counts as a trip | [code-health] |
| Cross-app pull request stalls | Merged ones stay, the item is flagged, nothing is auto-reverted; a person completes the item | [onboarding], decision 21 |
| Bad runner promotion | `git revert` of the promotion pull request; the old pin stays registered | [agents] |
| Invalid `.factory/` merge | Apply is all-or-nothing; the last valid version stays live; runs in flight finish on their version | [spec] |
| Alert lane | The run starts from fixed fields and has no work item, so it publishes nothing: at most one `raise`. A private raise pages operator chat once per key. The fix never auto-merges. Urgent production problems use `alert`, never a raise | [security], [agent-requests] |
| Pages | Three errors page from the service: proxy stopped outside the service, orphan reaped, `isolation.unavailable`. Each means the run is already stopped. We answer in working days; the factory is not production on-call | [telemetry], [operator-model] |
| Retired or unavailable model | No automatic fallback. Past `retiresOn`, or in a provider outage, runs queue. A forced move needs a five-item replay with no unread regression | [agents], [security] |
| Telemetry backend down | Runs are unaffected; event spans refill from the run log; model-call spans may be lost | [telemetry] |
| Exit with open handover checks | Allowed; the exit pull request empties `mergeTiers.autoMerge` | [delivery] |
| Solo client | One person is requester, reviewer and operator. Auto-merge is off; the heartbeat hides the two reviewer numbers | [security], [delivery] |

**PoC personal mode (decision 47).** The owner's own PoC runs unattended lanes on the owner's Claude Code subscription (route `seat`). It is a recorded values exception, never offered to a client, and it changes the line in these ways ([model-access]):

- Scope: the owner's own machine, repos and work items; the owner is the only level-holder and requester. It ends when the PoC ends or the first client signs.
- No proxy cost cap: cost invariants 1 to 3 do not hold. One run at a time, a daily run cap, `timeoutMinutes` and the plan's own limits bound use, not money. The run row says `seat, uncounted`.
- The login sits where agent commands run, inside a dedicated VM or OS user that holds nothing else, until the containment spikes pass.
- No `alert` lane: the machine is a laptop.
- The gates, the forge-side publishing by the service and `maxOpenPRs` are unchanged.

## Open points

Places where the sources do not pin the line down. They are recorded here, not resolved.

1. **Where the interview and spec run sit relative to accept.** [F-008] has the human approve the spec; signals 2 says triage is the only run before accept and has no tools, while `core:interview` researches the repo. The lifecycle (model §4) shows one accept. Phase 4 should state whether Spec and Program routes take a second approval or run the interview from an accepted brief.
2. **Plan approval.** [F-001] principle 1 and [F-007] have a person approve the plan and the validation contract. The designs give one gate, accept, on the brief and its acceptance criteria; `core:plan` runs after it with no gate of its own.
3. **Shadow-then-promote for merge tiers.** [F-006] describes a veto window and promotion by shadow agreement. The spec defers shadow-promotion fields and has no veto window; today a class is promoted by a human-merged Policy change (decision 10), and shadow agreement is defined only for skills, rules and shadowed lines.

[F-001]: ../research/findings/F-001-factory-synthesis.md
[F-003]: ../research/findings/F-003-three-lanes-one-factory.md
[F-006]: ../research/findings/F-006-autonomous-shipping.md
[F-007]: ../research/findings/F-007-self-built-qa-gates.md
[F-008]: ../research/findings/F-008-intent-to-spec.md
[spec]: factory-as-code/README.md
[signals]: signals/README.md
[agent-requests]: agent-requests/README.md
[agents]: agents/README.md
[runtime]: runtime/README.md
[identity]: identity/README.md
[security]: security/README.md
[code-health]: code-health/README.md
[cost]: cost/README.md
[telemetry]: telemetry/README.md
[delivery]: delivery/README.md
[value]: value/README.md
[context]: context/README.md
[onboarding]: onboarding/README.md
[new-product]: new-product/README.md
[shadowing]: shadowing/README.md
[operator-model]: operator-model/README.md
[model-access]: model-access/README.md
