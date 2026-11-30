# The Governed Software Factory (working title)

> Status: **v1 — after round 1 (5 points of view)** · 2026-11-30 · The name is undecided; "the factory" is a placeholder.
> Design phase: nothing here is built or tested. Items marked *(spike)* are unproven.
> "We" is one person at launch. We do not yet take clients under GDPR (section 5).
> Numbers in square brackets point to section 11.

## 1. Abstract

AI agents made writing code cheap, but not reviewing, securing or owning it. Small companies that adopt agents ad hoc get more pull requests than they can read, changes no test runs, and uncapped model bills.

We propose a thin, governed software factory, sold as a service. Agents work in sandboxes that hold no credentials. Fixed checks, not models, decide what may merge. The client's own code owners review, and the queue is capped so they can keep up. The client holds the code, the factory definition, the run log and the accounts, and can run the factory without us.

## 2. The problem

**Review.** Across 655 firms, time from pull request to merge rose 56% after agent adoption, and senior review capacity limited output growth [1]. At one model vendor, agents spend about 80% of interactive session time waiting on people [2].

**Stability.** Throughput goes up and so does instability [3]. Developers in one controlled study felt faster with AI and were measured slower [4]. The speed gain fades in about two months; warnings and complexity stay [5].

**Ownership.** Vendors ship parts, each for its own agent [30]:

| Vendor | Ships | Gap left |
|---|---|---|
| Anthropic | Approval policy (public beta), code review | Claude and GitHub only; no review-capacity limit |
| Cursor | Approval policy (early beta), review bot | Cursor only; a model decides the approval |
| GitHub Copilot | Rulesets, merge queue, code review | GitHub only; tiers left to the client |
| OpenAI Codex | Code review | No approval policy published |
| Google Antigravity | Spend caps, audit | No approval policy described |
| Devin | Review with an auto-approver | Closed; one vendor's agent |
| Factory | Review automations, "Agent Readiness" | Enterprise focus; the client runs it |

Only Anthropic and Cursor ship approval policies. In the vendor documents we read, none writes the policy for the client, caps the queue to the client's review capacity, or answers for the result. Agencies (Redwerk, Slopfix) sell one-off cleanup of AI-built apps [31]; we did not check their terms. Our design leaves a running, client-owned factory.

Public results overstate what a small company will see on its own code [7]:

| Finding | Number | Caveat |
|---|---|---|
| Task class matters | Merged: chores 84%, docs 82%, features and fixes 66% | Repos with 100+ stars |
| Private code is harder | Under 20% resolved on private startup code; 42–44% on the public set | About 30% of the benchmark's tasks were later found broken |
| Weak tests hide failure | 64.8% of merged agent pull requests have no changed line run by a test | Python only |

All of this is open-source or benchmark data, read from summaries of the sources. None is from our clients, so we quote only a client's own numbers.

## 3. Our answer: a factory, not a tool

We sell software delivery and maintenance as an operation, designed against nine written values [8].

**Governed lanes.** Autonomous development, autonomous maintenance and human sessions share one queue, one set of skills and one set of gates [9]. Every item has an accountable human. No agent approves, merges or widens its own rights.

**Everyone builds.** Anyone in the client company can ask for a change. A level decides how far it goes: Ship (merges through the tiers), Build (stops at a pull request) or Propose (requests only) [10].

**Doors, not a harness.** People keep their own tools. One service offers the same actions through a CLI, MCP and chat. We configure existing agent harnesses and build none [11].

**The client owns it.** The code, the factory definition (`.factory/` in the client's git), the host, the run log and the model account sit in the client's own accounts from week one. The contract will add a perpetual licence to keep and run it; counsel has yet to draft that [12]. If we left, the client keeps all of this and may run it. It loses factory updates and upkeep until someone else operates it.

## 4. How it works

![Component overview](../architecture/diagrams/01-overview.png)

*Twelve components in five trust zones. The service drives every run; the proxy is the only way out of a sandbox [13].*

The factory is one headless service with one Postgres store, on a host per client. v1 builds one adapter per seam: GitHub, the Anthropic API (OpenRouter selectable), an open-source sandbox and OpenTelemetry. Other forges and model routes are seams in the design, not v1 features.

### The life of a change

1. **Ask.** A person asks through any door. A skill drafts a brief.
2. **Accept.** A member of the client's team accepts the brief. Nothing runs before this.
3. **Queue.** The item waits until the budget and the review limit (`maxOpenPRs`) have room.
4. **Run.** The service starts a disposable sandbox and a vendor's agent harness, pinned by version [14][15].
5. **Publish.** The service, not the agent, publishes a pull request with evidence from the run.
6. **Review.** The client's CI runs. Fixed checks pick the merge tier.
7. **Merge.** A client code owner or the service merges, as the tier allows. The client's own CI deploys.

### Who pays for the model

All client work runs on an API key the client owns, per token, under a cap. A person's own agent runs on their own plan, uncounted and uncapped.

**The PoC, stated honestly.** The owner's proof of concept is the one exception: unattended lanes on the owner's own Claude Code subscription, machine and repos. Our sources read this as not allowed on consumer plans and unclear elsewhere; the provider has not been asked. It breaks our own safety value: agent commands can read the stored login, and that is not contained. A dedicated VM or OS user that holds only this login bounds the loss. There is no dollar cap; plan limits, turns and time bound use, not money. The owner accepts these risks for their own account, as a recorded exception. It is never offered to a client; client work runs on a metered key [16].

## 5. Safety by structure

We assume every agent will be fooled and every runtime has an unpatched bug. So safety comes from what an agent cannot reach, never from what a prompt asks it to avoid [17].

These are design targets, none tested; the marked ones rest on spikes. They limit the blast radius; they do not prevent an agent from being fooled.

| Risk | Structural answer |
|---|---|
| **Stolen credentials** *(spike)* | The sandbox holds none. The proxy, outside the sandbox, holds the model key and test credentials and adds each only on its registered endpoint. Both are long-lived: the model key is the client's, with a spend limit at the provider; each test key has an owner and a rotation date. Forge tokens stay in the service. Runs never get production credentials [18] |
| **Escape from the sandbox** *(spike)* | One microVM per run by default, if the runtime passes its spike. Without KVM a run fails closed, unless the client merges a Policy that allows gVisor, a weaker boundary (unverified) [14] |
| **Data leaving** *(spike)* | All traffic goes through the run's proxy: default-deny, package registries read-only, allowed hosts only |
| **Prompt injection** | Customer input and CI output are data, never instructions. A run reads only the brief a member accepted [19] |
| **Bad code merged** | The agent has no forge credential. The service publishes to the run's own branch only. Fixed checks decide the tier |
| **Poisoned memory** | Context reaches a run only from the protected branch. Agent instructions, skills and package config never auto-merge |
| **Runaway spend** | A hard dollar cap per run and a monthly cap per factory, counted at the proxy. Until the proxy can read usage *(spike)*, it counts calls and the provider's limit is the hard stop [20] |
| **Our own access** *(spike)* | A grant in the client's cloud: one client, 30 minutes by default. Writes need an approver: at a solo firm, the client's contact. No credential of ours acts on two clients; our updates arrive as a pinned pull request the client merges [21] |

**Where data goes.** Client code and briefs go to the model provider the client chose, under commercial terms that our sources say bar training on client content. That is a contract term, not a control. Zero retention is not promised. Brief text in the run log is masked and expires after 30 days; nightly dumps can keep it 30 days longer. Traces hold no text and stay in the client's Langfuse account (US parent) until deleted. We process some personal data: staff names, emails and forge handles, and customer text in issues. We act as a processor under a standard agreement that binds us to notify within 72 hours of learning of a breach. We take no client already under GDPR until counsel has answered [29].

## 6. Quality and proof

**Who reviews.** The client's code owners approve and merge, as the tier requires. A review slot is one factory pull request waiting on them. Our operator writes `.factory/` proposals (policy, tiers, updates) and holds no merge right alone; a client code owner approves each. Our capacity is counted as changes we review per operator per week, from the forge's review records, and we take a new client only when the last four weeks show room [21]. The designs do not yet say which client changes we review before the client does.

**QA gates.** For each project a skill reads the codebase and drafts how to verify; a person accepts the draft. A run attaches evidence from executed runs (test output, screenshots, video) to the pull request [22].

**Readiness.** Fixed checks give each app a level from 1 to 4. Level 4 is the first that may auto-merge [23].

**Merge tiers.** Auto-merge, one-click approve, full review. Fixed checks pick the tier. A model can push a change up to more review, never down. Anything unmatched gets full review [24].

- By default nothing merges alone. Widening is the client's own merged Policy change.
- A change whose changed lines no test runs never auto-merges.
- Work starts with chores, docs, style and CI. Features and fixes stay in full review until the client's own data says otherwise [7].

**Code health.** A job in the client's CI fails any change that makes the code worse than the commit it branched from [5].

**Heartbeat.** Each week the client sees at most eight numbers per app, speed always beside stability. Review wait and review minutes need three reviewers, so a solo client sees six. No per-person data [25].

**Value verdicts.** The client first merges success criteria and a baseline from its own history. At weeks 12 and 24, each judged number gets one word [26]:

| Verdict | Meaning | What follows |
|---|---|---|
| **Better** | Beyond what the client's history could show by chance; stands only from week 24 | Nothing |
| **No better** | The number did not move, or got worse | The last month is credited; exit is free |
| **Cannot tell** | Too little data to judge | A credit only if an agreed plain fact fails: reverts, spend against the reference, exit checks |

Week 12 can only count against us. "Cannot tell" is a valid result. For a solo founder or a team with no history it is the expected one, and we say so before the sale.

## 7. Context and learning

Context is Markdown in the client's git: `AGENTS.md` files and a `context/` folder. Agents propose changes by pull request, owners merge them, and context never auto-merges [27]. Shadowing, which turns a person's way of doing a named task into a skill, stays off until the client has filled in its data-handling terms [28].

## 8. What we sell and what it costs

Launch offers cover existing codebases. Prices are USD **starting points that the pilots tune** [6].

| Offer | What it is | Starting price |
|---|---|---|
| **Readiness Assessment** | 1–2 weeks: readiness level per app, `AGENTS.md`, verification gaps, a recommendation | $2,000, credited against month one |
| **Rescue** | The assessment for an AI-built codebase: tests on money and permission paths, a security sweep, a runbook | $5,000 |
| **Evolve** | Changes to a codebase, per review slot: one factory pull request open for your reviewers at a time, unlimited queue behind | From $3,500 a month; $1,500 per extra slot |
| **Operate** | Care for an app: triage, fixes, dependencies. Tiered by readiness level | From $1,500 per app a month |

**The full bill** has four lines:

| Line | Paid to | Amount |
|---|---|---|
| Our fee | Us | As above |
| Model spend | The client's provider account; no markup | Under a cap the client merged. Default first month: $300 (1–5 people), $1,500 (5–30), $5,000 (50–150); then 120% of the measured month. Our guesses [20] |
| Host | The client's cloud account | One always-on Linux host with KVM. Size and cost unmeasured *(spike)* |
| Seats and plans | The client's vendors | Forge, CI, telemetry, tool seats. Vendor tools list at roughly $10–200 a seat a month, plus usage [30] |

Outside the fee, not yet priced: cleanup campaigns, migrations, new features under Operate, fixed operating work, legal work.

- **What the fee buys:** a person who writes your merge policy with you, runs and updates the factory, and answers for it. It does not replace your reviewers. We do not know yet what one slot yields per week.
- **Month to month,** pausable when the queue is empty. The first three clients get 25% off for 12 weeks in return for data and a reference.
- **Response:** we acknowledge a factory fault within two working days. We promise no resolution time, no 24/7 and no production on-call.

We never price on tokens, hours, pull requests or unverifiable outcomes.

## 9. Who it is for, and who it is not for

**For:**

- Tech-native small teams that use AI tools daily and lack the gates.
- Non-technical founders with an AI-built app: Rescue, then Operate.

**Not for (today):**

- Clients already under GDPR, or any high-risk use under the EU AI Act, until counsel has answered [29].
- Teams that need 24/7 response or production on-call.
- Teams not on GitHub, or that need SSO or cloud model routes on day one.
- Anyone who wants no human in the loop, or a promised speed multiplier.
- Enterprises.

## 10. Limits and open questions

- **Nothing is built;** there is no client evidence. Prices and thresholds are hypotheses; five (H1 to H5) are tested on set dates in the pilots [6].
- **Unproven:** each harness against the proxy with no key in the sandbox; the microVM runtime locked to the proxy; the operator grant; host size and cost.
- **The review split is open.** The client's code owners approve. How much we review first is undecided; whether a flat fee pays for it is hypothesis H3 [6].
- **The PoC's subscription route** may be refused by the provider; that would end it. The stake is the owner's whole account [16].
- **Value may be unmeasurable for small clients.** Some buyers will not accept "cannot tell".
- **Solo operator.** At most two pilots at once, one onboarding at a time. Factory updates stop when we stop. The client's runs and deploys continue; a broken factory queues work and fails closed [21].
- **Legal items deferred:** liability cap, contract terms, and whether passing model usage through counts as resale [29].
- **Vendors move fast.** v1 runs on GitHub and one model route, as limited as the vendors above. What differs: fixed checks pick the tier, the queue is capped, and the run log sits in the client's cloud. That bet could be wrong.
- **Precedent.** Builder.ai sold AI-built software as a service, reportedly overstated its automation, and entered insolvency in 2025 [31].

## 11. References

Paths are relative to the repository root. S-IDs are entries in `research/sources/`.

1. Review bottleneck: `research/findings/F-003-three-lanes-one-factory.md` [S-079]; source record `research/sources/papers/chen-stratton-*` (56.1%, 655 firms).
2. Agents waiting on people: F-003 [S-065].
3. Throughput and instability: `research/findings/F-022-client-delivery.md` [S-431, S-432]; F-023 [S-396].
4. Felt faster, measured slower: F-022 [S-429].
5. Code health and ratchets: `docs/code-health/README.md`; `research/findings/F-023-code-health.md` [S-394, S-400].
6. Market, prices and calibration: `docs/business/README.md` (decisions 42–46, H1–H5); `research/findings/F-027-business-first-proposal.md`.
7. Small-company evidence and task-class policy: `docs/business/README.md` §1–2 [S-538, S-540, S-542].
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
