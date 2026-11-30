# The Governed Software Factory (working title)

> Status: **v1 — after round 1 (5 points of view)** · 2026-11-30 · The framework's name is undecided; "the factory" is a placeholder.
> Design phase: nothing described here is built or tested. Items marked *(spike)* are unproven. Every price is a starting point.
> "We" is one person at launch. We do not yet take clients that are under GDPR (section 5).
> Numbers in square brackets point to the references in section 11.

## 1. Abstract

AI agents made writing code cheap. They did not make reviewing, securing or owning it cheap. Small companies that adopt agents ad hoc get more pull requests than they can read, changes no test runs, and model bills nobody capped.

We propose a thin, governed software factory, sold as a service. Agents work in sandboxes that hold no credentials. Fixed checks, not models, decide what may merge. The client's own code owners review, and the queue is capped so they can keep up. The client holds the code, the factory definition, the run log and the accounts, and can keep running the factory without us.

This paper describes the design, what we sell, the full bill, and what we do not yet know.

## 2. The problem

Agents write code fast. Three things do not keep up.

**Review.** Across 655 firms, time from pull request to merge rose 56% after agent adoption, and senior review capacity limited output growth [1]. At one model vendor, agents spend about 80% of interactive session time waiting on people [2].

**Stability.** Throughput goes up and so does instability [3]. Developers in one controlled study felt faster with AI and were measured slower [4]. Warnings and complexity rise and stay, while the speed gain fades in about two months [5]. Agents told to run a check sometimes skip it or loosen the limit [5].

**Ownership.** Vendors ship parts, each for its own agent [30]:

| Vendor | What it ships | Gap left |
|---|---|---|
| Anthropic | Claude Approvals (policy file, public beta), Code Review | Claude and GitHub only; no review-capacity limit; run log stays with the vendor |
| Cursor | PR Routing & Approval (early beta), Bugbot | Cursor only; the approve decision is a model's |
| GitHub Copilot | Rulesets, required reviewers, merge queue, code review | GitHub only; tiers and defaults left to the client |
| OpenAI Codex | Code review; no approval policy published | Governance is reporting, not gating |
| Google Antigravity | Spend caps and audit; no approval policy described | No pull-request gating |
| Devin | Review with an auto-approver | Closed; one vendor's agent |
| Factory | Review automations, "Agent Readiness" | Enterprise focus; the client runs and configures it |

Only Anthropic and Cursor ship approval policies. In the vendor documents we read, none writes the policy for the client, caps the queue to the client's review capacity, or answers for the result. We did not check agencies' terms. Agencies already sell one-off cleanup of AI-built apps (Redwerk, Slopfix) [31]; our design leaves a running, client-owned factory behind instead.

Public results overstate what a small company will see on its own code [7]:

| Finding | Number | Caveat |
|---|---|---|
| Task class matters more than the agent | Merged: chores 84%, docs 82%, features and fixes 66% | Repos with 100+ stars |
| Merge rate depends on the repo | 92% in repos with no stars, 60% at 1,000+ stars | Open source |
| Private code is harder | Under 20% resolved on private startup code, against 42–44% on the public set | About 30% of the benchmark's tasks were later found broken |
| Weak tests hide failure | 64.8% of merged agent pull requests have no changed line run by a test | Python only |
| Unprepared small repos | 3 of 20 tasks succeeded | 2024, dated |

All of this is open-source or benchmark data, read from summaries of the sources. None comes from our clients. That is why we quote only a client's own numbers (section 6).

## 3. Our answer: a factory, not a tool

We sell software delivery and maintenance as an operation. Four ideas carry it; each design is tested against nine written values [8].

**Governed lanes.** Work runs in three lanes of one system: autonomous development, autonomous maintenance, and human sessions. They share one queue, one set of skills and one set of gates [9]. People own intent, architecture and the rules for what merges. Agents own execution. Every item has an accountable human. No agent approves, merges or widens its own rights.

**Everyone builds.** Anyone in the client company can ask for a change. A level decides how far it goes alone: Ship (merges through the tiers), Build (stops at a pull request for a Ship-level person) or Propose (requests only) [10].

**Doors, not a harness.** People keep their own tools. One service offers the same actions through a CLI, MCP and chat. We configure existing agent harnesses and build none [11].

**The client owns it.** The code, the factory definition (`.factory/` in the client's git), the host, the run log, the model account and its bill sit in the client's own accounts from week one. The contract will add a perpetual licence to keep and run what the client has; counsel has yet to draft it [12]. If we left, the client keeps all of this and may run it. It loses factory updates and our upkeep until someone else operates it.

The factory is deliberately thin. We add a part only when nothing existing does the job and a client has named the need.

## 4. How it works

![Component overview](../architecture/diagrams/01-overview.png)

*Twelve components in five trust zones. The service drives every run; the proxy is the only way out of a sandbox [13].*

The factory is one headless service with one Postgres store, on a host per client in the client's own cloud account. v1 builds one adapter per seam: GitHub, the Anthropic API (OpenRouter selectable), an open-source sandbox and OpenTelemetry. Other forges and model routes are seams in the design, not v1 features.

### The life of a change

1. **Ask.** A person asks through any door. Agents and customer signals can raise items, but those never run on their own.
2. **Triage.** A skill drafts a brief and picks a route.
3. **Accept.** A member of the client's team accepts the brief. Nothing runs before this.
4. **Queue.** The item waits until the budget and the review limit (`maxOpenPRs`) have room.
5. **Run.** The service starts a sandbox and an agent harness. The agent builds and verifies.
6. **Publish.** The service, not the agent, publishes a pull request with evidence from the run.
7. **Review.** The client's CI runs. A fresh session writes a review brief. Fixed checks pick the merge tier.
8. **Merge and release.** A client code owner or the service merges, as the tier allows. The client's own CI deploys.

A run has two halves. The control half is a database row: it waits for people and CI at no cost and survives a crash. The work half is a disposable sandbox that exists only while the agent works [14].

### How agents run

The factory contains no agent. It starts a vendor's harness, pinned by version, headless, in a sandbox [15].

| Way | Who uses it | Who pays |
|---|---|---|
| **1. Factory lanes** | All client work: autonomous runs on an API key the client owns | The client, per token, under a cap |
| **2. Your own agent** | A person opens their own logged-in CLI on a work item | That person's plan; not counted or capped by us |
| **3. Personal mode** | The owner's proof of concept only | The owner's Claude Code subscription |

**The PoC, stated honestly.** The owner's proof of concept runs unattended lanes on the owner's own Claude Code subscription: one person, own machine, own repos. Our sources read this as not allowed on consumer plans and unclear elsewhere; we do not claim it is allowed, and the provider has not been asked. It breaks our own safety value: agent commands can read the stored login, and that is not contained. A dedicated VM or OS user that holds only this login bounds the loss. There is no dollar cap; plan limits, turns and time bound use, not money. The owner accepts these risks for their own account as a recorded exception. It is never offered to a client: before any client work, the route changes to a metered key [16].

## 5. Safety by structure

We assume every agent will be fooled and every runtime has an unpatched bug. So safety comes from what an agent cannot reach, never from what a prompt asks it to avoid. The test for each rule: does it still hold if the agent is fooled? [17]

These are design targets. None is tested; four rest on spikes. They limit the blast radius; they do not prevent an agent from being fooled.

| Risk | Structural answer | Status |
|---|---|---|
| **Stolen credentials** | The sandbox holds none. The proxy, outside the sandbox, holds the model key and test credentials and adds each only on its registered endpoint. The model key is long-lived, owned by the client, with a spend limit set at the provider. Test keys are long-lived too, each with an owner and a rotation date. Forge tokens last one hour and stay in the service. Runs never get production credentials [18] | *(spike)*: each harness against the proxy with no key in the sandbox |
| **Escape from the sandbox** | One microVM per run is the default, if the runtime passes its spike; it needs KVM. On a host without KVM a run fails closed, unless the client merges a reviewed Policy that allows gVisor, a weaker boundary (unverified on Docker) [14] | *(spike)* |
| **Data leaving** | All traffic goes through the run's proxy: default-deny, package registries read-only, allowed hosts only | *(spike)*: locking the sandbox to the proxy |
| **Prompt injection** | Customer input, CI output and sandbox content are data, never instructions. A run reads only the brief a member accepted [19] | Design |
| **Bad code merged** | The agent has no forge credential. The service publishes to the run's own branch only. Fixed checks decide the tier | Design |
| **Poisoned memory** | Context reaches a run only from the protected branch. Agent instructions, skills, sandbox definitions and package config never auto-merge [17] | Design |
| **Runaway spend** | A hard dollar cap per run and a monthly cap per factory, counted at the proxy. Until the proxy can read usage, it counts calls and the provider's limit is the hard stop [20] | Design; usage reading *(spike)* |
| **Our own access** | A grant in the client's cloud for one client, 30 minutes by default, issued by the cloud's own access feature. Writes need an approver: at a solo firm, the client's contact. No credential of ours acts on two clients; our updates arrive as a pinned pull request the client merges [21] | *(spike)*: the grant |

**Where data goes.** Client code and briefs go to the model provider the client chose, under commercial terms that our sources say bar training on client content. That is a contract term, not a control, and zero retention is not promised. Brief text in the run log is masked and expires after 30 days; nightly dumps can keep it 30 days longer. Traces hold no text and stay in the client's telemetry account (Langfuse, US parent) until the client deletes them. We process some personal data: staff names, emails and forge handles, and customer text in issues. We act as a processor under a standard agreement that binds us to notify within 72 hours of learning of a breach. We take no client already under GDPR until counsel has answered, and no document is used before counsel has read it [29].

## 6. Quality and proof

**Who reviews.** The client's code owners approve and merge, as the tier requires. A review slot is one factory pull request waiting on them. Our operator writes and explains `.factory/` proposals (policy, tiers, updates) and holds no merge right alone; a client code owner approves each. Our own capacity is counted as changes we review per operator per week, from the forge's review records, and we take a new client only when the last four weeks show room [21]. The designs do not yet say which client changes our operator reviews before the client does (section 10).

**QA gates.** The framework ships a method, not test tools. For each project a skill reads the codebase and drafts how to verify; a person accepts the draft. A run writes a validation contract before code and attaches evidence from executed runs (test output, screenshots, video) to the pull request [22].

**Readiness.** Each app has a level from 1 to 4, computed from fixed checks. Level 1 allows human sessions only. Level 4, which needs contract or end-to-end checks as required status checks, is the first that may be listed for auto-merge. A human merges every level change [23].

**Merge tiers.** Three tiers: auto-merge, one-click approve, full review. Fixed checks (paths, size, status checks) pick the tier. A model can push a change up to more review, never down. Anything unmatched gets full review [24].

- By default nothing merges alone. Widening is the client's own merged Policy change.
- A change whose changed lines no test runs never auto-merges, whatever its class.
- Work starts with chores, docs, style and CI. Features and fixes stay in full review until the client's own data says otherwise [7].

**Code health.** One job in the client's CI compares each change with the commit it branched from and fails if anything got worse. Old debt is paid down in small cleanup campaigns a person accepts. The limits live where no agent can merge [5].

**Heartbeat.** Each week the client sees at most eight numbers per app: released, lead time, fail rate, review wait, merge rate, model cost and review minutes per accepted change, and health-gate trips. Review wait and review minutes need three reviewers, so a solo client sees six. Speed is never shown without stability. No per-person data [25].

**Value verdicts.** Before the first lane opens, the client merges success criteria and a baseline from its own history. At weeks 12 and 24, each judged number gets one word [26]:

| Verdict | Meaning | What follows |
|---|---|---|
| **Better** | Beyond what the client's own history could show by chance; stands only from week 24 | No term is triggered |
| **No better** | The number did not move, or got worse | The last month is credited; exit is free |
| **Cannot tell** | Too little data to judge | A credit only if an agreed plain fact fails: reverts, spend against the reference, exit checks |

Week 12 can only count against us. "Cannot tell" is a valid result. For a solo founder or a team with no history it is the expected one, and we say so before the sale.

## 7. Context and learning

Context is Markdown in the client's git: `AGENTS.md` files and a `context/` folder. Agents propose changes by pull request, owners merge them, and context never auto-merges [27]. Shadowing, which turns one person's way of doing a named task into a skill, is off until the client fills in its data-handling terms; it describes work, never a worker [28].

## 8. What we sell and what it costs

Launch offers cover existing codebases. Prices are in USD and are **starting points that the pilots tune** [6].

| Offer | What it is | Unit | Starting price |
|---|---|---|---|
| **Readiness Assessment** | 1–2 weeks, fixed scope: readiness level per app, `AGENTS.md`, test and verification gaps, a recommendation | Fixed fee | $2,000, credited against month one |
| **Rescue** | The assessment for an AI-built codebase: tests on money and permission paths, a security sweep, a runbook | Fixed fee | $5,000 |
| **Evolve** | Changes to an existing codebase | Review slot: one factory pull request open for your reviewers at a time, unlimited queue behind it | From $3,500 a month; $1,500 per extra slot |
| **Operate** | Care for an app: triage, fixes, dependencies | App under care, tiered by readiness level | From $1,500 per app a month |

**The full bill.** Our fee is one of four lines:

| Line | Paid to | Amount |
|---|---|---|
| Our fee | Us | The table above |
| Model spend | The client's provider account; no markup, no line on our invoice | Under a cap the client merged. Default first-month cap: $300 (1–5 people), $1,500 (5–30), $5,000 (50–150); then 120% of the measured month. Our guesses, unmeasured [20] |
| Host | The client's cloud account | One always-on Linux host with KVM. Size and cost unmeasured *(spike)* |
| Seats and plans | The client's vendors | Forge, CI, telemetry plan, people's own tool seats. Vendor tools list at roughly $10–200 a seat a month, plus usage [30] |

Priced apart, not yet priced: cleanup campaigns, migrations, new features under Operate, the fixed operating work, legal and compliance work.

Other terms:

- **What the fee buys:** a person who writes your merge policy with you, runs and updates the factory, and answers for it. It does not replace your reviewers. We do not know yet what one slot yields per week.
- **Month to month,** with a pause when the queue is empty.
- **Pilots:** the first three clients get 25% off for 12 weeks in return for data and a reference.
- **Response:** we acknowledge a factory fault within two working days. We promise no resolution time, no 24/7 and no production on-call.

We never price on tokens, hours, headcount, pull requests or outcomes nobody can verify.

Later, not yet priced: Build (a new product), Modernize (a migration programme), Enablement (the client's team runs the factory).

## 9. Who it is for, and who it is not for

**For:**

- **Tech-native small teams** that already use AI tools daily and lack the gates. They buy method, gates and a review budget, on their own tools.
- **Non-technical founders with an AI-built app.** They buy Rescue, then Operate. They still need someone named as code owner.
- Teams that want to hold their own code, accounts and factory definition.

**Not for (today):**

- Clients already under GDPR, or any high-risk use under the EU AI Act, until counsel has answered [29].
- Teams that need 24/7 response or production on-call from us.
- Teams not on GitHub, or that need SSO or cloud model routes on day one.
- Anyone who wants no human in the loop. `.factory/` is always human-merged.
- Buyers who want a promised speed multiplier. We promise process facts and measure the rest.
- Enterprises.

## 10. Limits and open questions

- **Nothing is built.** The first step is a proof of concept on the owner's own repos.
- **No client evidence.** Every number in section 2 is public data. Our prices and thresholds are hypotheses; five (H1 to H5) are tested on set dates in the pilots [6].
- **Unproven technical points.** Each harness against the proxy with no key in the sandbox; the microVM runtime locked to the proxy; the operator grant; host size and cost [14][15][21].
- **The review split is open.** The client's code owners approve. How much our operator reviews first, and whether a flat fee pays for it, is hypothesis H3 [6].
- **The PoC's subscription route** may be refused by the provider. A "no" would end it. The stake is the owner's whole account [16].
- **Value may be unmeasurable for small clients.** "Cannot tell" will be common. Some buyers will not accept that.
- **Solo operator.** One person runs the firm: at most two pilots at once, one onboarding at a time. Factory updates stop when we stop. The client's own runs and deploys continue; a broken factory queues work and fails closed [21].
- **Legal items deferred:** the liability cap, contract terms, and whether passing model usage through counts as resale [29].
- **Vendors move fast.** v1 runs on GitHub and one model route, the same limits we list for vendors above. What differs in v1: fixed checks pick the tier, the queue is capped, and the run log sits in the client's cloud. That bet could be wrong.
- **Precedent.** Builder.ai sold AI-built software as a service, overstated its automation and entered insolvency in 2025 [31]. Buyers are right to check every claim here.
- **The name** is undecided, pending a trademark check.

## 11. References

Paths are relative to the repository root. S-IDs are entries in `research/sources/`.

1. Review bottleneck: `research/findings/F-003-three-lanes-one-factory.md` [S-079]; source record `research/sources/papers/chen-stratton-*` (56.1%, 655 firms).
2. Agents waiting on people: F-003 [S-065].
3. Throughput and instability: `research/findings/F-022-client-delivery.md` [S-431, S-432]; F-023 [S-396].
4. Felt faster, measured slower: F-022 [S-429].
5. Code health and ratchets: `docs/code-health/README.md`; `research/findings/F-023-code-health.md` [S-394, S-400].
6. Market, prices and calibration: `docs/business/README.md` (decisions 42–46, H1–H5); `research/findings/F-027-business-first-proposal.md`.
7. Small-company evidence and task-class policy: `docs/business/README.md` §1–2 [S-537, S-538, S-540, S-542, S-543].
8. Values: `docs/values/README.md`; ADR-0005.
9. Lanes: F-003; `research/SCOPE.md`.
10. Levels: `research/findings/F-005-everyone-builds.md`.
11. Doors: `docs/adr/0003-doors-not-a-harness.md`; ADR-0002.
12. Ownership: `docs/01-vision.md` §7; `docs/delivery/README.md`; licence terms in `docs/compliance/README.md` (Contracts).
13. Architecture: `docs/architecture/README.md` (diagrams 01–04).
14. Runtime and sandbox: `docs/runtime/README.md`; `research/findings/F-011-runtime.md`.
15. Execution: `docs/architecture/execution.md` (diagrams 11–13).
16. Model access and the PoC: `docs/model-access/README.md`; `docs/decisions/README.md` (decision 47, K4a) [S-478, S-479].
17. Security: `docs/security/README.md`; `research/findings/F-015-security-and-isolation.md`.
18. Identity: `docs/identity/README.md`; F-013.
19. Signals and agent requests: `docs/signals/README.md`; `docs/agent-requests/README.md`.
20. Cost: `docs/cost/README.md`; F-024.
21. Operator model: `docs/operator-model/README.md`; F-020.
22. QA gates: `research/findings/F-007-self-built-qa-gates.md`.
23. Readiness: `docs/onboarding/README.md` §4.
24. Merge tiers: `research/findings/F-006-autonomous-shipping.md`; `docs/factory-as-code/README.md`.
25. Heartbeat and handover: `docs/delivery/README.md`; F-022.
26. Value: `docs/value/README.md`; `research/findings/F-026-proving-value.md`.
27. Context: `docs/context/README.md`; F-018.
28. Shadowing: `docs/shadowing/README.md`; F-028; `docs/compliance/README.md` (the sheet).
29. Compliance and data handling: `docs/compliance/README.md`; F-021; decision log (K2, K3, K5, C6).
30. Vendors: `docs/business/README.md` §2 [S-530, S-531, S-532]; source records `research/sources/platforms/market-*.md`.
31. Service competitors and precedent: `research/sources/articles/market-vibe-code-cleanup-register-and-upwork-q3-2026.md` [S-536]; `research/sources/articles/market-builder-ai-collapse-2025.md` [S-535].
