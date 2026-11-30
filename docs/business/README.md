# Business Proposal: Market, Evidence and Pricing

> **First draft — to be validated in PoCs and pilots.** 2026-11-30. Covers three scope items: Pricing (Q4, Q12), Demand and competitors (Q11, Q12) and Evidence from small companies (Q13). Research: S-523 to S-543, S-503 to S-508, S-411. Fits the [vision](../01-vision.md), [value](../value/README.md), [cost](../cost/README.md), [model access](../model-access/README.md), [operator model](../operator-model/README.md), [delivery](../delivery/README.md), [code health](../code-health/README.md), the [factory-as-code spec](../factory-as-code/README.md) and the [decision log](../decisions/README.md). "Ours" marks a number or reading with no source: a hypothesis. Every price and every threshold here is ours. Nothing here changes a design.

## Summary
- **The parts are now a commodity; the operation is not.** Anthropic, Cursor and GitHub ship approval policies, review agents and fix agents for their own stacks [S-530, S-531, S-532]. None of the vendors read sells a cross-vendor, client-owned operation sized to the client's reviewers and run by someone accountable [S-532].
- **Demand is split in two.** Tech-native small teams already use agents and would buy method and gates. Non-technical founders buy an outcome, often after an AI-built app went wrong: "rescue, then operate" [S-534, S-536].
- **We cannot promise a completion rate.** Public figures overstate what agents finish on small private code [S-537, S-540]. We promise process facts and measure the rest per client.
- **Price proposal:** a paid assessment credited to month one, then a fixed monthly fee per app under care or per review slot. Model spend sits on the client's own capped account with no markup. We never price on tokens, hours or outcomes nobody can verify.
- **Five hypotheses** go to PoCs and pilots before any of this is concluded.

## 1. Market and competitors

### What vendors ship natively
| Vendor | Approval policy / merge tiers | Review and fix agents | Gap left |
|---|---|---|---|
| Anthropic [S-530] | Claude Approvals: `.claude/approvals.yml`, strictest rule wins, observe mode (public beta, GitHub only) | Code Review; PR Steward, which never approves or merges | Claude only, GitHub only; no review-capacity limit; no run log outside Anthropic |
| Cursor [S-531] | PR Routing & Approval: risk score, `APPROVAL_POLICY.md` per directory; Origin, its own forge (early beta) | Bugbot, Security Review | Cursor only; the approve decision is a model's; nobody writes the policies for the client |
| GitHub Copilot [S-532] | Rulesets, path-scoped required reviewers, merge queue | Copilot code review, Agent Merge | GitHub only; tiering method and defaults left to the client |
| OpenAI Codex [S-532] | None published; a person submits the approval | Code review; Auto-review for in-session actions | Governance is reporting, not gating |
| Google Antigravity [S-532] | None described | None in the sources read | Spend caps and audit only |

The full table, with Devin, Factory and 8090, is in S-532. Copilot, Cursor and the three Anthropic services meter usage at about API token rates; Devin bills its own compute unit at a contract rate [S-411, S-530].

### The gap
Every vendor sells factory parts for its own agent [S-532]. Three things are left:
1. **Cross-vendor.** One source of truth that survives a change of agent or forge.
2. **Client-owned.** Policy, run log and accounts in the client's hands (value 9).
3. **Sized to the client's reviewers, and run by someone.** A queue limit (`maxOpenPRs`), one "Needs you" queue, and a person who writes the policies and answers for the result. S-531 calls this "a service gap, not a software gap".

### What this means for the Core (a design question, not a change)
S-530 and S-531 each suggest the same thing: `mergeTiers` in `.factory/` could **generate** the vendor's own policy files (`.claude/approvals.yml`, `APPROVAL_POLICY.md`, GitHub rulesets) instead of our building an approval engine, with our fixed checks kept as the required gate. This fits values 1 and 4. It pulls against value 3 (vendor names would live in an adapter, never in a manifest) and value 5 (a vendor's approval can be a model's judgement). **This document does not decide it;** H5 tests it.

**Positioning consequence.** "Governed pipeline" no longer sets us apart from in-house developers with Cursor or Copilot (vision §6). "Governed and run for you, across tools, sized to your reviewers" still does [S-532].

### Demand signals
| Signal | Reading |
|---|---|
| Under 20% of firms with four or fewer employees use AI, and the rate is flat under 20 employees [S-534] | "SMB" is not one segment. Segment by AI maturity, not headcount |
| 33% of small-business owners spend nothing on AI; only 10% spend $250 or more a month; 78% do not fully trust it unsupervised [S-529] | AI budgets are seat-sized. Security and trust rank above cost as barriers. Ours: we are compared with a contractor or a hire |
| Over 70% of developers use AI daily; only 37.5% of agent users said quality improved (2025); "company of one" rose from 4% to 10% [S-533] | Tech-native teams self-serve the tools and lack the gates |
| Firms now sell "vibe code cleanup"; Upwork's AI-skilled spend grew 55% and its SMB plan 132% while the total fell [S-536] | Non-technical founders pay to make AI-built apps safe and maintained |

**Two buyers (our reading).** (1) Tech-native small teams: method, gates and a review budget on their own tools. (2) Non-technical founders: an outcome. For the second, the entry is **rescue, then operate**: the Readiness Assessment accepts an AI-built codebase at a fixed scope (ours: tests on money and permission paths, a security sweep, `AGENTS.md`, a runbook), then A4 Operate [S-536].

**The Builder.ai lesson.** It raised over $450M selling AI-built custom software to non-technical buyers, then entered insolvency in 2025 after reports of overstated revenue; earlier reports said human engineers did work sold as automation [S-535]. Ours: the demand was real, and buyers will now be suspicious. Our answer is already designed: evidence from an executed run on every change, `.factory/` in the client's git, the run log on a host in the client's own cloud account by default (operator model), and only numbers the client can recompute. "Factory economics" stays a target until we have measured it.

## 2. Evidence from small companies

| Finding | Number | Source |
|---|---|---|
| Task class matters more than the agent | Merged: chore 84%, docs 82%, style 78%, CI 75%; feat and fix 66%; test 62%; perf 55% (repos with 100+ stars) | S-538 |
| Merged is not unchanged | 54.9% of merged agent pull requests went in without edits (Claude Code only, 567 pull requests; humans 58.5%) | S-538 |
| Merge rate depends on the repo | 91.58% in repos with no stars, 60.05% at 1,000+ stars; median decision in 51 seconds in the first group | S-537 |
| Private code is harder | Under 20% resolved on private startup code against 42–44% on the public set; about 30% of the benchmark's tasks were later found broken | S-540 |
| Tests passing is a ceiling | About half of grader-passing patches would not be merged by maintainers; in a later sample of 18 issues, passing ones still needed about 26 minutes of human work | S-539 |
| Weak tests hide failure | Tests cover 27% of the lines agents change in Python; 64.8% of merged Python agent pull requests have no changed line executed | S-542 |
| Unprepared small repos | 3 of 20 tasks succeeded; every change to an existing project failed (2024, dated) | S-543 |
| Real paid tickets | 26.2% solved by the best early-2025 model; bug fixes 28.4%, features 14.3% | S-541 |

All of this is open-source or benchmark data. None comes from our clients.

| We can promise (process facts) | We must measure per client | We never claim |
|---|---|---|
| Every change carries evidence from an executed run | Merge rate (heartbeat 5), split by a class label the pilot adds by hand (H2) | A public benchmark or merge rate as an expectation [S-537, S-540] |
| Nothing merges alone by default; widening is the client's merged Policy | Merged unchanged against merged after edit (counted by hand; no design holds it) | A vendor's multiplier or ROI figure [S-506, S-507] |
| Model spend stops at a cap the client merged | Change fail rate against the client's own baseline (heartbeat 3) | "X times faster", hours or cash saved [S-505] |
| Work starts with the classes that finish most often in public data: chores, docs, CI (ours, from S-538) | Model cost and review minutes per accepted change (heartbeat 6, 7) | That "merged" means "good" on a weakly tested app [S-542] |
| The client holds code, policy, run log and accounts from week one | Share of changed lines run by a test (read by hand, only where the client's CI reports it) | |

For a Solo client the expected value verdict is "cannot tell" ([value](../value/README.md) §5). The proposal must say so before the sale.

## 3. Pricing proposal

**Principles**
1. **One fixed monthly fee, on a unit the buyer can count.** The app under care, as an MSP prices a device [S-525], or the review slot, as dev subscriptions price a workstream [S-524].
2. **A review slot** is one factory pull request open for review at a time: one unit of `maxOpenPRs`, with an unlimited queue behind it (ours). Slots are sold only while the operator model's intake rule shows room (changes we review per operator per week) and the client's own reviewers can keep up.
3. **Model spend is the client's.** Its own account, its own merged monthly cap, no markup and no line on our invoice ([model access](../model-access/README.md); market range 0–10% [S-528]). The first cap is cost's size default, re-sized after 30 days to 120% of the measured month ([cost](../cost/README.md)). The assessment proposes the value note's reference spend, with headroom: by one vendor's estimate a busy day costs about eight times a typical one [S-528].
4. **A paid first step, credited.** The assessment fee is credited against month one [S-524].
5. **Month to month, with a pause** when the queue is empty [S-524]. Price changes get one cycle's dated notice (ours, after S-526).

**Offers and hypothesised ranges (USD, launch offers only)**

| Offer | Unit | Hypothesis (ours) | Nearest sourced anchor |
|---|---|---|---|
| Readiness Assessment (1–2 weeks) | Fixed fee, credited | $1,500–3,000 | An audit at $1,997, credited [S-524] |
| Rescue variant (AI-built codebase) | Fixed fee, fixed scope | $3,000–8,000 | No public price found; typical small project $10,000–49,999 [S-523] |
| A4 Operate | Per app under care, per month; tier by readiness level | $1,000–2,500 per app | MSP contracts mostly $1,000–5,000 a month per client (2023) [S-525] |
| A2 Evolve | Per review slot, per month | $2,500–5,000 first slot; about $1,500 each extra | Subscriptions from $800 to "from $4,900" a month; extra slot $1,500 [S-524] |
| Model spend | Client's account, capped | Cap from cost's defaults; reference from the assessment | [S-528], [cost](../cost/README.md) |

A1 Build, A3 Modernize and Line B are not priced in this draft; they launch later (vision §8). Each proposal carries one comparison line: our monthly fee as contractor days at a named, dated benchmark (UK contract median £560 a day [S-523]), never against AI tool spend [S-529].

**Outside the flat fee** (an explicit exclusion list in every proposal [S-525]): new features under Operate; migrations; cleanup campaigns and the guided scaffold session (both already open owner questions); out-of-hours and production on-call, which we do not give ([operator model](../operator-model/README.md)); the client's hosting, seats, telemetry plan and model spend; legal and compliance work.

**Never price on**

| Never | Why |
|---|---|
| Tokens, requests or any effort unit | It passes model variance to the buyer; Cursor and Replit both refunded [S-526]; Gartner predicts cost per agentic workflow up more than fivefold by 2028 [S-508] |
| "We cover all model bills" | Unbounded for us; our fee is never indexed to spend (model access) |
| Hours | A flat-to-falling anchor [S-523]; faster work earns less [S-527] |
| The client's headcount | It taxes the people we invite into the queue (ours, value 7); per-user revenue swings with headcount [S-525] |
| Outcomes nobody can verify | A vendor's unit is a billing definition [S-503]; outcome pricing needs high autonomy and clean attribution [S-504] |
| Pull requests, lines or merge rate | Vision §9; merge rate is not quality [S-537] |

A price per accepted change is the only unit the designs could support. It stays open (decision log, Pricing 9).

## 4. PoC and pilot plan

Sample overall: our own factory first, then two or three pilot clients for 12 weeks each, which is the first value note. Small counts follow delivery's rule (10 events minimum). All thresholds are ours.

| # | Hypothesis | Measure (design that produces it, or "by hand") | Success (ours) | Sample | What changes if it fails |
|---|---|---|---|---|---|
| H1 | Buyers pay for the assessment and continue | By hand, no design: assessments sold ÷ qualified conversations; how many start a monthly plan | 3 of 10 buy; at least 2 of those continue | 10 conversations, 6 weeks | Change the fee or the framing; test a free first call |
| H2 | The task-class order holds on client code | Heartbeat 5 (delivery) split by a hand-added class label; merged unchanged against edited, by hand; heartbeat 3 against the baseline (value) | Low-risk classes at 75% or more with number 3 not worse; feat and fix at 50% or more | 2–3 clients, 12 weeks, 10+ items per class | Narrow Operate to the classes that hold; drop any throughput wording |
| H3 | A flat fee per slot pays for our review time | Heartbeat 7 (needs cost spike 2); changes we review per operator per week (operator model); our hours per client, logged by hand | Fee ÷ our days at or above the contractor benchmark [S-523]; reviews inside the agreed window | Same pilots | Raise the price, cut slots per operator, or price onboarding apart |
| H4 | Client-held, capped model spend is accepted and predictable | Heartbeat 6; monthly spend against the reference and days at 80% or more (value note); cost's 100% line | No month stopped at the cap; spend within half to double the reference; no client asks us to hold the bill | Same pilots | Revisit who holds the account (decision log, Contracts 1); widen the stated headroom |
| H5 | Vendor policy files can carry our tiers | By hand on our own factory: write one tier by hand in a vendor's policy file in observe mode; count decisions that differ from our fixed checks | No change passes the vendor gate that our checks would stop | Our repo, 4 weeks, one vendor, 10+ changes | Keep the thin fallback check as the gate; record why |

H2 needs a task-class label on each item. S-538 proposes a tracker label; no design holds it yet, so the pilot adds it by hand. "Rescue, then operate" is tested inside H1: at least one of the assessments should be an AI-built codebase, with the readiness level recorded before and after.

## 5. Owner questions (business only)

**Already open elsewhere, and assumed here:** who holds and pays the model account (decision log, Contracts 1; this draft assumes the client); the terms at "no better" and "cannot tell", and any per-unit price (Pricing 8 and 9, from value); whether the heartbeat is contract proof (Contracts 5); launch order (Pricing 1); cleanup, upgrade pilot and per-client operating work in or out of the retainer (Pricing 2); publishing our cost per accepted change (Pricing 6); whether pass-through counts as resale (Counsel 4a).

**New** (decision log, Pricing 10 to 19)
1. **Which buyer first:** tech-native small teams, or non-technical founders through "rescue, then operate"? It refines launch order.
2. **Units:** do you accept the app under care and the review slot, and so reword A2 Evolve from "features/fixes per month" to slots?
3. **Ranges:** do you approve the hypothesised bands for pilots, and in which currency?
4. **Pilot terms:** a lower pilot price in return for data and a reference, or full price from the first client?
5. **Rescue:** a named entry offer, or a variant of the assessment?
6. **Positioning:** replace "governed pipeline" with "run for you, across tools, sized to your reviewers" in the vision?
7. **Commitment:** month to month with a pause, or a minimum term tied to the week-24 note?
8. **Published prices:** on the site, or by proposal only?
9. **Channel:** direct, or listed where small firms already buy outside talent [S-536]?
10. **Pilot capacity:** how many pilots can one operator take, given one onboarding at a time?
