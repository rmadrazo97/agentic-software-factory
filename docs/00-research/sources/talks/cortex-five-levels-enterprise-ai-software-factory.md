# The 5 levels of the AI software factory for enterprises (Cortex EVOLVE 2026 keynote)

> **Source record**
> - **Author / org:** Anish Dhar (CEO and co-founder) and Ganesh Datta (CTO and co-founder), Cortex
> - **Type:** talk (EVOLVE 2026 opening keynote, New York City, ~34 min) + companion article by the same speakers
> - **Date:** keynote 2026-09-24; video uploaded 2026-10-07; companion article 2026-10-08
> - **URL:** https://www.youtube.com/watch?v=7QqinAZyo6o (+ companion article https://www.cortex.io/post/enterprise-ai-software-factory-levels ; session listing https://www.evolve.cortex.io/2026-sessions ; event recap https://www.cortex.io/post/EVOLVE-2026-recap)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial. The keynote video transcript could not be retrieved (YouTube caption download blocked from this environment). The **companion article** was read in full. It is written by the two keynote speakers and states that the five levels "we presented… together in our EVOLVE 2026 keynote". The official video description, session abstract and Cortex's event recap were also read. The level definitions below come from the article. Spoken-only material (examples, Q&A) is missing.
> - **Cited in:** landscape/01 §5 ("Arize Observe / Cortex EVOLVE 2026 keynote"); 04-research-status row 12 and "Arize 5-level maturity model"; 03-synthesis D1 (autonomy level / maturity ladder); 06-source-matrix row "Enterprise maturity & industry talks"
> - **Content policy:** notes only (copyrighted)

> **Attribution correction:** our docs call this the "Arize 5-level maturity model" or "Arize Observe / Cortex EVOLVE keynote". The 5-level enterprise maturity model belongs to **Cortex** (EVOLVE 2026, NYC). The **Arize Observe 2026** keynote (Jason Lopatecki and Aparna Dhinakaran, San Francisco, 4 June 2026) was about the "AI factory for self-improving agents" (Signal, managed agents, agent experiments, Agent-as-a-Judge). Its published write-up contains no maturity levels. Arize's later blog *How to build a software factory that tests its own prompts* (Jim Bennett, 22 Oct 2026) cites a *different* five-level scale, **Dan Shapiro's "five levels of AI-assisted programming"**, from "spicy autocomplete" to the "dark factory".

## Summary
Cortex argues that **model capability is not organisational maturity**. Most public maturity scales, which run from autocomplete to dark factory, measure how good models and harnesses have become. They say little about whether a large enterprise, with thousands of engineers, compliance, attack surface, downtime cost and token budgets, is ready. Cortex proposes five levels, loosely modelled on self-driving-car levels, and says most enterprises are at Level 3 and will stay there for years. Level 5 (spec in, production code out) is "out of reach for enterprises today". Progress should be judged by organisational outcomes, not PR counts. Cortex measures this with its **DRIVE** framework (Delivery, Reliability, Initiatives, Vigilance, Efficiency) and a recurring **Operational Excellence (OpEx) review** led by senior engineering leaders. EVOLVE's overall message is that the bottleneck has moved from writing code to reviewing, securing, owning and measuring it.

## Detailed notes
### The five levels (verbatim level names; descriptions paraphrased from the companion article)
| Level | What it looks like | What goes wrong | How to get it right |
|---|---|---|---|
| **1 – Evangelists** | A few influential senior engineers experiment with new models on real problems and share via demos and lunch-and-learns. Large, flexible token budgets. | Experiments chase whatever shipped that week and never become reusable. | Pick engineers with an org-wide impact track record; generous budgets, light guidance, focus on business outcomes. |
| **2 – Automations** | Narrow production workflows for well-understood tasks: code-review agent, vulnerability and package upgrades, incident-support agent. | Automating workflows you don't understand or can't measure leaves nothing to justify further investment. | Productionise the best Level 1 experiments, keep scope small enough to monitor quality and cost, report ROI. Toil-removing automations for non-AI users ease the next step. |
| **3 – Human-driven, agent-assisted** | Engineers across the org work alongside Claude Code, Codex or Cursor. Many enterprises are here now and will stay for several years. | Code volume outgrows CI, review, incident response and cost controls. Ownership gaps surface (who created an agent-built repo, is it safe to delete). | Phased rollout gated on readiness evidence; scorecards for AI readiness and security/reliability maturity; clear ownership in a catalogue; recurring OpEx review. |
| **4 – Human-assisted, agent-driven** | Agents do most of the work; humans step in at predetermined points. Typically low-risk PRs merge after automated verification and high-risk PRs go to a human. | Leaders assume org-wide readiness and pull oversight too early; distrustful teams push back and stall progress. | Ask *why* each human-in-the-loop step exists and automate catching those specific risks. Cortex spent two years building a PR verification system that decides which PRs can ship without human review. Use OpEx signals to find teams and services ready for less oversight; keep iterating on harnesses. |
| **5 – Autonomous software delivery** | Spec in, production code out. Humans design the factory: harnesses, target architecture, specs, feedback loops. | Trying to build it now. It needs a step-function model improvement, and every constraint gets harder once humans leave the loop. | Prepare instead of building. A Level 2 automation that runs reliably on a team already at Level 4 is a good first candidate for a *narrow* factory. Expect several factories (iOS, web and firmware each need their own line). |

### How to place yourself
- Different parts of an organisation, and different use cases, sit at different levels at once. A Level 4 team may rely on a Level 2 review bot.
- Skipping levels (1 → 4) means discovering failures in production.
- Judge your level like a promotion: if it feels like you've been at Level 4 for a year, you've probably just finished Level 3.
- Licensing agents for everyone does **not** make you Level 3. You get there when the SDLC around the agents can absorb their output.
- Every move between levels is a cultural change that needs an executive sponsor. Benchmark against your own organisation last quarter.

### Cortex's own position
- Cortex (about 30 engineers) is at Level 3 overall and pushing into Level 4 for several use cases. It invested in per-developer experimentation budgets, automated code review, automated risk scoring and the PR verification system.
- Most Level 4 work runs on **engrams**, a self-hosted harness running coding agents in any cloud, one Firecracker microVM per agent. It powers code review, bug fixes, dependency upgrades, flaky-test fixes and error triage. It was open-sourced at EVOLVE.

### Measuring progress: DRIVE + OpEx review
- PR counts and PR cycle time are the wrong questions once background agents open many PRs. The right question is how effectively the organisation delivers value: reliability, security, cost and sustainable pace.
- **DRIVE pillars and example signals:** Delivery (deploy frequency, lead time, pager volume); Reliability (functional SLO status, Sev0/1 count); Initiatives (Tier-1 milestone completion, OpEx action-item completion); Vigilance (open critical/high fixable CVEs, assets below security bar, orphaned assets); Efficiency (cloud spend vs budget, AI/LLM token cost, share of capacity on new work).
- **OpEx review:** weekly, biweekly or monthly. Staff-plus engineers plus the CTO or VP Engineering ask what's going well, what's getting worse, and what needs action now. Without senior attendance it becomes a dashboard walkthrough. This review is where humans govern the system as a whole as more of the SDLC runs without humans. Cortex claims it more than doubled PR volume while cutting incidents by 80% over three-plus years of running the review. At enterprise scale Cortex sells an OpEx Review Agent over its Context Graph (vendor pitch).

### EVOLVE 2026 recap (context for "bottleneck shift")
- Attendee poll on the biggest SDLC friction point: "reviewing changes" 36%, "measuring impact" 35%, "building" **0** votes.
- Themes: code is no longer the bottleneck; governance must be built into the path, not bolted on; AI amplifies whatever system it enters; value often dips before it climbs (a J-curve); ownership and accountability for agent-written code; measure the organisation, not individuals.

## Key quotes
- Article heading: "Model capability does not equal organizational maturity"
- Article, Level 5 row: "Out of reach for enterprises today. Prepare for it instead of building it."
- Article: "Licensing coding agents for every engineer doesn't put you at level 3, either."
- Article: "Cortex is at level 3 overall and pushing into level 4 across several use cases."
- Video description: "Most enterprises are still at level 3, and they'll be there for years."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| "Arize Observe / Cortex EVOLVE 2026 keynote: a 5-level maturity model for the enterprise software factory" (landscape/01 §5) | The 5-level model is Cortex's (EVOLVE 2026 opening keynote, Dhar & Datta). Arize's Observe 2026 keynote has no such model; an Arize blog cites Dan Shapiro's separate 5 levels. | ⚠️ differs (two events conflated; correct owner is Cortex) |
| "Arize 5-level maturity model" (04-research-status rows; 06-source-matrix "Maturity levels 1–5") | As above: Cortex. Levels: 1 Evangelists, 2 Automations, 3 Human-driven/agent-assisted, 4 Human-assisted/agent-driven, 5 Autonomous software delivery. | ⚠️ misattributed (levels now captured) |
| "…the shift of the bottleneck from generated code to SDLC delivery and verification flow" | Confirmed by EVOLVE recap (code is no longer the bottleneck; review 36%, building 0%) and the keynote's emphasis on PR verification and OpEx. Arize's blog says the same in its own words (checking is now the bottleneck). | ✅ confirmed |
| "The levels themselves aren't captured" (04-research-status row 12) | Now captured above. | ✅ resolved |
| Our draft ladder "L1 workshop → L3 governed autonomy" (03-synthesis D1) | Cortex's ladder is 5 levels, and its Level 4 (agent-driven with risk-routed human gates) is roughly our "governed autonomy". Cortex says enterprises should *not* attempt Level 5 now. | — (input, not a contradiction) |

## Relevance to our framework
- **Decision D1 (autonomy ladder):** a ready-made, enterprise-oriented ladder. It measures **organisational** readiness, not tool capability, which suits a consultancy assessing clients. Useful adoptions: per-team, per-use-case placement (not one org-wide level); the "promotion" heuristic; Level 4's risk-routed merge (low-risk auto-merge after verification, high-risk to a human); "prepare, don't build" for Level 5.
- **Verification plane:** "ask why each human gate exists, then automate catching those specific risks" is a principled way to remove review gates. Cortex's PR verification system and risk scoring are reference points.
- **Learning/governance plane:** DRIVE plus the OpEx review is an organisational feedback loop sitting above trace-level learning. Our docs lack this layer (human governance of the factory as a whole).
- **Economics:** DRIVE's Efficiency pillar explicitly includes token cost against budget.
- **Caveat:** vendor content (Cortex sells the measurement platform). Incident-reduction and PR-volume figures are self-reported.
