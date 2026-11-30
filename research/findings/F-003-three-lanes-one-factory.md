# F-003: Three lanes, one factory — autonomous work and human hours share one queue, one skill set and one set of gates

> **Finding** · **ID:** F-003 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q9: How do autonomous development, autonomous maintenance (AMS) and human working hours share one factory?
> **Sources:** S-057 to S-091 and S-107 (Q9 batch) · **Ideas:** I-007 to I-012 · **Feeds:** Phase 2 (actors & journeys), Phase 3 (operating model), Phase 4 (routing)

## Conclusion
Run the three ways of working as **lanes of one system**, not as three systems. They share one tracker (the single source of state), one set of skills and one set of gates. They differ only in **who starts the work** and **how approvals are handled**: autonomous lanes never approve their own gates, and they park questions for people. Every work item has an **accountable human** and an **executing agent**. The binding constraint is not agent capacity but **human review capacity**, so autonomous queues are sized to it and approvals are tiered by risk instead of one blanket human gate.

## The three lanes

| | A. Autonomous development | B. Autonomous maintenance (AMS) | C. Human hours |
|---|---|---|---|
| **Started by** | Backlog items, goals, schedules | Events: alerts, CI failures, dependency and security updates | A person, in their own session |
| **Runs as** | Unattended sessions | Unattended; read-only in production by default (F-001) | Interactive; the person orchestrates their own agents |
| **Questions go to** | The "Needs you" digest | The digest, or on-call for urgent incidents | The person, live |
| **Gates** | Same gates, never self-approved | Same gates, never self-approved | Same gates at PR and merge; no extra steps inside the session |
| **Who can use it** | Factory | Factory | Anyone with context: engineers, designers, PMs, ops (within contributor tiers) |

## Evidence

**One system, different triggers.** gstack runs the same skills in four session kinds (interactive, headless, spawned, unattended) and never lets unattended runs approve their own gates [S-058]. Claude Code's scheduled tasks start from a schedule, API call or GitHub event, and each run is an ordinary session a human can open and continue [S-088]. HumanLayer and Conductor show scheduled and human sessions in the same workspace, where people can follow, steer or take over [S-085, S-091]. In Slack, anyone in the thread can steer or stop a run [S-107]. Imprint made Linear the single source of state for its agent fleet [S-076].

**Accountable human, executing agent.** Linear makes an agent the *delegate* while a human stays the *assignee*, because "an agent cannot be held accountable"; triage rules can set both automatically [S-089, S-082]. epilot: whoever triggers an agent owns its output [S-067]. Intercom: the engineer who ships stays accountable after merge [S-069].

**Human attention is the scarce resource.** At Anthropic, agents spend about 80% of interactive session time waiting on people, and time spent managing agents doubled to 22% of sessions [S-065]. Successful setups batch human input: humans write specs by day and agents build overnight [S-075]; a daily triage digest of open work [S-076]; one controller agent owns the human channel, with a fixed ask format, a recommended default and a "Needs you" list meant to stay empty [S-059]. Steve Yegge argues for 3–4 bounded hours of agent-driven decision work a day to avoid burnout [S-072].

**Review capacity caps throughput.** Across 655 firms, PR-to-merge time rose 56% after agent adoption, and senior review capacity limited output growth [S-079]. Hacker News practitioners report reviewer fatigue and PRs approved by the person who prompted them [S-080]. Tiering helps: CI decides which changes qualify for a fast path, and the approval skill can only approve or stay silent [S-077]. Intercom lets AI approve 19% of PRs (small, low-risk ones) while anyone can demand a human review [S-069]. Linear's agent reviews every PR, the author may then self-approve, and sensitive areas automatically require a second human [S-090]. Shopify still has a senior human review every merge and admits that this is now its bottleneck [S-070].

**Anyone can contribute, inside tiers enforced by the VCS.** At Coram, designers, PMs, marketing and finance ship to production on rails that engineers build [S-057]. epilot's 11 non-engineers merged 40 PRs in 60 days; after an unreviewed production deploy, the rule became "non-engineers and agents open PRs, engineers merge" [S-067]. Intercom routes non-engineers' builds to an internal-apps catalog instead of the product [S-068]. Enterprises let IT decide what reaches production [S-066].

**Collisions are a design problem.** 27.67% of open agent PRs conflict with their base, more so for large PRs [S-084]. Capy assigns named files to each worker and lets only the controller merge, in batches [S-059]. The factory should fix its own conflicts, CI failures and review comments before anything reaches a person [S-076].

## Where the evidence disagrees
- **Full autonomy is fragile.** HumanLayer ran a "lights-off" factory from July 2025 and was rewriting by hand by November [S-078]. gstack's own eval found no gain in fix rate [S-058], and with Capy, merged PRs tripled while PR lead time rose from 1.1 h to 5.6 h [S-059].
- **But quality can hold.** Greptile finds fully agent-written PRs at 27.6% of merges, with quality roughly similar to human PRs [S-081].
- **AI approval vs. human approval.** Intercom (AI approves small PRs) and Shopify (a senior human approves every merge) are both working setups. The difference is risk tolerance, which supports making the gate policy a per-client setting.

## Implications for the framework
1. **Replace F-001's single "human gate" with risk-tiered approvals** (I-011): CI and path rules set the tier, AI may approve the lowest tier, sensitive paths need a second human, and the person who prompted a change can never be its only approver.
2. **Make lanes first-class in the operating model** (Phase 3): each lane is a trigger plus an approval mode over the same skills and gates (I-007).
3. **Work item model** (Phase 4): accountable assignee (human) + delegate (agent or person), set at triage (I-008).
4. **A "Needs you" channel with review windows** instead of interruptions (I-009).
5. **Review budget as the WIP limit for autonomous lanes** (I-010): the factory never queues more PRs than the client's reviewers can handle. This partly answers Q19.
6. **Contributor tiers by role, enforced in git**, with junior and non-engineer learning modes (I-012).

## Open questions
- How to size the review budget for a solo founder vs. a 100-person SMB (feeds Q19, Q13).
- Which risk tiers to ship by default, and how a client tunes them (Phase 6).
- Reddit couldn't be fetched from our environment; practitioner views come from Hacker News only.

## Changelog
- 2026-11-29: created from the Q9 research batch.
