# The Governed Software Factory (working title)

> Status: **v2 — after round 2 (10 points of view)** · 2026-11-30 · The name is undecided.
> Design phase: nothing is built or tested. "We" is one person. We take no client already under GDPR yet. No vendor named here has reviewed this paper.
> A *harness* is a vendor's agent program (Claude Code, Codex). *(spike)* marks a claim that waits on a test not yet run. Bracketed numbers point to section 10.

## 1. Abstract

AI agents made writing code cheap, but not reviewing, securing or owning it. Small companies that adopt agents ad hoc get more pull requests than they can read, changes no test runs, and uncapped model bills.

We propose a small managed service that runs coding agents under fixed rules. Agents work in sandboxes that hold no credentials. Fixed checks, not models, decide what may merge. The client's code owners review, under a queue cap they can keep up with. The client holds the code, the factory definition, the run log and the accounts, and can run it without us.

## 2. The problem

**Review.** Across 655 firms, time from pull request to merge rose 56% after agent adoption, and senior review capacity limited output growth [1]. At Anthropic, agents spend about 80% of interactive session time waiting on people [2].

**Stability.** Throughput goes up and so does instability [3]. In one controlled study developers felt faster with AI and measured slower [4]. The speed gain fades in about two months; warnings and complexity stay [5].

**Ownership.** Vendors ship parts, each for its own agent. One source record, read 2026-11-30, rates their approval policies [27]:

| Rating | Vendor | Gap left |
|---|---|---|
| Full | GitHub Copilot | GitHub only; tiers left to the client |
| Full (beta) | Cursor | Cursor only; a model decides |
| Partial (public beta) | Anthropic | Claude and GitHub only; no review-capacity limit |
| Partial | Devin (an auto-approver); Factory (review automations) | One vendor's agent; the client runs it |
| None published | OpenAI Codex; Google Antigravity | Reporting, spend caps and audit only |

In the documents we read, no vendor writes the client's policy, sizes the queue to the client's reviewers, or answers for the result.

Public results overstate what a small company will see on its own code [7]:

- Merged agent pull requests: chores 84%, docs 82%, features and fixes 66% (repos with 100+ stars).
- Tasks resolved: under 20% on private startup code, 42–44% on a public benchmark, about 30% of whose tasks were later found broken.
- 64.8% of merged Python agent pull requests have no changed line run by a test.

All is open data, read from summaries; none is from clients. We quote only a client's own numbers.

## 3. Our answer: a service, not a tool

A vendor can ship every feature below. We sell the service and operating model around them: a person who answers for the result (section 7).

**One queue, one set of rules.** Agent runs and human sessions share one queue and one set of gates [8]. Every item has an accountable human. No agent approves, merges or widens its own rights.

**Everyone builds, with their own tools.** Anyone at the client can ask for a change, from a CLI, MCP or chat. Their level sets how far it goes: Ship (may merge), Build (stops at a pull request) or Propose (requests only) [9]. We configure existing harnesses and build none [10].

**The client owns it.** The code, the factory definition (`.factory/` in the client's git), the host, the run log and the model account sit in the client's accounts from week one. The contract will add a perpetual licence to keep and run it; counsel has yet to draft it. If we leave, the client keeps and may run all of it; it loses updates and upkeep.

**Handover is not a phase.** The client's people lead changes from month one. Four exit checks, a contract term, confirm it; each side pays its own time [11]:

- **Client-led change:** a named owner takes a real request from brief to release.
- **Teach-back:** the owner explains one agent-written change and one decision record.
- **Client primary:** client owners run the review queue through one policy change, one update and one drill.
- **Two owners:** two client people own `.factory/`; a solo founder, one and a backup.

## 4. How it works

![Component overview](../architecture/diagrams/01-overview.png)

*The proxy is the only way out of a sandbox [12].*

One service, one Postgres store, one host per client. v1 integrates GitHub, the Anthropic API (OpenRouter selectable), an open-source sandbox and OpenTelemetry. Other code hosts and model providers are planned, not in v1.

A person asks and a skill drafts a brief. A client team member accepts it; nothing runs before this. The item waits for room in the budget and the review limit. The service starts a disposable sandbox and a version-pinned harness, then itself opens a pull request with the run's evidence [13][14]. The client's CI runs, fixed checks pick the merge tier, and a client code owner or the service merges, as the tier allows.

**Who pays for the model.** All client work runs on an API key the client owns, per token, under a cap. A person's own agent runs on their own plan, under its limits, outside the factory's count and cap.

**One exception.** The owner's proof of concept runs unattended on the owner's own Claude Code subscription, machine and repos. Our reading of Anthropic's terms: a person running `claude -p` on their own repos is documented as allowed; a factory running unattended is not allowed on Pro or Max, and unclear on Team or Enterprise. We have not asked Anthropic; a no ends it, and the stake is the owner's account. Agent commands can read the stored login, which breaks our own safety rule; a dedicated VM limits the loss. There is no dollar cap. The owner accepts this for their own account only. No client work runs this way [15].

## 5. Safety by structure

We assume every agent will be fooled and every runtime has an unpatched bug. Safety comes from what an agent cannot reach, never from what a prompt asks [16]. None of this is tested. It limits damage; it does not stop an agent being fooled.

| Risk | Structural answer |
|---|---|
| **Stolen credentials** *(spike)* | The sandbox holds none. A proxy outside it holds the model key and test keys, both long-lived, and adds each only for its registered address. The model key has a provider spend limit. Code-host tokens stay in the service. No run gets production credentials [17] |
| **Sandbox escape** *(spike)* | One microVM per run. Without KVM a run stops, unless the client merges a policy allowing gVisor, a weaker boundary (unverified) [13] |
| **Data leaving** *(spike)* | All traffic passes the run's proxy: default-deny, registries read-only, allowed hosts only |
| **Prompt injection** | Customer input and CI output are data, never instructions. A run reads only the accepted brief [18] |
| **Bad code merged** | The agent has no code-host credential. The service publishes to the run's own branch. Fixed checks decide the tier |
| **Poisoned memory** | Context reaches a run only from the protected branch. Agent instructions, skills and package config never auto-merge |
| **Runaway spend** | A dollar cap per run and a monthly cap, counted at the proxy. At 80% of the monthly cap only work a person accepted, and alerts, start. At 100% nothing starts until the client raises the cap or the month ends: the cap bounds cost, so output varies. Until the proxy can read usage *(spike)*, it counts calls and the provider's limit is the hard stop [19] |
| **Our own access** *(spike)* | A grant in the client's cloud: one client, 30 minutes by default; writes need an approver (at a solo firm, the client's contact). No credential of ours spans two clients. Updates arrive as a pull request the client merges [20] |

**Where data goes.** Code and briefs go to the client's model provider. On the Anthropic API, commercial terms bar training on client content while the Development Partner Program stays off. On OpenRouter, training and logging are account settings the client must set, and upstream providers' terms apply. These are contract terms, not controls. We promise no zero retention. The client's provider account answers for what agents do; a usage-policy breach can suspend it [15].

Brief text in the run log is masked and expires after 30 days; nightly dumps can keep it 30 days longer. Traces hold no text; they stay in the client's Langfuse account (US parent). We process some personal data: staff names, emails, code-host handles, and customer text in issues. We act as a processor and must notify within 72 hours of learning of a breach [26].

## 6. Quality and proof

**Who reviews.** The client's code owners approve and merge, as the tier requires. Our operator proposes `.factory/` changes and cannot merge alone. We take a new client only when our last four weeks of reviews show room [20]. The designs do not yet say which client changes we review before the client does.

**Gates.** Per project, a skill drafts how to verify and a person accepts it; each pull request carries evidence from executed runs [21]. Fixed checks grade each app from 1 to 4; only level 4 may auto-merge [22]. A CI job fails any change that leaves the code worse than the commit it branched from [5].

**Merge tiers.** Auto-merge, one-click approve, full review. Fixed checks pick the tier; a model can raise it, never lower it. Anything unmatched gets full review [23]. By default nothing merges alone; widening is the client's own merged policy change. A change whose changed lines no test runs never auto-merges. Work starts with chores, docs, style and CI; features and fixes stay in full review until the client's own data says otherwise [7].

**Heartbeat.** Each week the client sees at most eight numbers per app, speed always beside stability. A solo client sees six, because two need three reviewers. No per-person data [24].

**Value verdicts.** The client first merges success criteria and a baseline from its own history. At weeks 12 and 24, each judged number gets one word [25]:

| Verdict | Meaning | What follows |
|---|---|---|
| **Better** | Beyond what the client's history could show by chance; stands only from week 24 | Nothing |
| **No better** | The number did not move, or got worse | The last month's fee is credited. That is the whole remedy |
| **Cannot tell** | Too little data to judge | A credit only if an agreed plain fact fails: reverts, spend against the reference, exit checks |

Week 12 can only count against us. "Cannot tell" is the expected result for a solo founder or a team with no history, and we say so before the sale. The client can leave in any month, whatever the verdict. Whether the credit is a refund or a credit note is not set. Some buyers will not accept "cannot tell".

## 7. What we sell and what it costs

For existing codebases. Prices are USD **starting points that the pilots tune** [6].

| Offer | What it is | Starting price |
|---|---|---|
| **Readiness Assessment** | 1–2 weeks: readiness level per app, `AGENTS.md`, verification gaps | $2,000, credited against month one |
| **Rescue** | The assessment for an AI-built codebase: tests on money and permission paths, a security sweep, `AGENTS.md`, a runbook | $5,000 |
| **Evolve** | Changes to your codebase. One slot is one factory pull request waiting on your reviewers at a time; the rest queue | From $3,500 a month; $1,500 per extra slot |
| **Operate** | Care for an app: triage, fixes (through your reviewers), dependencies. Tiered by readiness level | From $1,500 per app a month |

**The full bill:**

| Line | Paid to | Fixed or variable | Amount |
|---|---|---|---|
| Our fee | Us | Fixed | As above |
| Model spend | The client's provider; no markup, never on our invoice | Variable, capped | First-month cap: $300 (up to 5 people), $1,500 (6–30), $5,000 (50–150); none set for 31–49. Then 120% of the measured month. Our guesses [19] |
| Host | The client's cloud | Fixed, unpriced | One always-on Linux host with KVM; cost unmeasured *(spike)* |
| Seats | The client's vendors | Per seat, unpriced | Code host, CI, telemetry, tools. Vendor agent plans we read list at $8–500 a month, plus usage [27] |

**Example:** one Evolve slot, up to 5 people, month one, list price. $3,500 fee + at most $300 model spend = **at most $3,800**, plus host and seats. The $2,000 assessment already paid counts toward the fee.

**Provider limit.** Anthropic caps a new organisation at $500 a month or less until it grants a higher tier. Onboarding sets our cap at or below the tier and requests an increase where needed [15].

**Quoted separately, before work starts:** cleanup campaigns, the monthly upgrade pilot, migrations, new features under Operate, a guided scaffold session ($2,000, credited), and per-client operating work. The designs name that last item without listing it; a proposal must list it before a client signs. Legal work is not ours to give. The liability cap is not set [26].

- **What the fee buys:** a person who writes your merge policy with you, keeps the factory updated and answers for it. It does not replace your reviewers. We do not know yet what one slot yields per week.
- **Month to month.** A price change gets one billing cycle's notice; none inside a pilot. A pause when the queue is empty is planned; whether the fee then stops is not set. The first three clients get 25% off for 12 weeks in return for data and a reference.
- **Response:** we acknowledge a factory fault within two working days, outside at most four closure weeks a year, announced 14 days ahead. Late: a 5% credit per day, capped at 25%. No resolution time, no 24/7, no production on-call.

We never price on tokens, hours, pull requests or unverifiable outcomes.

## 8. Who it is for, and who it is not for

**For,** in this order:

1. Tech-native small teams that use AI tools daily and lack the gates.
2. Non-technical founders with an AI-built app: Rescue, then Operate. One such client, as a pilot.

Demand is unproven. Agencies (Redwerk, Slopfix) already sell cleanup of AI-built apps; we did not check their terms [28]. Yet 33% of small-business owners spend nothing on AI [6].

**Not for (today):** clients already under GDPR, or any high-risk use under the EU AI Act, until counsel has answered [26]; teams that need 24/7 response or production on-call; teams not on GitHub, or that need SSO or cloud model providers on day one; anyone who wants no human in the loop or a promised speed multiplier; enterprises.

## 9. Limits and open questions

- **Nothing is built;** there is no client evidence. Prices and thresholds are hypotheses, tested on set dates [6]. Two decide the business. *Buyers pay:* 3 of 10 qualified conversations buy the assessment and at least 2 continue (after 10 conversations or 6 weeks). *The fee covers our time:* fee per day of our work at or above a contractor benchmark, reviews inside the agreed window (weeks 12 and 24).
- **Solo operator.** At most two pilots at once: two Evolve slots at 25% off are $5,250 a month. When to hire is undecided. Factory updates stop when we stop. The client's runs and deploys continue; a broken factory queues work and stops [20].
- **Legal items deferred.** Contract terms are not drafted. We do not resell or re-bill model access: the client contracts with and pays the provider. Counsel has yet to confirm that this is not resale [26].
- **Vendors move fast.** v1 is as limited as theirs: GitHub and one model provider. They can ship fixed checks, a capped queue and a client-held run log. We bet small companies will pay for the service, not the features. That bet could be wrong.
- **Precedent.** Builder.ai sold AI-built software as a service, reportedly overstated its automation, and entered insolvency in 2025 [28].

## 10. References

Paths are relative to the repository root. S-IDs are entries in `research/sources/`.

1. Review bottleneck: `research/findings/F-003-three-lanes-one-factory.md` [S-079]; source record `research/sources/papers/chen-stratton-*` (56.1%, 655 firms).
2. Agents waiting on people: F-003 [S-065].
3. Throughput and instability: `research/findings/F-022-client-delivery.md` [S-431, S-432]; F-023 [S-396].
4. Felt faster, measured slower: F-022 [S-429].
5. Code health and ratchets: `docs/code-health/README.md`; `research/findings/F-023-code-health.md` [S-394, S-400].
6. Market, prices, demand and calibration: `docs/business/README.md` (decisions 42–46; §2 demand signals [S-529]; §4 hypotheses H1 and H3); `docs/decisions/README.md` (Round 7, P1–P17); `research/findings/F-027-business-first-proposal.md`.
7. Small-company evidence and task-class policy: `docs/business/README.md` §1–2 [S-538, S-540, S-542].
8. Lanes: F-003; `research/SCOPE.md`.
9. Levels: `research/findings/F-005-everyone-builds.md`.
10. Doors: `docs/adr/0003-doors-not-a-harness.md`; ADR-0002.
11. Ownership and handover: `docs/01-vision.md` §7; `docs/delivery/README.md` (Handover; decision C4); licence terms in `docs/compliance/README.md` (Contracts).
12. Architecture: `docs/architecture/README.md` (diagrams 01–04).
13. Runtime and sandbox: `docs/runtime/README.md`; `research/findings/F-011-runtime.md`.
14. Execution: `docs/architecture/execution.md` (diagrams 11–13).
15. Model access, provider terms and the PoC: `docs/model-access/README.md`; `docs/decisions/README.md` (decision 47, K4a) [S-464, S-465, S-478, S-479, S-480]; source records `research/sources/platforms/terms-*.md`.
16. Security: `docs/security/README.md`; `research/findings/F-015-security-and-isolation.md`.
17. Identity: `docs/identity/README.md`; F-013.
18. Signals and agent requests: `docs/signals/README.md`; `docs/agent-requests/README.md`.
19. Cost: `docs/cost/README.md` (caps, 80% and 100% rules, defaults per size); F-024.
20. Operator model: `docs/operator-model/README.md` (response terms; decision C3); F-020.
21. QA gates: `research/findings/F-007-self-built-qa-gates.md`.
22. Readiness: `docs/onboarding/README.md` §4.
23. Merge tiers: `research/findings/F-006-autonomous-shipping.md`; `docs/factory-as-code/README.md`.
24. Heartbeat: `docs/delivery/README.md`; F-022.
25. Value: `docs/value/README.md` (§5; decision P8); `research/findings/F-026-proving-value.md`.
26. Compliance and data handling: `docs/compliance/README.md` [S-356]; F-021; decision log (K2, K3, K4a, K5, C6).
27. Vendors: competitor table and plan prices in `research/sources/platforms/market-codex-governance-and-google-antigravity-enterprise.md` [S-532]; `docs/business/README.md` §2 [S-530, S-531].
28. Service competitors and precedent: `research/sources/articles/market-vibe-code-cleanup-register-and-upwork-q3-2026.md` [S-536]; `research/sources/articles/market-builder-ai-collapse-2025.md` [S-535].
