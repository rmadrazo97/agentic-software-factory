# The Governed Software Factory (working title)

> Status: **v0 — draft for review** · 2026-11-30 · The framework's name is undecided; "the factory" is a placeholder.
> Design phase: nothing described here is built yet. Items marked *(spike)* are unproven. Every price is a starting point.
> Numbers in square brackets point to the references in section 11.

## 1. Abstract

AI agents made writing code cheap. They did not make reviewing, securing or owning it cheap. Small companies that adopt agents ad hoc get more pull requests than they can read, changes no test runs, and model bills nobody capped.

We propose a thin, governed software factory, sold as a service. Agents work in sandboxes that hold no credentials. Fixed checks, not models, decide what may merge. The queue is sized to the client's reviewers. The client holds the code, the factory definition, the run log and every account, and can leave without us.

This paper describes the design, what we sell, what it costs, and what we do not yet know.

## 2. The problem

Agents write code fast. Three things do not keep up.

**Review.** Human review is the bottleneck. Across 655 firms, time from pull request to merge rose 56% after agent adoption, and senior review capacity limited output growth [1]. At one model vendor, agents spend about 80% of interactive session time waiting on people [2].

**Stability.** Throughput goes up and so does instability [3]. Developers in one controlled study felt faster with AI and were measured slower [4]. Warnings and complexity rise and stay, while the speed gain fades in about two months [5]. Agents told to run a check sometimes skip it or loosen the limit [5].

**Ownership.** Vendors now ship approval policies and review agents, each for its own stack. Nobody writes the policy for the client, sizes the queue to the client's reviewers, or answers for the result [6]. Non-technical founders hold AI-built apps that nobody has made safe.

Public results overstate what a small company will see on its own code:

| Finding | Number | Ref |
|---|---|---|
| Task class matters more than the agent | Merged: chores 84%, docs 82%, features and fixes 66% | [7] |
| Merge rate depends on the repo | 92% in repos with no stars, 60% at 1,000+ stars | [7] |
| Private code is harder | Under 20% resolved on private startup code, against 42–44% on the public set | [7] |
| Weak tests hide failure | 64.8% of merged Python agent pull requests have no changed line run by a test | [7] |
| Unprepared small repos | 3 of 20 tasks succeeded (2024, dated) | [7] |

All of this is open-source or benchmark data. None comes from our clients. That is why we quote only a client's own numbers (section 6).

The gap is a service gap, not a software gap.

## 3. Our answer: a factory, not a tool

We sell software delivery and maintenance as an operation. Four ideas carry it. They come from nine written values that every design is tested against [8].

**Governed lanes.** Work runs in three lanes of one system: autonomous development, autonomous maintenance, and human sessions. They share one queue, one set of skills and one set of gates [9]. People own intent, architecture and the rules for what merges. Agents own execution. Every item has an accountable human. No agent approves, merges or widens its own rights.

**Everyone builds.** Anyone in the client company can ask for a change. Their level decides how far it goes alone [10]:

| Level | What it means | Typical people |
|---|---|---|
| Ship | Changes merge through the risk tiers | Engineers, trusted builders |
| Build | Changes stop at a pull request for a Ship-level person | Designers, PMs, juniors |
| Propose | Request a change; the factory builds it for review | Support, sales, finance |

**Doors, not a harness.** People keep their own tools. One service offers the same actions through three doors: a CLI, MCP and chat. We build no model, no agent and no editor. We configure existing agent harnesses [11].

**The client owns it.** The code, the factory definition (`.factory/` in the client's git), the host, the run log, the model account and its bill all sit in the client's own accounts from week one. The contract adds a perpetual licence to keep and run what the client has [12]. If we left tomorrow, the client would lose nothing.

The price of these choices: the factory is deliberately thin. We add a part only when nothing existing does the job and a client has named the need.

## 4. How it works

### The architecture in one figure

![Component overview](../architecture/diagrams/01-overview.png)

*Twelve components in five trust zones. The service drives every run; the proxy is the only way out of a sandbox [13].*

The factory is one headless service with one Postgres store. Each client gets its own host, in its own cloud account. v1 builds one adapter per seam: GitHub, the Anthropic API (OpenRouter selectable), an open-source sandbox and OpenTelemetry.

### The life of a change

1. **Ask.** A person asks through any door. Agents and customer signals can also raise items, but those never run on their own.
2. **Triage.** A skill drafts a brief and picks a route.
3. **Accept.** A member of the client's team accepts the brief. Nothing runs before this.
4. **Queue.** The item waits until the budget and the review limit (`maxOpenPRs`) have room.
5. **Run.** The service starts a sandbox and an agent harness. The agent builds and verifies.
6. **Publish.** The service, not the agent, publishes a pull request with evidence from the run.
7. **Review.** The client's CI runs. A fresh session writes a review brief. Fixed checks pick the merge tier.
8. **Merge and release.** A human or the service merges, as the tier allows. The client's own CI deploys.

A run has two halves. The control half is a database row: it waits for people and CI at no cost and survives a crash. The work half is a disposable sandbox that exists only while the agent works [14].

### How agents run: three ways

The factory contains no agent. It starts a vendor's harness, pinned by version, headless, in a sandbox [15].

| Way | Who uses it | Who pays | Status |
|---|---|---|---|
| **1. Factory lanes** | Autonomous runs, sandboxed, on a per-token API key the client owns | The client, per token, under a cap the proxy enforces | The route for all client work |
| **2. Your own agent** | A person opens their own logged-in CLI on a work item (`factory start`) | The person's own plan | Ordinary use of one's own tool |
| **3. Personal mode** | The owner's proof of concept only | The owner's Claude Code subscription | A recorded exception; see below |

**The PoC, stated honestly.** The owner's first proof of concept runs unattended lanes on the owner's own Claude Code subscription: one person, own machine, own repos. Our sources read this as not allowed on Pro/Max plans and unclear at best on Team or Enterprise. It also breaks our own safety value, because a login sits beside agent commands. The owner accepts both risks for their own account, records them as an exception, and bounds the loss with a dedicated machine user that holds nothing else. It is never offered to a client. Before any client work, the route changes to a metered key [16].

## 5. Safety by structure

We assume every agent will be fooled and every runtime has an unpatched bug. So safety comes from what an agent cannot reach, never from what a prompt asks it to avoid. The test for each rule: does it still hold if the agent is fooled? [17]

| Risk | Structural answer |
|---|---|
| **Stolen credentials** | The sandbox holds none. The proxy adds short-lived keys per endpoint. Runs get test credentials only, never production [18] |
| **Escape from the sandbox** | One microVM per run by default. Plain containers are not treated as a boundary. Without the needed isolation, a run fails closed [14] |
| **Data leaving** | All traffic goes through the run's proxy: default-deny, package registries read-only, allowed hosts only |
| **Prompt injection** | Customer input, CI output and sandbox content are data, never instructions. A run reads only the brief a member approved. An item no member created waits for a person [19] |
| **Bad code merged** | The agent has no forge credential. The service publishes to the run's own branch only. Fixed checks decide the tier |
| **Poisoned memory** | Context reaches a run only from the protected branch. Agent instructions, skills, sandbox definitions and package config never auto-merge [17] |
| **Runaway spend** | A hard dollar cap per run and a monthly cap per factory, counted outside the sandbox [20] |
| **Our own access** | We work in the client's cloud with a grant that covers one client and expires in 30 minutes. Nothing of ours reaches two clients [21] |

Two honest notes. First, this limits the blast radius; it does not prevent an agent from being fooled. Second, pointing each harness at the proxy with no real key in the sandbox is still a *(spike)*.

## 6. Quality and proof

**QA gates.** The framework ships no test tools, only a method. For each project the factory learns how to verify from the codebase, writes a validation contract before code, and attaches evidence from executed runs (test output, screenshots, video) to the pull request [22]. A person gets a brief with evidence, not a raw diff.

**Readiness.** Each app has a level from 1 to 4, computed from fixed checks. Level 1 allows human sessions only. Level 4, which needs contract or end-to-end checks as required status checks, is the first that may be listed for auto-merge. A human merges every level change [23].

**Merge tiers.** Three tiers: auto-merge, one-click approve, full review. Fixed checks (paths, size, status checks) pick the tier. A model can push a change up to more review, never down. Anything unmatched gets full review [24]. Two rules stand out:

- By default nothing merges alone. Widening is the client's own merged Policy change.
- A change whose changed lines no test runs never auto-merges, whatever its class.

Work starts with low-risk classes: chores, docs, style and CI. Features and fixes stay in full review until the client's own data says otherwise [7].

**Code health.** One job in the client's CI compares each change with the commit it branched from and fails if anything got worse. Old debt is not held against new changes; it is paid down in small cleanup campaigns a person accepts once. The limits live where no agent can merge [5].

**Heartbeat.** Each week the client sees at most eight numbers per app: released, lead time, fail rate, review wait, merge rate, model cost and review minutes per accepted change, and health-gate trips. Speed is never shown without stability. No per-person data [25].

**Value verdicts.** Before the first lane opens, the client merges success criteria and a baseline from its own history. At weeks 12 and 24, each judged number gets one word [26]:

| Verdict | Meaning | What follows |
|---|---|---|
| **Better** | Beyond what the client's own history could show by chance; stands only from week 24 | No term is triggered |
| **No better** | The number did not move, or got worse | The last month is credited; exit is free |
| **Cannot tell** | Too little data to judge | Terms rest on plain process facts |

"Cannot tell" is a valid result. For a solo founder or a team with no history it is the expected one, and we say so before the sale.

## 7. Context and learning

**Knowledge.** Context is Markdown in the client's git and nothing else: `AGENTS.md` files and a `context/` folder. Agents draft it by pull request; owners certify it by merging. Anyone with a level can ask it a question through any door and gets checked quotes, not a guess [27].

**Learning.** Context changes only through reviewed changes. When a reviewer corrects a run, the run adds a one-line lesson to its own pull request. A scheduled skill, the curator, proposes small edits (at most 20 lines, one open pull request per repo) from counts the service computes. Context never auto-merges [27].

**Shadowing.** A person can turn their real way of doing one named task into a skill plus an outcome check. They do the task and say why, with a session, documents, screenshots or video. Media is prepared and redacted on the person's own machine before any model sees it. The person shadowed reads the draft first; a second owner merges it. The new skill proves itself on live work under full review before any autonomy. Shadowing describes work, never a worker [28].

## 8. What we sell and what it costs

Launch offers cover existing codebases. All prices are in USD and are **starting points that the pilots tune** [6].

| Offer | What it is | Unit | Starting price |
|---|---|---|---|
| **Readiness Assessment** | 1–2 weeks, fixed scope: readiness level per app, `AGENTS.md`, test and verification gaps, a recommendation | Fixed fee | $2,000, credited against month one |
| **Rescue** | The assessment for an AI-built codebase: tests on money and permission paths, a security sweep, a runbook | Fixed fee | $5,000 |
| **Evolve** | Changes to an existing codebase | Review slot: one factory pull request open for review at a time, unlimited queue behind it | From $3,500 a month; $1,500 per extra slot |
| **Operate** | Care for an app: triage, fixes, dependencies | App under care | From $1,500 per app a month |

Terms for every offer:

- **Model spend** sits on the client's own account, under a cap the client merged. No markup, no line on our invoice.
- **Month to month,** with a pause when the queue is empty.
- **Pilots:** the first three clients get 25% off for 12 weeks in return for data and a reference.
- **Response:** we acknowledge within two working days. No 24/7 and no production on-call.
- **Not in the flat fee:** cleanup campaigns, migrations, new features under Operate, the client's hosting and seats, legal and compliance work.

We never price on tokens, hours, headcount, pull requests or outcomes nobody can verify. The fair comparison is a contractor or a hire, not AI tool spend.

Later, not yet priced: Build (a new product), Modernize (a migration programme), and Enablement (we install the factory and the client's team runs it).

## 9. Who it is for, and who it is not for

**For:**

- **Tech-native small teams** that already use AI tools daily and lack the gates. They buy method, gates and a review budget, on their own tools.
- **Non-technical founders with an AI-built app.** They buy an outcome: an app that is safe and looked after, through Rescue and then Operate.
- Teams that want to hold their own code, accounts and factory definition, and to be able to leave.

**Not for (today):**

- Teams that need 24/7 response or production on-call from us.
- Anyone who wants a "dark factory" with no human in the loop. `.factory/` is always human-merged.
- Buyers who want a promised speed multiplier. We promise process facts and measure the rest.
- Teams not on GitHub, or that need SSO or cloud model routes on day one. These wait for a named client need.
- Clients already under GDPR, or any high-risk use under the EU AI Act, until counsel has answered [29].
- Enterprises. They come later, through Modernize and Enablement.

## 10. Limits and open questions

- **Nothing is built.** This is a design. The first step is a proof of concept on the owner's own repos.
- **No client evidence yet.** Every number in section 2 is public data. Our prices and thresholds are hypotheses; five of them (H1 to H5) are tested on set dates in the pilots [6].
- **Unproven technical points.** Running each harness against the proxy with no key in the sandbox; the microVM runtime on a laptop or a Mac (it needs Linux with KVM); host sizing [14][15].
- **The PoC's subscription route** may be refused by the provider. A written "no" ends that route. The stake is the owner's account [16].
- **Value may be unmeasurable for small clients.** "Cannot tell" will be common. We think that is honest; some buyers will not accept it.
- **Solo operator.** One person runs the firm at launch: at most two pilots at once, one onboarding at a time. Releases stop when we stop; a broken factory queues work and fails closed [21].
- **Legal items deferred:** the liability cap, contract terms, and whether passing model usage through counts as resale. Compliance documents need counsel's review before first use [29].
- **Vendors move fast.** They ship approval policies for their own stacks. We bet the cross-vendor, client-owned operation stays a gap. That bet could be wrong.
- **The name** is undecided, pending a trademark check.

## 11. References

Paths are relative to the repository root. S-IDs are entries in `research/sources/`.

1. Review bottleneck: `research/findings/F-003-three-lanes-one-factory.md` [S-079].
2. Agents waiting on people: F-003 [S-065].
3. Throughput and instability: `research/findings/F-022-client-delivery.md` [S-431, S-432]; F-023 [S-396].
4. Felt faster, measured slower: F-022 [S-429].
5. Code health and ratchets: `docs/code-health/README.md`; `research/findings/F-023-code-health.md` [S-394, S-400].
6. Market, evidence, prices and calibration: `docs/business/README.md` (decisions 42–46, H1–H5); `research/findings/F-027-business-first-proposal.md` [S-530 to S-532].
7. Small-company evidence and task-class policy: `docs/business/README.md` §1–2 [S-537, S-538, S-540, S-542, S-543].
8. Values: `docs/values/README.md`; ADR-0005.
9. Lanes: F-003; `research/SCOPE.md`.
10. Levels: `research/findings/F-005-everyone-builds.md`.
11. Doors: `docs/adr/0003-doors-not-a-harness.md`; ADR-0002.
12. Ownership: `docs/01-vision.md` §7; `docs/delivery/README.md`.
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
28. Shadowing: `docs/shadowing/README.md`; F-028.
29. Compliance: `docs/compliance/README.md`; F-021; decision log (K2, K3, K5, C6).
