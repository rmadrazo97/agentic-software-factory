# Business: Market, Evidence and Pricing

> **v1 decided; numbers calibrated in pilots.** 2026-11-30. Closes three scope items: Pricing (Q4, Q12), Demand and competitors (Q11, Q12) and Evidence from small companies (Q13). Finding: [F-027](../../research/findings/F-027-business-first-proposal.md). Research: S-523 to S-543, S-503 to S-508, S-411. Recorded in the [decision log](../decisions/README.md) (round 6, decisions 42 to 46). Fits the [vision](../01-vision.md), [values](../values/README.md), [value](../value/README.md), [cost](../cost/README.md), [model access](../model-access/README.md), [operator model](../operator-model/README.md), [delivery](../delivery/README.md), [code health](../code-health/README.md) and the [factory-as-code spec](../factory-as-code/README.md).
>
> **How to read it.** The method is decided. Every price and every threshold is a starting hypothesis, marked "ours", that the pilots tune (section 4). Nothing here edits a design; follow-ups for other owners are pointers.

## Summary
- **We sell the operation, not the parts.** Vendors now ship approval policies and review agents for their own stacks. We sell a cross-vendor, client-owned operation sized to the client's reviewers, with a person who answers for it.
- **We price by what the buyer can count:** a review slot or an app under care, at a fixed monthly fee, after a paid assessment that is credited. Model spend stays on the client's own capped account.
- **We promise process facts and quote only the client's own numbers.** Work starts with low-risk classes; features and fixes stay in review until the client's data says otherwise.
- **The Core does not generate vendors' policy files.** `mergeTiers` stays one source, checked by fixed checks.
- **Five hypotheses (H1 to H5) calibrate the numbers,** each with a date.

## 1. Decisions

### Pricing model (decision 42)
| # | Decision | Why |
|---|---|---|
| P1 | **A2 Evolve is sold by review slot.** A slot is one factory pull request open for review at a time: one unit of `maxOpenPRs`, with an unlimited queue behind it | Review is the scarce resource (value 8); dev subscriptions already price a workstream this way [S-524] |
| P2 | **A4 Operate is a fixed monthly fee per app under care,** tiered by readiness level | The buyer can count apps, as an MSP prices a device [S-525] |
| P3 | **The Readiness Assessment is paid and credited against month one** | A paid first step filters buyers and is market practice [S-524] |
| P4 | **Model spend sits on the client's own account, under a cap the client merged, with no markup and no line on our invoice** | The market margin is 0 to 10% [S-528]; our fee is never indexed to spend ([model access](../model-access/README.md)); value 9 |
| P5 | **Month to month, with a pause when the queue is empty.** Price changes get one cycle's dated notice | [S-524]; effort-unit changes without notice ended in refunds [S-526] |
| P6 | **We never price on tokens, hours, headcount, pull requests or outcomes nobody can verify** | Table in section 3 |
| P7 | **Every proposal carries an exclusion list and one comparison line:** the fee as contractor days at a named, dated benchmark, never against AI tool spend | [S-525], [S-523], [S-529] |

Slots are sold only while the operator model's intake rule shows room (changes we review per operator per week) and the client's own reviewers can keep up. A price per accepted change is the only per-unit price the designs could support; the owner decided against any per-unit price (2026-11-30).

### Positioning (decision 43)
| # | Decision | Why |
|---|---|---|
| M1 | **Against vendors we say: "governed and run for you, across tools, sized to your reviewers."** "Governed pipeline" alone is retired | Every vendor read sells parts for its own agent; none sells the operation [S-530, S-531, S-532] |
| M2 | **Three things carry the claim:** one source of truth that survives a change of agent or forge; policy, run log and accounts in the client's hands; a queue limit, one "Needs you" queue and an accountable person | The gap is "a service gap, not a software gap" [S-531]; values 3, 8, 9 |
| M3 | **Two buyers, two entries.** Tech-native small teams buy method, gates and a review budget on their own tools. Non-technical founders buy an outcome | AI use is low and flat at the smallest firms, high among developers [S-534, S-533] |
| M4 | **"Rescue, then operate" is the entry offer for non-technical founders.** It is a fixed-scope variant of the Readiness Assessment, not a new offer: tests on money and permission paths, a security sweep, `AGENTS.md`, a runbook; then A4 Operate | Founders already pay for "vibe code cleanup" [S-536]; value 1 |
| M5 | **Every claim is one the buyer can check:** evidence from an executed run on each change, `.factory/` in the client's git, the run log in the client's own cloud account by default. "Factory economics" stays a target until measured | Builder.ai: the demand was real and buyers are now suspicious [S-535] |

### Task-class policy (decision 44)
| # | Decision | Why |
|---|---|---|
| T1 | **Work starts with low-risk classes:** chores, docs, style and CI | They finish most often in public data [S-538] |
| T2 | **Features and fixes stay in full review until the client's own data agrees.** Widening is the client's merged Policy change, never ours | Public rates overstate private code [S-537, S-540]; value 6 |
| T3 | **Diff-coverage rule: a change whose changed lines no test runs never reaches auto-merge,** whatever its class. Where the client's CI reports no coverage, no code path enters `autoMerge` | 64.8% of merged Python agent pull requests have no changed line executed [S-542]; value 5 |
| T4 | **We quote only the client's own numbers.** No benchmark, public merge rate, vendor multiplier or "X times faster" appears in a proposal | [S-537, S-540, S-505 to S-507] |
| T5 | **For a Solo client the proposal says the expected value verdict is "cannot tell"** before the sale | [value](../value/README.md) §5 |

T3 needs no spec change: it is a status check from a borrowed coverage tool in the client's CI, listed in `mergeTiers.autoMerge.require`. Pointers for other owners: a job template and the onboarding gap line (code health, onboarding); a task-class label on each item, which no design holds yet (delivery).

### Should `mergeTiers` generate vendors' own policy files? (decision 45)
**No, not in v1.** `mergeTiers` in the client's `.factory/` stays the single source, and our fixed checks stay the gate.

| Value | Reading |
|---|---|
| 3 Seams, not vendors | A generator puts three vendors' file formats into the Core. If one is ever built it is an adapter outside the manifest; no vendor name enters a Policy |
| 1 Thin by default | No client has named the need. We do not build for a client we have not met |
| 5 Safe by structure | A vendor's approval can be a model's judgement [S-530, S-531]. It may add review; it never lowers a tier |
| 4 Borrow proven parts | The vendor policies are beta and single-stack; not yet proven parts to lean on |

**What changes: nothing in the factory-as-code spec.** No generator, no adapter, no field. A client that already runs a vendor's approval product keeps it as one more required status, hand-written and owned by the client. Two details from the sources go to the spec's owner as a check, not an edit: policy is read from the base branch, and any new gate starts in observe mode [S-530]. **Reopen** when a client names the need and H5 has passed.

### Calibration (decision 46)
The pilot plan is now the calibration plan (section 4). A failed hypothesis changes a number, or narrows an offer. It does not reopen decisions 42 to 45, except where the plan says so.

## 2. Evidence

### What vendors ship natively
| Vendor | Approval policy / merge tiers | Review and fix agents | Gap left |
|---|---|---|---|
| Anthropic [S-530] | Claude Approvals: `.claude/approvals.yml`, strictest rule wins, observe mode (public beta, GitHub only) | Code Review; PR Steward, which never approves or merges | Claude only, GitHub only; no review-capacity limit; no run log outside Anthropic |
| Cursor [S-531] | PR Routing & Approval: risk score, `APPROVAL_POLICY.md` per directory; Origin, its own forge (early beta) | Bugbot, Security Review | Cursor only; the approve decision is a model's; nobody writes the policies for the client |
| GitHub Copilot [S-532] | Rulesets, path-scoped required reviewers, merge queue | Copilot code review, Agent Merge | GitHub only; tiering method and defaults left to the client |
| OpenAI Codex [S-532] | None published; a person submits the approval | Code review; Auto-review for in-session actions | Governance is reporting, not gating |
| Google Antigravity [S-532] | None described | None in the sources read | Spend caps and audit only |

The full table, with Devin, Factory and 8090, is in S-532. Copilot, Cursor and the three Anthropic services meter usage at about API token rates; Devin bills its own compute unit at a contract rate [S-411, S-530].

### Demand signals
| Signal | Reading |
|---|---|
| Under 20% of firms with four or fewer employees use AI, and the rate is flat under 20 employees [S-534] | "SMB" is not one segment. Segment by AI maturity, not headcount |
| 33% of small-business owners spend nothing on AI; only 10% spend $250 or more a month; 78% do not fully trust it unsupervised [S-529] | AI budgets are seat-sized. Security and trust rank above cost as barriers. Ours: we are compared with a contractor or a hire |
| Over 70% of developers use AI daily; only 37.5% of agent users said quality improved (2025); "company of one" rose from 4% to 10% [S-533] | Tech-native teams self-serve the tools and lack the gates |
| Firms now sell "vibe code cleanup"; Upwork's AI-skilled spend grew 55% and its SMB plan 132% while the total fell [S-536] | Non-technical founders pay to make AI-built apps safe and maintained |

### Small companies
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

All of this is open-source or benchmark data. None comes from our clients, which is why T4 holds.

| We can promise (process facts) | We must measure per client | We never claim |
|---|---|---|
| Every change carries evidence from an executed run | Merge rate (heartbeat 5), split by a class label the pilot adds by hand (H2) | A public benchmark or merge rate as an expectation [S-537, S-540] |
| Nothing merges alone by default; widening is the client's merged Policy | Merged unchanged against merged after edit (counted by hand; no design holds it) | A vendor's multiplier or ROI figure [S-506, S-507] |
| Model spend stops at a cap the client merged | Change fail rate against the client's own baseline (heartbeat 3) | "X times faster", hours or cash saved [S-505] |
| Work starts with the classes that finish most often in public data: chores, docs, CI (ours, from S-538) | Model cost and review minutes per accepted change (heartbeat 6, 7) | That "merged" means "good" on a weakly tested app [S-542] |
| The client holds code, policy, run log and accounts from week one | Share of changed lines run by a test (read by hand, only where the client's CI reports it) | |

## 3. Prices: starting hypotheses

All bands are ours, in USD, for launch offers only. The owner set the starting price points on 2026-11-30 (below the table); the pilots still tune them.

| Offer | Unit | Hypothesis (ours) | Nearest sourced anchor |
|---|---|---|---|
| Readiness Assessment (1–2 weeks) | Fixed fee, credited | $1,500–3,000 | An audit at $1,997, credited [S-524] |
| Rescue variant (AI-built codebase) | Fixed fee, fixed scope | $3,000–8,000 | No public price found; typical small project $10,000–49,999 [S-523] |
| A4 Operate | Per app under care, per month; tier by readiness level | $1,000–2,500 per app | MSP contracts mostly $1,000–5,000 a month per client (2023) [S-525] |
| A2 Evolve | Per review slot, per month | $2,500–5,000 first slot; about $1,500 each extra | Subscriptions from $800 to "from $4,900" a month; extra slot $1,500 [S-524] |
| Model spend | Client's account, capped | Cap from cost's defaults; reference from the assessment | [S-528], [cost](../cost/README.md) |

**Starting prices (owner, 2026-11-30, USD):** assessment $2,000; rescue $5,000; Operate $1,500 per app a month; Evolve $3,500 a month plus $1,500 per extra review slot. The guided scaffold session is $2,000, credited against the first month. The `data-context` pack has no price until a client asks.

**Sales terms (owner, 2026-11-30):** proposals carry the list price; the first three clients get 25% off for 12 weeks in return for data and a reference. We publish the fixed prices (assessment, rescue) and "from" prices for the monthly offers. Direct sales only; no marketplace listings. At most two pilots at once, one onboarding at a time. We do not publish our cost per accepted change yet.

A1 Build, A3 Modernize and Line B are not priced; they launch later (vision §8). The first cap is cost's size default, re-sized after 30 days to 120% of the measured month ([cost](../cost/README.md)). The assessment states the reference spend with headroom: by one vendor's estimate a busy day costs about eight times a typical one [S-528].

**Outside the flat fee** (the exclusion list of P7): new features under Operate; migrations; cleanup campaigns, the monthly upgrade pilot and the fixed operating work, each priced apart (owner, 2026-11-30); the guided scaffold session; out-of-hours and production on-call, which we do not give ([operator model](../operator-model/README.md)); the client's hosting, seats, telemetry plan and model spend; legal and compliance work.

**Never price on** (P6)

| Never | Why |
|---|---|
| Tokens, requests or any effort unit | It passes model variance to the buyer; Cursor and Replit both refunded [S-526]; Gartner predicts cost per agentic workflow up more than fivefold by 2028 [S-508] |
| "We cover all model bills" | Unbounded for us; our fee is never indexed to spend (model access) |
| Hours | A flat-to-falling anchor [S-523]; faster work earns less [S-527] |
| The client's headcount | It taxes the people we invite into the queue (ours, value 7); per-user revenue swings with headcount [S-525] |
| Outcomes nobody can verify | A vendor's unit is a billing definition [S-503]; outcome pricing needs high autonomy and clean attribution [S-504] |
| Pull requests, lines or merge rate | Vision §9; merge rate is not quality [S-537] |

## 4. Calibration plan

Sample: our own factory first, then two or three pilot clients for 12 weeks each, at most two at once, which is the first value note. Small counts follow delivery's rule (10 events minimum). All thresholds are ours.

| # | Hypothesis | Measure (design that produces it, or "by hand") | Starting threshold (ours) | Number it tunes | Revisited | If it fails |
|---|---|---|---|---|---|---|
| H1 | Buyers pay for the assessment and continue | By hand: assessments sold ÷ qualified conversations; how many start a monthly plan. At least one is an AI-built codebase, with readiness recorded before and after | 3 of 10 buy; at least 2 continue | Assessment and rescue fees | After 10 conversations or 6 weeks, whichever is first | Change the fee or the framing; test a free first call |
| H2 | The task-class order holds on client code | Heartbeat 5 (delivery) split by a hand-added class label; merged unchanged against edited, by hand; heartbeat 3 against the baseline (value) | Low-risk classes at 75% or more with number 3 not worse; feat and fix at 50% or more | The class list in T1; the bar for T2 | Week 12 of each pilot, with 10+ items per class; confirmed at week 24 | Narrow Operate to the classes that hold; drop any throughput wording |
| H3 | A flat fee per slot pays for our review time | Heartbeat 7 (needs cost spike 2); changes we review per operator per week (operator model); our hours per client, by hand | Fee ÷ our days at or above the contractor benchmark [S-523]; reviews inside the agreed window | Operate and slot fees; slots per operator | Week 12 of each pilot; again at week 24 | Raise the price, cut slots per operator, or price onboarding apart |
| H4 | Client-held, capped model spend is accepted and predictable | Heartbeat 6; monthly spend against the reference and days at 80% or more (value note); cost's 100% line | No month stopped at the cap; spend within half to double the reference; no client asks us to hold the bill | Cap headroom; reference spend | Day 30 (cost's re-size), then week 12 | Widen the stated headroom. Only if clients refuse to hold the account does P4 reopen (decision log, Contracts 1) |
| H5 | Vendor policy files could carry our tiers | By hand on our own factory: one tier written in a vendor's policy file in observe mode; count decisions that differ from our fixed checks | No change passes the vendor gate that our checks would stop | None; it is the reopening test for decision 45 | After 4 weeks, one vendor, 10+ changes | Decision 45 stands; record why |

**Rules for changing a number.** A number changes only on its revisit date, by a dated line in this document. Existing clients get one cycle's notice (P5). No price changes inside a pilot. A threshold that cannot be measured reads "cannot tell" and the number stays.

## 5. Owner questions

**Closed here** (were Pricing 11, 14, 15, 16): units; rescue as a variant of the assessment; the positioning line; month to month with a pause. The model account half of Contracts 1 is decided by P4.

**Pointers, no edit made:** the vision's A2 Evolve wording ("features/fixes per month" becomes slots) and its §6 "governed pipeline" row.

**Answered 2026-11-30** ([decision log](../decisions/README.md#round-7-owner-answers-2026-11-30), Round 7, P10 to P15)
1. **Which buyer first:** lead with tech-native small teams; one non-technical "rescue, then operate" client as a pilot.
2. **Price points and currency:** USD; the figures are in section 3.
3. **Pilot terms:** list price; the first three clients get 25% off for 12 weeks in return for data and a reference.
4. **Published prices:** the fixed prices (assessment, rescue) and "from" prices for the monthly offers.
5. **Channel:** direct sales only; no marketplace listings.
6. **Pilot capacity:** at most two pilots at once; one onboarding at a time.

Answered elsewhere in Round 7: the two value terms (P8) and no per-unit price (P9); the heartbeat is information only (C5); launch order accepted (P1); cleanup, upgrade pilot and operating work priced apart (P2); our cost per accepted change not published yet (P6).

**Still open:** the names (P7: later, after a trademark check). Whether pass-through counts as resale (K4a) was skipped at this early stage.
