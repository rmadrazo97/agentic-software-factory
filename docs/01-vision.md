# Phase 1 — Vision & Positioning

> Status: **v1.1 — 2026-12-01** (§12 Agentic defence added, decision 74) · Section numbers are kept from the draft, because other designs cite them (§5, §8, §9, §11) · Decisions: [ADR-0001](adr/0001-two-delivery-models.md) to [ADR-0005](adr/0005-framework-values.md), the [values](values/README.md) and the [decision log](decisions/README.md) (decisions 1–47 and 74, Round 7 owner answers) · Evidence: [F-001](../research/findings/F-001-factory-synthesis.md), [F-027](../research/findings/F-027-business-first-proposal.md) · Every price is a starting point that the pilots tune ([business](business/README.md) §4)

## Summary
We sell software delivery and maintenance as an operation: governed, run for the client, across tools, sized to the client's reviewers. Agents do the work inside fixed bounds. Every change arrives with evidence from an executed run, and nothing merges alone unless the client has merged a Policy that says so. The client holds the code, the factory definition, the run log and every account, and can stop, keep or move its factory without us. We start with a proof of concept on the owner's own repos, then launch on existing codebases: a paid assessment, then Evolve and Operate at fixed monthly fees. We lead with tech-native small teams. Attackers now use AI to exploit flaws faster, so from the first version the factory also watches for flaws and patches them at agent speed, while people decide what merges (§12).

## 1. Framing (decided)

| Question | Answer |
|---|---|
| Buyers | Tech-native small teams first. Non-technical founders through "rescue, then operate". Enterprises later, through Modernize and Line B |
| Work types | Existing codebases and maintenance first; new products and migrations later (§8) |
| Delivery model | Two lines ([ADR-0001](adr/0001-two-delivery-models.md)): we run the factory for the client (Line A), or we install it at the client (Line B). Line A launches first |
| Tooling | Vendor-neutral by seams ([ADR-0002](adr/0002-vendor-neutral-by-design.md)). v1 designs every seam and builds one adapter for each |
| Team | Solo at launch |

## 2. The problem and who it is for

AI tools made writing code cheap. They did not make shipping and owning software cheap.

- Teams that adopt agents ad hoc get more pull requests than their reviewers can read, changes no test runs, and bills nobody capped.
- Vendors now ship approval policies and review agents, each for its own stack. Nobody writes the policy for the client, sizes the queue to the client's reviewers, or answers for the result. The gap is a service gap, not a software gap.
- Non-technical founders hold apps built with AI that nobody has made safe or maintains.

**Buyers, in order** (owner, P10):

| Order | Buyer | What they buy | Entry |
|---|---|---|---|
| 1 | Tech-native small teams. They already use AI tools daily and lack the gates | Method, gates and a review budget, on their own tools | Readiness Assessment |
| 2 | Non-technical founders with an AI-built app. One such client is a pilot | An outcome: an app that is safe and looked after | Rescue, then Operate |

We segment by AI maturity, not by headcount. We are compared with a contractor or a hire, never with AI tool spend.

## 3. Vision

> **A thin, governed software factory that turns a client's intent into verified, understood, maintainable software, on the client's own tools and accounts.**

- **Governed.** People own intent, architecture and the rules for what merges. Agents own execution.
- **Checkable.** Every claim is one the buyer can verify: evidence on each change, `.factory/` in the client's git, the run log in the client's cloud account.
- **Owned by the client.** See §7.
- **Defended at agent speed.** The factory aims to find and patch flaws at the speed attackers now exploit them, inside the same tiers (§12).

**The values in one line:** a thin, safe factory that anyone in the company can use with their own tools, and that the client can keep or leave ([nine values](values/README.md), ADR-0005).

## 4. How it works

The factory is one headless service with one Postgres store. People reach it from their own tools through three doors (CLI, MCP, chat) that offer the same actions. Its definition lives in `.factory/` in the client's git: agents, skills, policies and pinned packs. For each accepted item the service starts a vendor's agent harness, headless, in a disposable sandbox that holds no credentials. A proxy is the only way out: it adds the client's model key, counts spend and stops at the client's cap. The service publishes a pull request with evidence from the run; the client's CI checks it; fixed checks, not models, decide the merge tier. Deploys stay in the client's CI. Each client has its own host, in its own cloud account. v1 builds one adapter per seam: GitHub, the Anthropic API (OpenRouter selectable), an open-source sandbox and OpenTelemetry. See the [architecture](architecture/README.md) and [how runs execute](architecture/execution.md).

## 5. What we sell

**Launch offers** (USD; owner, P11). We publish the fixed prices and "from" prices for the monthly offers (P13).

| Offer | Shape | Unit | Starting price |
|---|---|---|---|
| **Readiness Assessment** | Fixed scope, 1–2 weeks: readiness level per app, `AGENTS.md`, test and verification gaps, a recommended offer | Fixed fee | $2,000, credited against month one |
| **Rescue** | A fixed-scope variant of the assessment for AI-built codebases: tests on money and permission paths, a security sweep, `AGENTS.md`, a runbook. Then Operate | Fixed fee | $5,000 |
| **A2 Evolve** | Changes to an existing codebase, month to month | Review slot: one factory pull request open for review at a time, with an unlimited queue behind it | From $3,500 a month; $1,500 per extra slot |
| **A4 Operate** | Care for an app: triage, fixes, dependencies | App under care, tiered by readiness level | From $1,500 per app a month |

**Terms for every launch offer**
- **Model spend** sits on the client's own account, under a cap the client merged. No markup, no line on our invoice.
- **Month to month,** with a pause when the queue is empty. A price change gets one cycle's dated notice.
- **Pilot terms** (P12): list price; the first three clients get 25% off for 12 weeks in return for data and a reference.
- **Work starts with low-risk classes:** chores, docs, style and CI. Features and fixes stay in full review until the client's own data says otherwise. Widening is the client's merged Policy change.
- **Response:** we acknowledge within 2 working days. No 24/7 ([operator model](operator-model/README.md)).
- **Direct sales only.** Slots are sold only while our own review capacity and the client's reviewers have room.

**Priced apart, never inside the flat fee** (P2 and the exclusion list in [business](business/README.md) §3)

| Item | Note |
|---|---|
| Cleanup campaigns, the monthly upgrade pilot, fixed operating work | Each quoted on its own |
| New features under Operate; migrations | Evolve, or a later offer |
| Guided scaffold session, for a founder with no engineer | $2,000, credited against the first month |
| The client's hosting, seats, telemetry plan and model spend | The client's own accounts |
| Legal and compliance work | Not ours to give |

**Later offers, not yet priced** (§8)

| Offer | Shape |
|---|---|
| **A1 Build** | A new product, at fixed time and variable scope (P5) |
| **A3 Modernize** | A migration programme, fixed scope |
| **Line B Enablement** | Install the factory in the client's cloud, calibrate it with the client's team, then care for it by subscription |

## 6. Positioning

**Against vendors we say: "governed and run for you, across tools, sized to your reviewers."** Three things carry it: one source of truth that survives a change of agent or forge; policy, run log and accounts in the client's hands; a queue limit, one "Needs you" queue and an accountable person.

| Alternative | What it leaves open | Our answer |
|---|---|---|
| Vendor agents and approval products (Anthropic, Cursor, Copilot, Codex) | Parts for one vendor's stack; the client writes the policy and absorbs the review load | The operation, across vendors. A vendor's approval may add a required check; it never lowers a tier |
| In-house developers with AI tools | No gates, no cap, no limit on open pull requests | Fixed checks, a client-merged cap, a queue sized to review capacity |
| Contractor or dev shop | Billed by the hour; knowledge leaves with the people | A flat fee per slot or app; handover starts in month one |
| "Dark factory" and unverifiable AI claims | Buyers are suspicious after Builder.ai | Process facts the buyer can check; only the client's own numbers |

"Governed pipeline" alone is retired. "Factory economics" stays a target until measured.

## 7. What the client always owns

| The client holds | Where |
|---|---|
| The code, `AGENTS.md` and context | Its own repos |
| The factory definition: policies, agents, skills, its pack mirror | `.factory/` in its own git |
| The host, the run log, the database dump and a self-hostable image | Its own cloud account, from week one |
| The model account, keys, cap and bill; its GitHub and telemetry accounts | Its own contracts |
| A perpetual licence to keep and run the Core and packs it has (L1) | The contract |

Handover is not a phase. Client people lead changes from month one, and four exit checks, a contract term, confirm it ([delivery](delivery/README.md)). An abrupt exit loses nothing.

## 8. Launch sequence

The owner accepted the order of steps 2 to 5 on 2026-11-30 (P1). Decision 47 puts the proof of concept first.

| Step | Launch | Why here |
|---|---|---|
| 1 | **Proof of concept** on the owner's own machine and repos | It tests the factory before any client depends on it, and runs the containment spikes and hypothesis H5 |
| 2 | **Assessment (and Rescue) + A2 Evolve + A4 Operate** on existing codebases | Existing code has tests and real tickets for the checks to grip; Operate gives recurring revenue. At most two pilots at once, one onboarding at a time (P15) |
| 3 | **A1 Build** | Needs the spec stage, built on step 2's lessons |
| 4 | **A3 Modernize** | Needs stack packs proven on real repos |
| 5 | **Line B Enablement** | Needs references from Line A; counsel confirms our role first (K3) |

**The PoC (decision 47).** The owner's unattended lanes run on the owner's own Claude Code subscription, through the owner's logged-in `claude` CLI: one person, own machine, own repos. Our sources read this as not allowed or unclear under the provider's terms, and it fails value 5, so it is a recorded values exception that the owner accepts for their own account. It is never offered to a client. It ends when the PoC ends or the first client signs; before any client work the route changes to a metered key ([model access](model-access/README.md)).

## 9. What we will not do

- **No dark factory.** `.factory/**` is always human-merged. No agent approves, merges or widens its own rights. By default nothing merges alone, and a change whose changed lines no test runs never does.
- **No production credentials in a run,** and no production on-call. Deploys are the client's CI.
- **No new model and no new agent harness.** We configure existing runners ([ADR-0003](adr/0003-doors-not-a-harness.md)).
- **No product decisions for the client.** We make their decisions executable and verifiable.
- **No price on tokens, hours, headcount, pull requests, lines or outcomes nobody can verify.** No per-unit price (P9). No markup on model spend.
- **No claim the buyer cannot check.** No benchmark, public merge rate, vendor multiplier or "X times faster" in a proposal.
- **No client state where only we control it.** No host in our cloud at launch (C2); no shared tenancy.
- **No subscription login for client work.** Client lanes run on a metered credential the client owns.
- **Nothing built for a client we have not met.** Other forges, SSO and cloud model routes wait for a named need.
- **Not yet:** a client already under GDPR, or any high-risk use under the EU AI Act, until counsel answers (K2, K3).

## 10. How we prove value

The client merges criteria and a baseline before the first lane opens. A value note at weeks 12 and 24 gives each judged number one word: better, no better, cannot tell ([value](value/README.md)). "No better" credits the last month and exit is free. For a Solo client we say before the sale that "cannot tell" is the expected verdict. The weekly heartbeat is information only. Five hypotheses (H1 to H5) tune our prices and thresholds on set dates ([business](business/README.md) §4).

## 11. Open items

Only what the [decision log](decisions/README.md#open-for-the-owner) still lists as open. No design waits on these.

| # | Question | Status |
|---|---|---|
| P7 | Names for the framework and the offers | Later, after a trademark check; placeholders stay |
| T1 | First hire: when, and factory engineer or engagement lead | Undecided; solo at launch is decided |
| C6 | The liability cap, and whether to offer a higher IP cap | Deferred at this early stage |
| K4a | Whether passing model usage through counts as resale; a written answer from Anthropic on a person's "own work" on a seat | Skipped for now. The written question is recommended and is the owner's choice |
| K5 | Additional Terms, the process warranty and remedy, governing law | Skipped at this early stage |

## 12. Agentic defence

Decided by the owner on 2026-12-01 ([decision 74](decisions/README.md)). Evidence: Q28, [F-015](../research/findings/F-015-security-and-isolation.md), S-344 and S-343.

**Why it matters to a client.** Attackers now use AI to turn published flaws into working attacks. The time a small team has to patch is shrinking, and the number of flaws is growing.

| Signal | Number | Source |
|---|---|---|
| Median time from CVE publication to confirmed exploitation | 120 days (2025), 80 days (first half of 2026) | VulnCheck, via CSO Online [S-344] |
| New CVEs a month | 5,045 (January 2026), 10,740 (August 2026) | CSO Online [S-344] |
| Zero-days exploited in the wild | 90 in 2025 | Google Threat Intelligence Group [S-344] |
| Patching AI-found bugs | About two weeks per high or critical bug; 75 of 530 disclosed open-source bugs patched at the time of the report | Anthropic, self-reported [S-343] |

The same tools work for defenders. In DARPA's AI Cyber Challenge, the finalists' systems found 86% of planted bugs and patched 68%, at about 45 minutes and $152 per task [S-344]. Google says its Big Sleep agent found an SQLite flaw known only to attackers, and it was fixed before it was exploited [S-344].

**The thesis (owner).** Nobody patching by hand keeps pace with attackers who use AI. The answer is agentic development that finds, fixes and patches at the same speed and scale, live and on demand, while people control what merges through tiers. A software factory is built for that. This is a reading of the evidence, not a result: nothing is built or measured yet.

**What the factory does.** All of it is in the first version (v0.8). Designs: [security](security/README.md), [agent requests](agent-requests/README.md), [plan v0.8](poc/plan-v0.8.md) (to be revised for decision 74).

| Part | What it does |
|---|---|
| Security fast lane | Security fixes do not wait behind routine work |
| Dependency watch | Daily, checks each app's dependencies against public advisories (OSV, GitHub) |
| Alerts | The `alert` trigger, brought forward from v1.x: an alert with fixed fields wakes an agent, which triages it and raises at most one request |
| Private raises | A security finding is a `private` request: only Ship-level members see it, and a person is paged |
| Security pack | Brought forward from v1.x: a scheduled lane that raises private requests, and the browser-script monitor. An add-on, not a default |
| Log watch | Optional, per app, off by default. The client's own monitoring sends fixed-field alerts to `/v1/hooks/*`. The agent never reads raw logs |

**People decide merges.** Tiers still apply. Only a low-risk tier the client has switched on merges without a click ([decision 68](decisions/README.md)). A fix that an agent raised itself never merges alone. Everything else waits for a client code owner. No run gets production credentials, and our response terms (§5) do not change: no 24/7, no production on-call.

**Later, on a named need.** Log watch richer than fixed-field alerts from one app. A dedicated vulnerability-hunting system like the AIxCC finalists': they are open source, but not light to run [S-344].
