# How Ramp engineers work with AI agents at every step (+ Geoff Charles, "What product looks like when coding is solved")

> **Source record**
> - **ID:** S-009
> - **Author / org:** Ramp. Primary: Austin Ray (AI DevX lead) and Rahul Sengottuvelu, interviewed by Boris Cherny (Anthropic, *Office Hours* series). Secondary: Geoff Charles (CPO, Ramp), Lenny & Friends Summit talk
> - **Type:** talk (primary: recorded interview, ~22 min; secondary: conference talk, ~19.5 min)
> - **Date:** primary 2026-08-06 (YouTube upload); secondary recorded 2026-09-10, published 2026-09-25
> - **URL:** primary https://www.youtube.com/watch?v=i4odXOmgMLw ; secondary https://www.youtube.com/watch?v=ZG8Mf3P9xzI (+ third-party summaries used: https://www.zenml.io/llmops-database/enterprise-scale-ai-agent-deployment-across-engineering-lifecycle for the primary; https://dealroom.co/news/talk-ZG8Mf3P9xzI-ramps-ai-build-factory-75-of-pull-requests-now-written-by-agents/ for the secondary)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial. YouTube transcripts were blocked from this environment (PO-token / IP block). For both videos, the official description and chapter list were read. Content beyond the chapters comes from **third-party AI-style summaries** (ZenML LLMOps Database for the primary, Dealroom News for the secondary), not from the transcripts. Treat the detailed numbers as second-hand.
> - **Cited in:** landscape/01 §5 (Geoff Charles / Ramp bullet); related: landscape/02 §2 (Ramp Inspect), 06-source-matrix row "Inspect system infrastructure"
> - **Content policy:** notes only (copyrighted)

## Which source is this?
Our docs describe "Geoff Charles / Ramp engineers" giving a talk on a mix of IDE agents and background agents. No single talk with that title was found. Three candidates exist:
1. **Primary (best match for "IDE + background agents mix"):** *How Ramp engineers work with AI agents at every step*, Claude Office Hours with Austin Ray and Rahul Sengottuvelu (Aug 2026). It covers local Claude Code setups ("vanilla vs. background-heavy"), the background agent Inspect, guardrails and least privilege, AI code review and an on-call AI SRE.
2. **Geoff Charles, Lenny & Friends Summit (Sept 2026):** *What product looks like when coding is solved*. It is product-org-centric: agents across discovery, specs, review, QA and launch coordination.
3. Also related, not reviewed in depth: Geoff Charles on Peter Yang's *Behind the Craft* (Mar 2026, "Inside Ramp, the $32B company where AI agents run everything"), and Modal's video on how Ramp built Inspect (Feb 2026).

None of these is a re-recording of the Ramp "Inspect" blog post (covered in `engineering-posts/ramp-inspect-background-agent.md`). They overlap with it on Inspect and Modal, but they add organisational and workflow material the blog does not have.

## Summary
Ramp runs agents across the whole engineering lifecycle: writing, reviewing, watching production and root-causing incidents. Two modes sit side by side. One is *foreground* use of Claude Code in the terminal, with deliberately minimal setups and often no IDE. The other is *background* sessions on Inspect, Ramp's Modal-hosted coworker agent reachable from Slack and the web. More Inspect sessions are now started by automations than by humans. The philosophy is to build for the models of 3–6 months from now and remove scaffolding as models outgrow it. Safety comes from hard least-privilege limits (read-only keys) rather than from limiting token spend. Geoff Charles's summit talk applies the same "find the next bottleneck" logic to the product organisation. Per a third-party summary, he claims Inspect now builds about 75% of Ramp's PRs.

## Detailed notes
### Primary: Office Hours with Austin Ray and Rahul Sengottuvelu (chapters from the official description; details from the ZenML summary)
- **0:00–1:33 – "Fix all our import cycles"; stress-testing Fable on Ramp's Python modules.** A newer model was given deep monolith problems: removing import cycles and lazy-loading modules to cut startup cost. Much of the result was merged.
- **1:33 – Fable and dynamic workflows cut CI time 66%.** The agent profiled the code, landed optimisations, scheduled itself to re-check a day later with production data, and repeated this for days. CI P50 went from 18 to 6 minutes. The initiating engineer was only involved at the request and the PR approval.
- **3:36 – Loops vs. dynamic workflows.** *Loops* are a horizontal slice: one recurring task every engineer does, such as code review, babysitting PRs, fixing CI or a daily dead-code deletion. *Dynamic workflows* are a vertical slice: an end-to-end job such as shipping an experiment. The agent creates it, lands the PR, sets itself a reminder, checks exposure balance, ramps up, monitors, and opens a PR to ship the winning variant.
- **5:15 – Claude Code setups: vanilla vs. background-heavy.** Setups are deliberately simple: iTerm2 panes, often no IDE, few plugins or skills or MCPs, but heavy use of sub-agents and adversarial review. Usage has shifted toward background sessions, mostly fan-out *information gathering*. Local sessions remain for hands-on debugging that needs many local services. Keeping laptop lids open to keep sessions alive pushed the move to remote/background execution.
- **6:49 – Agents across the engineering lifecycle.** Code, review, production watching, incident root cause.
- **7:23 – Build for future models, not today's.** Watch the rate of change, not the snapshot, and repeatedly remove scaffolding.
- **9:11 – Guardrails and least privilege.** Agents get what they need but nothing more, for example read-only service keys for BigQuery and Datadog. The security team sets network and credential policy and is itself a heavy user. Hard technical limits come before trusting model behaviour, and the worst case of a bug is weighed before deploying an agent.
- **12:00 – Cost controls and AI code review.** A review bot built on Inspect and the background-agents API draws on organisational memories. Teams contribute their own skill files. Human review attention shifts as models stop making certain classes of mistakes.
- **13:52 – Glass and Inspect: Ramp's AI coworkers.** Inspect is the coworker agent, with access to GitHub, Linear, Slack, Datadog, Sentry and Zendesk. It runs on Modal and spreads virally through Slack threads. Each PR gets its own temporary VM with session takeover and multiplayer sharing. Glass is the home base that gives non-engineers access to coding agents.
- **16:05 – On-call assistant: an AI SRE on Claude Code.** It runs on every incident assigned to engineers and posts root cause analysis in per-incident Slack channels. The pattern is to prove a capability locally in Claude Code (skills, MCPs, prompts), then package it into containers with safeguards.
- **17:13 – More agent sessions from automations than humans.** Scheduled or event triggers start Inspect sessions that notify people.
- **18:44 – No token budgets for engineers.** In positive-ROI territory, Ramp does not cap spend. It uses batch/flex APIs and cheaper models for unattended automations, and responds to sudden top spenders with curiosity rather than restriction, asking whether the use could be turned into a platform.
- **20:48 – Advice for CTOs.** Build for the next models, decentralise ownership, and use trace-level analysis (study the correct trace) rather than relying mainly on aggregate benchmarks.

### Secondary: Geoff Charles, Lenny & Friends Summit (description + Dealroom summary)
- Speed is a systems problem: find bottlenecks across the whole product process. The F1 pit-stop analogy runs from 67 s to 1.8 s.
- With coding largely automated, the constraints move to defining, coordinating, testing and releasing.
- A customer-insight agent works over Gong, Zendesk and LogRocket data. **Glass** turns concepts into evidence-backed specs and prototypes.
- **Inspect** runs in Slack with deployed previews in under 5 s. The summary says it has run 1M sessions and builds **75% of Ramp's PRs**, including about 1,000 PRs in one month from non-engineers.
- **Review Buddy** runs quality and security checks, routes reviewers and, per the summary, auto-handles 93% of PRs. The browser QA agent **Testo** found 425 bugs in 30 days.
- Gadgets are agents that read Notion, Slack and Linear for status and coordination. The summary says 85% of PM questions are answered by AI and 60% of UX issues are fixed within 24 h.
- Three futures for PMs: technical builders of the internal factory, tastemakers, or GMs.

## Key quotes
No verbatim quotes from either transcript could be verified (transcripts not retrievable). Quotes from the official descriptions:
- Primary description: "Ramp runs AI agents across its entire engineering lifecycle: writing code, reviewing it, watching production, and root-causing incidents."
- Primary description: "…giving every engineer uncapped access to intelligence, and the guardrails that make it work."
- Secondary description: "…building faster with AI means finding bottlenecks across the entire product development process."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Geoff Charles / Ramp engineers talk on a "mixed architecture, combining interactive IDE agents with background agents" (landscape/01 §5) | The Office Hours talk (Ray and Sengottuvelu, not Charles) describes foreground **terminal** Claude Code ("no IDE in many cases") plus background Inspect sessions, shifting toward background. Charles's talk is about product-org bottlenecks. | ⚠️ differs (pattern right; "IDE" wrong; speaker attribution mixed) |
| "…for the delivery cycle and automatic vulnerability remediation" | Delivery-cycle coverage: ✅ (code, review, CI, experiments, on-call). Automatic vulnerability remediation is **not** mentioned in either video's description or summaries. It comes from Ramp's separate security-agents blog post (see `engineering-posts/ramp-security-agents-100-vulnerabilities.md`). | ⚠️ partly; remediation ❌ not in these talks |
| "From 30% to over 50% of merged PRs are created automatically by agents" (landscape/02 §2) | Time-dependent figures: Modal video (Feb 2026) says "over half"; Charles on Behind the Craft (Mar 2026) says "50%… probably 80% soon"; Dealroom's summary of the Lenny summit (Sept 2026) says Inspect builds **75%** of PRs. | ⚠️ outdated (75% as of Sept 2026, second-hand) |
| Same content as Ramp's Inspect blog? (task brief) | No. It overlaps on Inspect and Modal but adds loops vs. dynamic workflows, least privilege, no token budgets, the on-call SRE, Glass, Review Buddy and Testo. | — (note) |

## Relevance to our framework
- **Execution plane:** two-mode execution (local foreground and remote background), per-PR ephemeral VMs, and session takeover/multiplayer support our sandbox design. Automation-triggered sessions outnumbering human ones argues for an event/schedule trigger layer as a first-class component.
- **Control plane:** "loops (horizontal) vs. dynamic workflows (vertical)" is a useful taxonomy for our workflow catalogue. Least privilege through read-only credentials is a concrete guardrail pattern.
- **Economics:** "no token budgets for humans, cheaper models for unattended automations, curiosity about top spenders" is a policy position our economics deep-dive should weigh against per-task budgets.
- **Learning plane:** "study the correct trace" over aggregate benchmarks; review bots built on team-authored skill files.
- **Gap:** Charles's product-side agents (spec generation, QA agent, coordination "gadgets") reach upstream and downstream of code. Our framework currently stops at the code/PR boundary.
