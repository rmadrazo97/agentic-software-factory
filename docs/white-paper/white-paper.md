# The Governed Software Factory (working title)

> Status: **v2 — after round 2 (10 points of view)** · 2026-11-30 · The name is undecided; "the factory" is a placeholder.
> Design phase: nothing here is built or tested. "We" is one person at launch. We do not yet take clients under GDPR (section 8). No vendor named here has reviewed or endorsed this paper.
> Terms: a *harness* is a vendor's agent program (Claude Code, Codex). A *spike* is a short test we have not yet run; items marked *(spike)* are unproven. Numbers in square brackets point to section 10.

## 1. Abstract

AI agents made writing code cheap, but not reviewing, securing or owning it. Small companies that adopt agents ad hoc get more pull requests than they can read, changes no test runs, and uncapped model bills.

We propose a small managed service that runs coding agents under fixed rules. Agents work in sandboxes that hold no credentials. Fixed checks, not models, decide what may merge. The client's own code owners review, and the queue is capped so they can keep up. The client holds the code, the factory definition, the run log and the accounts, and can run the factory without us.

## 2. The problem

**Review.** Across 655 firms, time from pull request to merge rose 56% after agent adoption, and senior review capacity limited output growth [1]. At Anthropic, agents spend about 80% of interactive session time waiting on people [2].

**Stability.** Throughput goes up and so does instability [3]. Developers in one controlled study felt faster with AI and were measured slower [4]. The speed gain fades in about two months; warnings and complexity stay [5].

**Ownership.** Vendors ship parts, each for its own agent. Ratings are from one source record, read 2026-11-30 [28]:

| Vendor | Approval policy | Gap left |
|---|---|---|
| GitHub Copilot | Full: rulesets, required reviewers by path, merge queue | GitHub only; tiers and defaults left to the client |
| Cursor | Full: risk score, a policy file per directory (beta) | Cursor only; a model decides the approval |
| Anthropic | Partial: public beta, GitHub only | Claude only; no review-capacity limit |
| Devin | Partial: review with an auto-approver | Closed; one vendor's agent |
| Factory | Partial: review automations; no policy published | Enterprise focus; the client runs it |
| OpenAI Codex | None published; a person approves | Reporting, not gating |
| Google Antigravity | None described | Spend caps and audit only |

In the vendor documents we read, none writes the policy for the client, sizes the queue to the client's reviewers, or answers for the result. Agencies (Redwerk, Slopfix) sell cleanup of AI-built apps [29]; we did not check their terms.

Public results overstate what a small company will see on its own code [7]:

| Finding | Number | Caveat |
|---|---|---|
| Task class matters | Merged: chores 84%, docs 82%, features and fixes 66% | Repos with 100+ stars |
| Private code is harder | Under 20% resolved on private startup code; 42–44% on the public set | About 30% of the benchmark's tasks were later found broken |
| Weak tests hide failure | 64.8% of merged agent pull requests have no changed line run by a test | Python only |

All of this is open-source or benchmark data, read from summaries of the sources. None is from our clients, so we quote only a client's own numbers.

## 3. Our answer: a service, not a tool

We sell software delivery and maintenance as an operation. A vendor can ship every feature below. What we sell is the service and its operating model: a person who writes the policy with the client, keeps the factory running, and answers for it.

**One queue, one set of rules.** Autonomous development, autonomous maintenance and human sessions share one queue, one set of skills and one set of gates [8]. Every item has an accountable human. No agent approves, merges or widens its own rights.

**Everyone builds.** Anyone in the client company can ask for a change. A level decides how far it goes: Ship (merges through the tiers), Build (stops at a pull request) or Propose (requests only) [9].

**Keep your own tools.** One service offers the same actions through a CLI, MCP and chat. We configure existing harnesses and build none [10].

**The client owns it.** The code, the factory definition (`.factory/` in the client's git), the host, the run log and the model account sit in the client's own accounts from week one. The contract will add a perpetual licence to keep and run it; counsel has yet to draft that. If we left, the client keeps all of this and may run it. It loses factory updates and upkeep until someone else operates it.

**Handover is not a phase.** From month one the client's people lead changes. Four exit checks confirm it. They are a contract term; each side pays its own time [11]:

- **Client-led change:** a named owner takes one real request per app from brief to release. We only advise.
- **Teach-back:** the owner explains one agent-written change and one decision record.
- **Client primary:** client owners run the review queue for a set window that includes one policy change, one update merge and one drill.
- **Two owners:** two client people own `.factory/`, each having led a change. A solo founder names one owner and a backup.

## 4. How it works

![Component overview](../architecture/diagrams/01-overview.png)

*Twelve components in five trust zones. The service drives every run; the proxy is the only way out of a sandbox [12].*

The factory is one headless service with one Postgres store, on a host per client. v1 has one integration of each kind: GitHub, the Anthropic API (OpenRouter selectable), an open-source sandbox and OpenTelemetry. Other code hosts and model providers are planned, not in v1.

### The life of a change

1. **Ask.** A person asks through the CLI, MCP or chat. A skill drafts a brief.
2. **Accept.** A member of the client's team accepts the brief. Nothing runs before this.
3. **Queue.** The item waits until the budget and the review limit have room.
4. **Run.** The service starts a disposable sandbox and a harness, pinned by version [13][14].
5. **Publish.** The service, not the agent, publishes a pull request with evidence from the run.
6. **Review.** The client's CI runs. Fixed checks pick the merge tier.
7. **Merge.** A client code owner or the service merges, as the tier allows. The client's own CI deploys.

### Who pays for the model

All client work runs on an API key the client owns, per token, under a cap. A person's own agent runs on their own plan, under the plan's limits, outside the factory's count and cap.

**One exception.** The owner's proof of concept runs unattended on the owner's own Claude Code subscription, machine and repos. Our reading of Anthropic's published terms: a person running `claude -p` on their own repos is documented as allowed; a factory running unattended is not allowed on Pro or Max, and unclear on Team or Enterprise. We have not asked Anthropic; a no ends it, and the stake is the owner's whole account. Agent commands can read the stored login, which breaks our own safety rule, and there is no dollar cap. A dedicated VM or user account that holds only this login limits the loss. The owner accepts this for their own account. No client work runs this way [15].

## 5. Safety by structure

We assume every agent will be fooled and every runtime has an unpatched bug. So safety comes from what an agent cannot reach, never from what a prompt asks it to avoid [16].

These are design targets, none tested. They limit the damage; they do not prevent an agent from being fooled.

| Risk | Structural answer |
|---|---|
| **Stolen credentials** *(spike)* | The sandbox holds none. A proxy outside it holds the model key and test keys and adds each only for its registered address. Both are long-lived: the model key has a spend limit at the provider; each test key has an owner and a rotation date. Code-host tokens stay in the service. Runs never get production credentials [17] |
| **Escape from the sandbox** *(spike)* | One microVM per run by default, if the runtime passes its spike. Without KVM a run stops, unless the client merges a policy that allows gVisor, a weaker boundary (unverified) [13] |
| **Data leaving** *(spike)* | All traffic goes through the run's proxy: default-deny, package registries read-only, allowed hosts only |
| **Prompt injection** | Customer input and CI output are data, never instructions. A run reads only the brief a member accepted [18] |
| **Bad code merged** | The agent has no code-host credential. The service publishes to the run's own branch only. Fixed checks decide the tier |
| **Poisoned memory** | Context reaches a run only from the protected branch. Agent instructions, skills and package config never auto-merge |
| **Runaway spend** | A hard dollar cap per run and a monthly cap per factory, counted at the proxy. At 80% of the monthly cap only work a person accepted, and alerts, start. At 100% nothing starts until the client raises the cap or the month ends. The cap fixes cost; output is what varies. Until the proxy can read usage *(spike)*, it counts calls and the provider's limit is the hard stop [19] |
| **Our own access** *(spike)* | A grant in the client's cloud: one client, 30 minutes by default. Writes need an approver: at a solo firm, the client's contact. No credential of ours acts on two clients; our updates arrive as a pinned pull request the client merges [20] |

**Where data goes.** Client code and briefs go to the model provider the client chose. On the Anthropic API, the commercial terms bar training on client content while the Development Partner Program stays off. On OpenRouter, training and logging are account settings the client must set, and each upstream provider's terms apply. These are contract terms, not controls. Anthropic's standard retention is 30 days (read from a summary); we promise no zero retention. The client's provider account answers for what the agents do under the provider's usage policy; a breach can suspend the whole account [15].

Brief text in the run log is masked and expires after 30 days; nightly dumps can keep it 30 days longer. Traces hold no text and stay in the client's Langfuse account (US parent) until deleted. We process some personal data: staff names, emails and code-host handles, and customer text in issues. We act as a processor under a standard agreement that binds us to notify within 72 hours of learning of a breach [27]. Shadowing, which turns a person's way of doing a named task into a skill, stays off until the client has filled in its data-handling terms [26].

## 6. Quality and proof

**Who reviews.** The client's code owners approve and merge, as the tier requires. Our operator writes `.factory/` proposals (policy, tiers, updates) and holds no merge right alone; a client code owner approves each. Our capacity is counted as changes we review per operator per week, and we take a new client only when the last four weeks show room [20]. The designs do not yet say which client changes we review before the client does.

**QA gates.** For each project a skill reads the codebase and drafts how to verify; a person accepts the draft. A run attaches evidence from executed runs (test output, screenshots, video) to the pull request [21].

**Readiness.** Fixed checks give each app a level from 1 to 4. Level 4 is the first that may auto-merge [22].

**Merge tiers.** Auto-merge, one-click approve, full review. Fixed checks pick the tier. A model can push a change up to more review, never down. Anything unmatched gets full review [23].

- By default nothing merges alone. Widening is the client's own merged policy change.
- A change whose changed lines no test runs never auto-merges.
- Work starts with chores, docs, style and CI. Features and fixes stay in full review until the client's own data says otherwise [7].

**Code health.** A job in the client's CI fails any change that makes the code worse than the commit it branched from [5].

**Heartbeat.** Each week the client sees at most eight numbers per app, speed always beside stability. Review wait and review minutes need three reviewers, so a solo client sees six. No per-person data [24].

**Value verdicts.** The client first merges success criteria and a baseline from its own history. At weeks 12 and 24, each judged number gets one word [25]:

| Verdict | Meaning | What follows |
|---|---|---|
| **Better** | Beyond what the client's history could show by chance; stands only from week 24 | Nothing |
| **No better** | The number did not move, or got worse | The last month's fee is credited. That is the whole remedy |
| **Cannot tell** | Too little data to judge | A credit only if an agreed plain fact fails: reverts, spend against the reference, exit checks |

Week 12 can only count against us. "Cannot tell" is a valid result. For a solo founder or a team with no history it is the expected one, and we say so before the sale. The client can leave in any month, whatever the verdict. Whether the credit is a refund or a credit note is not yet set.

## 7. What we sell and what it costs

Launch offers cover existing codebases. Prices are USD **starting points that the pilots tune** [6].

| Offer | What it is | Starting price |
|---|---|---|
| **Readiness Assessment** | 1–2 weeks: readiness level per app, `AGENTS.md`, verification gaps, a recommendation | $2,000, credited against month one |
| **Rescue** | The assessment for an AI-built codebase: tests on money and permission paths, a security sweep, `AGENTS.md`, a runbook | $5,000; whether it is credited is not set |
| **Evolve** | Changes to your codebase. One slot is one factory pull request waiting on your reviewers at a time; the rest wait in the queue | From $3,500 a month; $1,500 per extra slot |
| **Operate** | Care for an app: triage, fixes, dependencies. Fixes still wait on your reviewers. Tiered by readiness level | From $1,500 per app a month |

**The full bill** has four lines:

| Line | Paid to | Fixed or variable | Amount |
|---|---|---|---|
| Our fee | Us | Fixed | As above |
| Model spend | The client's provider; never on our invoice, no markup | Variable, capped | Default first-month cap: $300 (up to 5 people), $1,500 (6–30), $5,000 (50–150). No default is set for 31–49. Then 120% of the measured month. Our guesses [19] |
| Host | The client's cloud account | Fixed, not yet priced | One always-on Linux host with KVM. Size and cost unmeasured *(spike)* |
| Seats and plans | The client's vendors | Per seat, not priced by us | Code host, CI, telemetry, tool seats. Vendor agent plans in our source record list at $8–500 a month, plus usage [28] |

**Worked example.** One Evolve slot, up to 5 people, month one, list price: $3,500 fee + at most $300 model spend = **at most $3,800**, plus host and seats, which we cannot price yet. The $2,000 assessment already paid counts toward that fee.

**Provider limit.** A new Anthropic organisation is itself capped at $500 a month or less until Anthropic grants a higher tier; the next is $1,000. Onboarding sets our cap at or below the organisation's tier and asks for an increase where a default is higher [15].

**Quoted separately, before work starts:** cleanup campaigns, the monthly upgrade pilot, migrations, new features under Operate, a guided scaffold session ($2,000, credited against month one), and per-client operating work. The designs name that last item but do not list it; a proposal must list it before a client signs. Legal and compliance work is not ours to give. The liability cap is not yet set [27].

- **What the fee buys:** a person who writes your merge policy with you, keeps the factory updated, and answers for it. It does not replace your reviewers. We do not know yet what one slot yields per week.
- **Month to month.** A price change gets one billing cycle's dated notice; none inside a pilot. The designs allow a pause when the queue is empty but do not say whether the fee stops. Exit notice is not set. The first three clients get 25% off for 12 weeks in return for data and a reference.
- **Response:** we acknowledge a factory fault within two working days, outside at most four closure weeks a year, announced 14 days ahead. Late: a 5% credit per day, capped at 25%. No resolution time, no 24/7, no production on-call.

We never price on tokens, hours, pull requests or unverifiable outcomes.

## 8. Who it is for, and who it is not for

**For,** in this order:

1. Tech-native small teams that use AI tools daily and lack the gates. They come first.
2. Non-technical founders with an AI-built app: Rescue, then Operate. One such client, as a pilot.

Demand is unproven. Firms already sell cleanup of AI-built apps [29], yet 33% of small-business owners spend nothing on AI [6].

**Not for (today):**

- Clients already under GDPR, or any high-risk use under the EU AI Act, until counsel has answered [27].
- Teams that need 24/7 response or production on-call.
- Teams not on GitHub, or that need SSO or cloud model providers on day one.
- Anyone who wants no human in the loop, or a promised speed multiplier.
- Enterprises.

## 9. Limits and open questions

- **Nothing is built;** there is no client evidence. Prices and thresholds are hypotheses, tested on set dates in the pilots [6]. Two decide the business:
  - *Buyers pay:* 3 of 10 qualified conversations buy the assessment and at least 2 continue. Checked after 10 conversations or 6 weeks.
  - *The fee covers our time:* the fee per day of our work is at or above a contractor benchmark, and reviews stay inside the agreed window. Checked at weeks 12 and 24.
- **Unproven:** each harness against the proxy with no key in the sandbox; the microVM runtime locked to the proxy; the operator grant; host size and cost.
- **Value may be unmeasurable for small clients.** Some buyers will not accept "cannot tell".
- **Solo operator.** At most two pilots at once, one onboarding at a time. Two Evolve pilots at list price less 25% bring in $5,250 a month. When to hire is undecided. Factory updates stop when we stop. The client's runs and deploys continue; a broken factory queues work and stops [20].
- **Legal items deferred:** contract terms, and counsel's view on resale. We do not resell or re-bill model access: the client contracts with and pays the provider. Counsel has yet to confirm that this is not resale [27].
- **Vendors move fast.** v1 runs on GitHub and one model provider, as limited as the vendors above. A vendor can ship fixed checks, a capped queue and a client-held run log. We bet that small companies will pay for the service around them (section 3). That bet could be wrong.
- **Precedent.** Builder.ai sold AI-built software as a service, reportedly overstated its automation, and entered insolvency in 2025 [29].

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
26. Shadowing: `docs/shadowing/README.md`; F-028; `docs/compliance/README.md` (the sheet).
27. Compliance and data handling: `docs/compliance/README.md` [S-356]; F-021; decision log (K2, K3, K4a, K5, C6).
28. Vendors: competitor table and plan prices in `research/sources/platforms/market-codex-governance-and-google-antigravity-enterprise.md` [S-532]; `docs/business/README.md` §2 [S-530, S-531].
29. Service competitors and precedent: `research/sources/articles/market-vibe-code-cleanup-register-and-upwork-q3-2026.md` [S-536]; `research/sources/articles/market-builder-ai-collapse-2025.md` [S-535].
