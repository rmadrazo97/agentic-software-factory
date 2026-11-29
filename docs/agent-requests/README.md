# Requests Raised by Agents — Design Draft v0

> Status: **draft for Fable review** · 2026-11-29 · Research: Q25 (S-278 to S-290), plus S-004, S-013, S-019, S-022, S-034, S-126, S-142 · Fits: F-003 lanes, F-006 shipping tiers, F-008 intake, factory-as-code spec

## In one paragraph
Factory agents (maintenance, reviewers, observers, cleanup, security) find bugs, improvements and changes while they work. They don't act on them directly; they **raise a request** that enters the same intake as human requests. A request is admitted only if it passes a **fixed admission test** (new, actionable, impact shown, evidence attached) [S-285, S-278]; repeats are **merged by fingerprint** [S-289, S-278, S-282]; each agent has a **raise budget** and is throttled if its requests keep being rejected [S-281, S-282, S-279]; and the requests reach people **batched in the digest** with one-click close [S-034, S-283, S-288]. Factory changes stay proposals (F-001).

## 1. What an agent may raise
| Kind | Example | Default route |
|---|---|---|
| **Bug** | Recurring error, failing check, regression | Maintenance lane |
| **Security** | Vulnerability, leaked secret | Private; security owner; never public [S-280, S-286] |
| **Improvement** | Dead code, duplication, slow query, dependency update | Development lane, low priority [S-142, S-126] |
| **Factory change** | Better skill, rule, routing | Proposal only; human approval; shadow-tested (I-028) |

## 2. Admission test (fixed checks, before any human sees it)
A raised request needs **all** of:
1. **New:** no open item with the same fingerprint, and not closed as "won't fix" in the last 90 days [S-282, S-284].
2. **Actionable:** says what to change.
3. **Impact:** who or what is affected (users, errors per day, cost) [S-285].
4. **Evidence:** a reproduction, a failing test, a trace link, or a fix with a test [S-284, S-287, S-288].
5. **Threshold met** for signal-based items, e.g. an error seen 10+ times in 14 days [S-278].
Items that fail are kept in an audit log, not raised; a sample is spot-checked [S-290].

## 3. Dedupe
- **Fingerprint** each finding deterministically (error signature, rule ID + location, dependency + version); an AI pass may only **merge**, never split [S-289, S-278].
- A repeat **adds an occurrence** to the existing item and can raise its priority [S-278].
- Scanners report **one batch per run**; same-day runs group together [S-282, S-280].

## 4. Budgets and noise control
- **Per agent:** max raised items per day and per run (default 1 per run); a required "nothing found" outcome so agents don't invent work [S-282, S-034].
- **Per signal source:** at most one investigation per monitor per day, with an org-wide ceiling [S-281].
- **Valid-rate floor:** each agent's accepted/raised ratio is tracked; below the floor it is throttled to proposals in the digest only [S-279, S-286].
- **No chains:** items raised by agents don't trigger other agents automatically [S-282].

## 5. Routing and approval
1. Admitted requests go to **intake triage** (F-008) like human requests, marked `raisedBy: agent:<name>` [S-282].
2. **Urgent and user-facing** (e.g. a production outage): on-call path, not the digest [S-285].
3. Everything else lands in the **"Needs you" digest** (F-003), ranked, with one-click accept or close [S-283, S-288].
4. Accepted items get an accountable human assignee (I-008) and follow the normal shipping tiers (F-006); dependency-update classes may auto-merge as today [S-126].
5. The fixing check can **close the item automatically** when the problem no longer reproduces [S-284].

## 6. Configuration (proposed, in `Policy`)
```yaml
spec:
  agentRequests:
    maxPerAgentPerDay: 5
    minValidRate: 0.5          # below this, agent is limited to digest proposals
    signalThreshold: { occurrences: 10, days: 14 }
    privateKinds: [security]
```
Budgets are **guardrails**: they combine by `min` and can only tighten.

## 7. Open questions
- Who owns triage for a solo client: the founder in the digest, or us (Line A)?
- Default valid-rate floor and budgets per company size?
