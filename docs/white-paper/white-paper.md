# The Governed Software Factory (working title)

> Status: **v3.2 — final draft for the owner (10 points of view, compact edit; attended lane and decisions 48–54 added; section 6, agentic defence, added for decision 74)** · 2026-12-01 · Name undecided.
> The proof of concept is built and tested on fakes and runs locally; no client runs it yet. "We" is one person. No client already under GDPR yet. No vendor named here has reviewed this paper.
> *Harness*: a vendor's agent program (Claude Code, Codex). *(spike)*: a claim awaiting a test. Bracketed numbers: section 11.

## 1. Abstract

AI agents made writing code cheap, but not reviewing, securing or owning it. Small companies adopting them ad hoc get more pull requests than they can read, untested changes and uncapped model bills.

We propose a small managed service that runs coding agents under fixed rules. Sandboxes hold no credentials. Fixed checks, not models, decide what merges. The client's code owners review, under a queue cap they can keep up with. The client holds the code, factory definition, run log and accounts, and can run it without us.

Attackers now use AI to exploit flaws sooner after disclosure. Our thesis is that only agentic development can patch at that pace. So from its first version the factory watches dependencies and alerts and raises security fixes; people still decide what merges (section 6).

## 2. The problem

**Review.** Across 655 firms, time from pull request to merge rose 56% after agent adoption; senior review capacity limited output growth [1].

**Stability.** Throughput and instability rise together [2]. In one controlled study developers felt faster with AI and measured slower [3]. The gain fades in about two months; warnings and complexity stay [4].

**Evidence.** Public results overstate what a small company will see [5]: under 20% of tasks resolved on private startup code against 42–44% on a public benchmark (about 30% of its tasks later found broken); 64.8% of merged Python agent pull requests have no changed line run by a test. Open data, read from summaries; we quote only a client's own numbers.

**Ownership.** Vendors ship parts, each for its own agent. One source record, read 2026-11-30, rates their approval policies [6]:

| Rating | Vendor | Gap left |
|---|---|---|
| Full | GitHub Copilot | GitHub only; client sets tiers |
| Full (beta) | Cursor | Cursor only; a model decides |
| Partial (public beta) | Anthropic | Claude and GitHub only; no review-capacity limit |
| Partial | Devin (auto-approver); Factory (review automations) | Own agent only; client runs it |
| None published | OpenAI Codex; Google Antigravity | Reporting, spend caps, audit only |

In the documents we read, no vendor writes the client's policy, sizes the queue to the client's reviewers, or answers for the result.

## 3. Our answer: a service, not a tool

A vendor can ship every feature below. We sell the service around them: a person who answers for the result.

- **One queue, one set of rules.** Agent runs and human sessions share one queue and one set of gates [7]. Every item has an accountable human. No agent approves, merges or widens its own rights.
- **Everyone builds, with their own tools.** Anyone at the client can request a change by CLI, MCP or chat. Their level sets how far it goes: Ship (may merge), Build (stops at a pull request) or Propose (requests only) [8]. We configure existing harnesses and build none [9]. Engineers who drive several agent sessions at once (the *attended lane*) stay on the same line: their session pull requests join one "needs you" list, and a cap limits how many reach reviewers at once [28].
- **The client owns it.** Code, factory definition (`.factory/` in the client's git), host, run log and model account sit in the client's accounts from week one. A perpetual licence to keep and run it awaits counsel's draft. If we leave, the client loses only updates and upkeep.
- **Handover is not a phase.** Client people lead changes from month one. Four exit checks, a contract term, confirm it; each side pays its own time [10]: a named owner takes a real request from brief to release, and explains one agent-written change and one decision record; client owners run the review queue through one policy change, one update and one drill; two client people own `.factory/` (solo founder: one and a backup).

## 4. How it works

![Component overview](../architecture/diagrams/01-overview.png)

One service, one Postgres store and one host per client [11]. v1 integrates GitHub, the Anthropic API (OpenRouter selectable), an open-source sandbox and OpenTelemetry; other code hosts and model providers are planned.

A person asks and a skill drafts a brief; nothing runs until a client team member accepts it. The item waits for room in the budget and the review limit. The service starts a disposable sandbox and a version-pinned harness, then itself opens a pull request with the run's evidence [12][13]. The client's CI runs, fixed checks pick the merge tier, and a client code owner or the service merges.

**Who pays for the model.** Client work runs per token on a capped API key the client owns. A person's own agent runs on their own plan, under its limits, outside the factory's count and cap.

**One exception.** The owner's proof of concept runs unattended on the owner's own Claude Code subscription, machine and repos. Our reading of Anthropic's terms: `claude -p` on one's own repos is documented as allowed; an unattended factory is not allowed on Pro or Max, and unclear on Team or Enterprise. We have not asked; a no ends it, and the stake is the owner's account. Agent commands can read the stored login, breaking our own safety rule; a dedicated VM limits the loss. No dollar cap. No client work runs this way [14].

## 5. Safety by structure

Safety comes from what an agent cannot reach, never from what a prompt asks [15]. None of this is tested; it limits damage, it does not stop an agent being fooled.

| Risk | Structural answer |
|---|---|
| **Stolen credentials** *(spike)* | The sandbox holds none. A proxy outside it holds the long-lived model and test keys and adds each only for its registered address. The model key has a provider spend limit; code-host tokens stay in the service; no run gets production credentials [16] |
| **Sandbox escape** *(spike)* | One microVM per run. Without KVM a run stops, unless the client merges a policy allowing gVisor, a weaker, unverified boundary [12] |
| **Data leaving** *(spike)* | The proxy is the only way out: default-deny, registries read-only, allowed hosts only |
| **Prompt injection** | Customer input and CI output are data, never instructions. A run reads only the accepted brief [17] |
| **Bad code merged** | The agent has no code-host credential; the service publishes to the run's own branch; fixed checks decide the tier |
| **Poisoned memory** | Context reaches a run only from the protected branch. Agent instructions, skills and package config never auto-merge |
| **Runaway spend** | Dollar caps per run and per month, counted at the proxy. At 80% of the monthly cap only alerts and person-accepted work start; at 100% nothing starts until the client raises the cap or the month ends. Cost is bounded, so output varies. Until the proxy can read usage *(spike)*, it counts calls and the provider's limit is the hard stop [18] |
| **Our own access** *(spike)* | A grant in the client's cloud: one client, 30 minutes by default; writes need an approver (at a solo firm, the client's contact). No credential of ours spans two clients. Updates arrive as pull requests the client merges [19] |

**Data.** Code and briefs go to the client's model provider. Anthropic's commercial API terms bar training on client content while the Development Partner Program stays off; on OpenRouter the client must set training and logging itself, and upstream providers' terms apply. These are contract terms, not controls; we promise no zero retention. The client's provider account answers for what agents do, and a usage-policy breach can suspend it [14].

Masked brief text stays in the run log 30 days, and up to 30 more in nightly dumps. Traces hold no text and sit in the client's Langfuse account (US parent). We process staff names, emails, code-host handles and customer text in issues, and must notify within 72 hours of learning of a breach [20].

## 6. Agentic defence

**The problem for a client.** Attackers now use AI to turn published flaws into working attacks, and the time to patch is shrinking [29]:

| Signal | Number |
|---|---|
| Median time from CVE publication to confirmed exploitation | 120 days in 2025; 80 days in the first half of 2026 (VulnCheck, via CSO Online) |
| New CVEs a month | 5,045 in January 2026; 10,740 in August 2026 (CSO Online) |
| Zero-days exploited in the wild | 90 in 2025 (Google Threat Intelligence Group) |
| Patching AI-found bugs | About two weeks per high or critical bug; 75 of 530 disclosed open-source bugs patched at the time of the report (Anthropic, self-reported) |

Defenders have the same tools. In DARPA's AI Cyber Challenge, the finalists' systems found 86% of planted bugs and patched 68%, at about 45 minutes and $152 per task. Google says its Big Sleep agent found an SQLite flaw known only to attackers, and it was fixed before it was exploited [29]. Some of these sources were read only in summary.

**Our thesis.** A team patching by hand cannot keep pace with attackers who use AI. Only agentic development that finds, fixes and patches at the same speed and scale, live and on demand, can. A software factory does that work under tiers that people control. This is the owner's reading of the evidence; the parts below are built in the proof of concept but not yet measured on a client.

**What the first version (v0.8) adds** [29]:

| Part | Rule |
|---|---|
| Security fast lane | Security fixes do not wait behind routine work |
| Dependency watch | Daily, each app's dependencies checked against public advisories (OSV, GitHub) |
| Alerts | An alert with fixed fields wakes an agent; it triages and raises at most one request. Brought forward from v1.x |
| Private raises | A security finding is a `private` request, seen only by Ship-level members; a person is paged [17] |
| Security pack | An add-on, brought forward from v1.x: a scheduled lane that raises private requests, and a monitor for third-party browser scripts [15] |
| Log watch | Optional, per app, off by default. The client's own monitoring sends fixed-field alerts to the client's webhook path. The agent never reads raw logs |

**People decide merges.** Section 7's tiers apply unchanged. Only a low-risk tier the client has switched on merges without a click. A fix an agent raised itself never merges alone [17]. Everything else waits for a client code owner. No run gets production credentials. Our response terms do not change: no 24/7, no production on-call.

**Later, on a named need:** log watch beyond fixed-field alerts from one app, and a dedicated vulnerability-hunting system like the AIxCC finalists', which are open source but not light to run [29].

## 7. Quality and proof

| Control | Rule |
|---|---|
| **Who reviews** | The client's code owners approve and merge, as the tier requires. A founder with no engineer is the code owner and approves; then the fixed checks carry most of the weight. Our operator proposes `.factory/` changes and cannot merge alone. We take a new client only when our last four weeks of reviews show room [19] |
| **Gates** | Pull requests carry evidence from executed runs [21]. Fixed checks grade each app 1–4; only level 4 may auto-merge [22]. CI fails a change that leaves the code worse than its base commit [4] |
| **Merge tiers** | Auto-merge, one-click approve, full review. Fixed checks pick the tier; a model can raise it, never lower it; unmatched changes get full review [23]. By default nothing merges alone; widening is the client's own merged policy change. Changes whose changed lines no test runs never auto-merge. Work starts with chores, docs, style and CI; features and fixes stay in full review until the client's own data says otherwise [5] |
| **Heartbeat** | Weekly, at most eight numbers per app (six for a solo client), speed beside stability, no per-person data [24] |

**Value verdicts.** The client first merges success criteria and a baseline from its own history. At weeks 12 and 24 each judged number gets one word [25]:

| Verdict | Meaning | What follows |
|---|---|---|
| **Better** | Beyond what the client's history could show by chance; stands only from week 24 | Nothing |
| **No better** | The number did not move, or got worse | The last month's fee is credited. That is the whole remedy |
| **Cannot tell** | Too little data to judge | A credit only if an agreed plain fact fails: reverts, spend against the reference, exit checks |

Week 12 can only count against us. We say before the sale that a solo founder or a team with no history should expect "cannot tell"; some buyers will not accept that. The client can leave in any month, whatever the verdict.

## 8. What we sell and what it costs

For existing codebases. Prices are USD **starting points that the pilots tune** [26].

| Offer | What it is | Starting price |
|---|---|---|
| **Readiness Assessment** | 1–2 weeks: readiness level per app, `AGENTS.md`, verification gaps | $2,000, credited against month one |
| **Rescue** | The assessment for an AI-built codebase: tests on money and permission paths, a security sweep, `AGENTS.md`, a runbook | $5,000 |
| **Evolve** | Changes to your codebase. One slot is one factory pull request waiting on your reviewers at a time; the rest queue | From $3,500 a month; $1,500 per extra slot |
| **Operate** | Care for an app: triage, fixes (through your reviewers), dependencies. Tiered by readiness level | From $1,500 per app a month |

The fee buys a person who writes your merge policy with you, keeps the factory updated and answers for it. It does not replace your reviewers.

| Bill line | Paid to | Kind | Amount |
|---|---|---|---|
| Our fee | Us | Fixed | As above |
| Model spend | The client's provider; no markup, never on our invoice | Variable, capped | First-month cap: $300 (1–5 people), $1,500 (5–30), $5,000 (50–150); then 120% of the measured month. Our guesses [18] |
| Host | The client's cloud | Fixed, unpriced | One always-on Linux host with KVM; cost unmeasured *(spike)* |
| Seats | The client's vendors | Per seat, unpriced | Code host, CI, telemetry, tools. Vendor agent plans we read list at $8–500 a month, plus usage [6] |

**Example:** one Evolve slot, 1–5 people, month one, list price: $3,500 fee + at most $300 model spend = **at most $3,800**, plus host and seats. The $2,000 assessment already paid counts toward the fee.

- **Provider limit.** Anthropic caps a new organisation at $500 a month or less until it grants a higher tier; onboarding sets our cap at or below it and requests an increase where needed [14].
- **Quoted separately, before work starts:** cleanup campaigns, the monthly upgrade pilot, migrations, new features under Operate, a guided scaffold session ($2,000, credited) and per-client operating work. Legal work is not ours to give.
- **Month to month.** A price change gets one billing cycle's notice; none inside a pilot. The first three clients get 25% off for 12 weeks in return for data and a reference.
- **Response.** We acknowledge a factory fault within two working days, outside at most four closure weeks a year, announced 14 days ahead. Late: a 5% credit per day, capped at 25%. No resolution time, no 24/7, no production on-call.

## 9. Who it is for, and who it is not for

**For,** in this order: tech-native small teams that use AI tools daily and lack the gates; then non-technical founders with an AI-built app (Rescue, then Operate), one such client as a pilot.

Demand is unproven. Agencies (Redwerk, Slopfix) already sell cleanup of AI-built apps; we did not check their terms [27]. Yet 33% of small-business owners spend nothing on AI [26].

**Not for (today):** clients already under GDPR, or any high-risk use under the EU AI Act, until counsel has answered [20]; teams needing 24/7 response, production on-call, a code host other than GitHub, or SSO or cloud model providers on day one; anyone wanting no human in the loop or a promised speed multiplier; enterprises.

## 10. Limits and open questions

- **Nothing is built;** there is no client evidence. Prices and thresholds are hypotheses [26]. Two decide the business. *Buyers pay:* 3 of 10 qualified conversations buy the assessment and at least 2 continue (after 10 conversations or 6 weeks). *The fee covers our time:* fee per day of our work at or above a contractor benchmark, reviews inside the agreed window (weeks 12 and 24).
- **Solo operator.** At most two pilots at once: two Evolve slots at 25% off are $5,250 a month. When to hire is undecided. Factory updates stop when we stop; the client's runs and deploys continue; a broken factory queues work and stops [19].
- **Legal items deferred.** Contract terms are not drafted; the liability cap is not set. We do not resell or re-bill model access: the client contracts with and pays the provider. Counsel has yet to confirm this is not resale [20].
- **Vendors move fast.** v1 is as limited as theirs (GitHub, one model provider), and they can ship every feature here. We bet small companies will pay for the service; that bet could be wrong.
- **A non-technical reviewer.** A founder with no engineer approves code they cannot fully read; tests, merge tiers and the never-auto-merge list must carry it [26].
- **Not set:** what one slot yields per week; which client changes we review before the client does; whether a credit is a refund or a credit note; whether the fee stops during a planned pause.
- **Design gap, operating work.** The designs price "fixed operating work" apart from the fee without defining it; a proposal must list it before a client signs.
- **Design gap, cap bands.** The cost design's size bands overlap at 5 people and set no cap for 31–49.

## 11. References

Paths are relative to the repository root. S-IDs are entries in `research/sources/`.

1. Review bottleneck: `research/findings/F-003-three-lanes-one-factory.md` [S-079]; source record `research/sources/papers/chen-stratton-*` (56.1%, 655 firms).
2. Throughput and instability: `research/findings/F-022-client-delivery.md` [S-431, S-432]; F-023 [S-396].
3. Felt faster, measured slower: F-022 [S-429].
4. Code health and ratchets: `docs/code-health/README.md`; `research/findings/F-023-code-health.md` [S-394, S-400].
5. Small-company evidence and task-class policy: `docs/business/README.md` §1–2 [S-538, S-540, S-542].
6. Vendors: competitor table and plan prices in `research/sources/platforms/market-codex-governance-and-google-antigravity-enterprise.md` [S-532]; `docs/business/README.md` §2 [S-530, S-531].
7. Lanes: F-003; `research/SCOPE.md`.
8. Levels: `research/findings/F-005-everyone-builds.md`.
9. Doors: `docs/adr/0003-doors-not-a-harness.md`; ADR-0002.
10. Ownership and handover: `docs/01-vision.md` §7; `docs/delivery/README.md` (Handover; decision C4); licence terms in `docs/compliance/README.md` (Contracts).
11. Architecture: `docs/architecture/README.md` (diagrams 01–04).
12. Runtime and sandbox: `docs/runtime/README.md`; `research/findings/F-011-runtime.md`.
13. Execution: `docs/architecture/execution.md` (diagrams 11–13).
14. Model access, provider terms and the PoC: `docs/model-access/README.md`; `docs/decisions/README.md` (decision 47, K4a) [S-464, S-465, S-478, S-479, S-480]; source records `research/sources/platforms/terms-*.md`.
15. Security: `docs/security/README.md`; `research/findings/F-015-security-and-isolation.md`.
16. Identity: `docs/identity/README.md`; F-013.
17. Signals and agent requests: `docs/signals/README.md`; `docs/agent-requests/README.md`.
18. Cost: `docs/cost/README.md` (caps, 80% and 100% rules, defaults per size); F-024.
19. Operator model: `docs/operator-model/README.md` (response terms; decision C3); F-020.
20. Compliance and data handling: `docs/compliance/README.md` [S-356]; F-021; decision log (K2, K3, K4a, K5, C6).
21. QA gates: `research/findings/F-007-self-built-qa-gates.md`.
22. Readiness: `docs/onboarding/README.md` §4.
23. Merge tiers: `research/findings/F-006-autonomous-shipping.md`; `docs/factory-as-code/README.md`.
24. Heartbeat: `docs/delivery/README.md`; F-022.
25. Value: `docs/value/README.md` (§5; decision P8); `research/findings/F-026-proving-value.md`.
26. Market, prices, demand and calibration: `docs/business/README.md` (decisions 42–46; §2 demand signals [S-529]; §4 hypotheses H1 and H3); `docs/decisions/README.md` (Round 7, P1–P17; Round 10, decision 49); `research/findings/F-027-business-first-proposal.md`.
27. Service competitors: `research/sources/articles/market-vibe-code-cleanup-register-and-upwork-q3-2026.md` [S-536].
28. Attended lane: `docs/attended-lane/README.md`; `research/findings/F-029-attended-lane.md` [S-565, S-571, S-591]; decision 48.
29. Agentic defence: `docs/decisions/README.md` (decision 74; decision 68 for auto-merge); `docs/security/README.md` (Proactive defence); research question Q28; `research/findings/F-015-security-and-isolation.md`; source records `research/sources/articles/isolate-ai-found-vulns-aixcc-big-sleep-and-exploit-timelines.md` [S-344] and `research/sources/articles/isolate-anthropic-project-glasswing-and-patch-bottleneck.md` [S-343].
