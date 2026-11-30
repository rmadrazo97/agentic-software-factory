# Phase 3 — Operating model: the production line

> Status: **v1 — 2026-11-30, from draft v0 and reviews A and B** · Assembles the finished designs into one line; it adds no mechanism, field or invariant.

## Summary

Every piece of work, whoever starts it, moves through the same eight stages: intake, triage, accept, queue, run, review, merge, release. Observing and learning happen around the line. Three kinds of gate decide how far work goes:

- **Fixed checks**, run by the service or the client's CI. No model decides one; a model can only ask for more review ([F-006]).
- **Human approvals.** The main one is **accept**: a member approves the brief and becomes accountable for the change.
- **Service invariants**: rules with no setting, which hold even if the agent is fooled ([values](values/README.md), value 5).

Every stage leaves an artefact in a place the client owns: git, the tracker, the run log or the telemetry backend. The line is sized to the client's review capacity, never to agent capacity ([F-003]). When something is missing, work queues or gets full review. It never passes by default.

New surface: none. One point is [open for the owner](#open-for-the-owner).

## 1. The line

The stages are the eight lifecycle states of a work item in the [architecture model](architecture/model.md) (§4). Pictures: [work-item lifecycle](architecture/diagrams/03-work-item-lifecycle.html), [request to release](architecture/diagrams/04-request-to-release.html), [one run](architecture/diagrams/11-run-execution.html).

| # | Stage | In one line | Gate |
|---|---|---|---|
| 1 | Intake | A request, signal, agent raise or event creates a work item | Fixed |
| 2 | Triage | A skill with no tools drafts a brief and picks a route | None |
| 3 | Accept | A member approves the brief and becomes accountable | **Human** |
| 4 | Queue | The run waits for budget and a review slot | Fixed |
| 5 | Run | Spec, plan, build and verify in a sandbox | Fixed |
| 6 | Review | Fixed checks pick the merge tier; a person reviews if the tier needs it | Fixed, then **human** by tier |
| 7 | Merge | The service merges; the tracker says "Merged" | Fixed |
| 8 | Release | The client's CI deploys and completes the item | **Client-owned** |

Around the line: **Observe** (any state change) and **Learn** (after a correction).

An item ends released, cancelled, expired, failed or rolled back.

Rules that hold at every stage:

- **A signal is evidence, never an instruction.** Customer text stops at triage; git gets only the item's key ([signals]).
- **A run reads the approved brief only**, and never approves or merges.
- **Waiting is free.** A run that waits for a person or for CI has no sandbox; it resumes in a new one on its branch ([runtime]).
- **Autonomy moves by pull request.** The ladder is people's levels × app readiness ([onboarding]) × merge tier. Moving up is a human-merged Policy change (decision 10).

## 2. Stages

Skills hold judgement; the service holds every rule (ADR-0003).

### 1. Intake ([signals], [agent requests][agent-requests])

- **Done by:** a member through any door (CLI, MCP, chat); the client's support tool linking a signal; an agent's raise; an event.
- **Gate:** fixed. The trigger must be allowed for the app. Raises are capped and deduplicated; the service re-runs their evidence, or labels them unverified.
- **Leaves:** a work item with an opaque key.

### 2. Triage ([F-008], [signals])

- **Done by:** the triage skill. It has no tools. It is the only reader of raw item text, which the service masks first, and the only run before accept (decision 23).
- **Gate:** none. Its only output is a draft.
- **Leaves:** a draft brief (intent and acceptance criteria), a route (Direct, Brief, Spec or Program) and suggested duplicates.

### 3. Accept ([signals], [security])

- **Done by:** a member with a level, on the accept screen. It shows the whole brief and the names of the credentials the run will get. Briefs arrive in the "Needs you" digest, at most three at a time.
- **Gate:** human, in a forge-authenticated session (decision 24). The acceptor becomes requester and accountable human. Their level (Ship, Build or Propose) sets how far the change goes alone. A changed brief needs a new accept.
- **Leaves:** the brief, stored as accepted.
- **If nobody acts:** nothing runs. An undecided agent raise expires after 14 days.

### 4. Queue ([cost], [runtime])

- **Gate:** fixed. The run starts when the monthly budget, the lane's open-pull-request limit and the sandbox slots have room, and the run-start checks pass: isolation, pinned harness and model, a price for the model, the app's listed credentials, a requester who still holds a level.
- **If not:** the run queues. It is never dropped silently and never retried with a higher cap.

### 5. Run ([runtime], [agents], [F-007], [F-008])

One run, in a disposable sandbox whose only way out is the service's proxy. Its steps:

- **Spec**, on Spec and Program routes. The interview skill researches the repo and asks at most five questions, each with a recommended answer (at most three on Brief). Questions are parked: the run waits, at no cost, until the member answers. `SPEC.md` is the first commit of the pull request. Its scenarios, each linked to a test, are the validation contract. If the spec changes the acceptance criteria, the brief has changed and needs a new accept. A Program run publishes specs only; the owner merges them, and each spec then enters the line as its own change.
- **Plan.** There is no plan-approval gate: the contract is the accepted acceptance criteria, and a mid-run approval would break value 6. The plan is read in review. A decision record lands on a path that never auto-merges, so a person always merges it ([context]).
- **Build.** The service exports commits after each step and publishes them to the run's own branch and pull request, stamped with the item's key.
- **Verify.** The verify skills check the contract and capture evidence from executed commands. Then the client's CI runs, including the code-health check, which fails when a count gets worse ([code-health]).
- **Gate:** fixed. Limits on turns, dollars and minutes; proxy-only egress; the service refuses to publish hidden text in instruction files.
- **Leaves:** branch, commits, pull request with evidence, CI results, spend on the run row.
- **At a limit:** before green checks the run fails and goes to the digest with its branch and spend. After green checks the pull request stays and gets full review.

### 6. Review ([F-006], [spec], [business])

- **Done by:** after green checks, a fresh session with no memory of the build writes the review brief and the service sets its verify status. The service then picks the tier from the policy on the protected branch, never from the pull request.
- **Gate:** fixed, then human by tier:
  - **Auto-merge:** nobody reviews.
  - **Approve-merge:** one click.
  - **Full review:** a person reads the brief and evidence. A code owner on always-human paths.
- Unmatched or missing data means full review. The brief can raise a tier, never lower one.
- **Never auto-merge:** the built-in path list; non-member and agent-raised items; a change whose changed lines no test runs. Where the client's CI reports no coverage, no code auto-merges (decision 44).
- A vendor's approval product may run as one more client-owned required check. It never lowers a tier (decision 45).
- **Leaves:** review comments; a corrected run adds a one-line lesson to the same pull request.

### 7. Merge ([spec], [delivery])

- **Done by:** the service, after the tier's checks; a person on the forge where the tier asks for one.
- **Leaves:** the merged commit with the key in its title; tracker status "Merged".
- With no active owner of `.factory/**` for 8 weeks, auto-merge becomes approve-merge.

### 8. Release ([signals], [new product][new-product])

- **Done by:** the client's CI deploys. A client-owned step reads the keys in the deployed commits, comments "released" and completes the item. A person replies to the customer.
- **Gate:** client-owned: the protected deploy environment. Runs never hold a production credential. For a new product, go-live is the founder's sign-off.
- **Rollback:** a revert keeps the key; the step comments "rolled back" and reopens the item.

### Around the line

- **Observe** ([telemetry], [delivery], [value]). The service writes the run log, exports traces, and builds the digest and the weekly heartbeat. A value note at weeks 12 and 24, then every 12 weeks, says better, no better or cannot tell. Export never blocks a run. Three errors page, plus one notice; each error means the run is already stopped.
- **Learn** ([context], [agent requests][agent-requests], [shadowing]). A corrected run adds a lesson. Agents raise gaps. A curator proposes small context edits. Skill and rule changes are proposals. A person always merges: context paths never auto-merge and `.factory/**` is always-human.

## 3. Three lanes, one line

A lane is a trigger plus an approval mode over the same skills and gates ([F-003]). From the run's build step on, all three are identical. No lane approves its own gates.

**A. Autonomous development**

- Triggers: request, backlog, schedule.
- Agent: the implementer.
- Start: full triage, accept, then spec.
- Questions go to the "Needs you" digest.
- Review budget: the lane's open-pull-request limit.

**B. Autonomous maintenance**

- Triggers: alert, CI failure, dependency update, security update, scheduled scans.
- Agent: the SRE agent. It holds no production credential (decision 7).
- Start: fixed event fields, not an item. Customer text on an event is not passed on.
- **Alert:** the run has no work item, so it publishes nothing. Its only output is at most one raise, which needs an accept; the fix never auto-merges (decision 39). A private raise pages operator chat.
- **Other events:** dependency manifests and lockfiles may auto-merge, on the two update triggers only. How these runs get a work item is [open for the owner](#open-for-the-owner).
- Past 80% of the monthly budget only alert runs start; the rest queue.

**C. Attended lane** (was "human hours"; [attended lane](attended-lane/README.md))

- Trigger: session, always allowed.
- Agent: the person's own, on their own seat, started with `factory start`.
- Start: the person is the requester and steers live; the brief arrives as a tool result.
- Same gates at pull request and merge.
- Not counted against the budget; the seat pays ([model access][model-access]).

## 4. Where the detail lives

This document repeats no catalogue. Each list has one owner:

- **Invariants** live in each design. In short: a run never approves or merges, and missing data fails closed.
- **Fixed checks, merge tiers and never-auto-merge paths:** the [factory-as-code spec][spec] and [security].
- **Artefacts.** Nothing lives only in a sandbox, and nothing lives in a store only we control. Retention: decisions 27 and 28.
- **Cadences:** the digest ([agent requests][agent-requests]), the heartbeat ([delivery]), the value note ([value]), release rings and drills ([operator model][operator-model]).
- **Capacity defaults** per client size: [cost]. Human review is the binding constraint ([F-003]), so every limit protects it or the budget.
- **Failure paths:** each design. A Solo client is one person as requester, reviewer and operator; auto-merge is off ([security], [delivery]).
- **PoC personal mode** (decision 47): the owner's own PoC only, never a client. See [model access][model-access].

**What stops the line**

- **Kill switch**, at run, app or factory level. A person pulls it; nothing kills automatically ([identity], [security]).
- **Budget.** At 100% of the monthly cap no run and no step starts ([cost]).
- **No owner.** After 8 weeks without an active `.factory/**` owner, nothing auto-merges. Runs continue ([delivery]).
- **No accountable human.** If the requester's level is gone, the run waits and the digest asks for a new one ([identity]).
- **Our absence** stops releases, not the client's factory ([operator model][operator-model]).

## 5. Points closed since draft v0

Each closes from existing rules. Nothing was added.

1. **Interview and spec run after accept.** Triage drafts; a member accepts; the run interviews through parked questions (signals, decision 23). There is no second gate.
2. **No plan-approval gate.** See the run's plan step. Risky areas keep their tier cap in Policy.
3. **Shadow promotion has no veto window and no fields.** The spec defers shadow-promotion fields. A shadowed line runs under full review on live items after merge, five by default, compared by a person and never graded by its proposer ([shadowing]). Promotion is a human-merged Policy change (decision 10), made on the client's own numbers (decisions 44 and 46). Revert and the kill switch cover a bad promotion.

## Open for the owner

1. **Lane B work items for non-alert events.** A run with no work item publishes nothing ([signals]), yet update, CI-failure and curator runs must reach a pull request. No decision says who opens their item or whether it needs an accept. Review A's thinnest option: the service opens the item from fixed event fields, with no prose and so nothing to accept. It needs one decision-log line.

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
[business]: business/README.md
