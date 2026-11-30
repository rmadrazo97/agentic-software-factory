# How employment is changing at Anthropic

> **Source record**
> - **ID:** S-065
> - **Author / org:** Nathan Wilmers, Regina Catipon, Maxim Massenkoff, Peter McCrory (Anthropic, Economics team; citation lists The Anthropic Institute)
> - **Type:** paper (technical report, published as a web article with PDF)
> - **Date:** 2026-10-16
> - **URL:** https://www.anthropic.com/research/employment-at-anthropic
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (web version; figures read only through their captions and notes; the PDF appendix was not read)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Anthropic's economics team studies its own company as a "leading indicator" of how heavy agent use reshapes work. Using internal data (employment, agent telemetry, output metrics, surveys, Slack, calendars, hiring scorecards) plus 17 interviews, it reports that agent hours now far exceed human hours, output per person rose sharply after people adopted coding agents, and **human attention became the bottleneck**. Engineers describe becoming managers of agents; non-technical staff build software themselves; "meta-work" (specs, agent-review loops, monitors) doubled as a share of sessions; meeting time went *up*; and the share of junior technical hires fell steeply. It is the most data-rich first-hand account we have of an organisation where "any employee, agent-first" is already the norm.

## Detailed notes
**Data and method.** Internal employment, agent-session telemetry, output metrics, surveys, public Slack, calendar data and hiring scorecards; 17 interviews; Claude-based classifiers for session difficulty and meta-work. Productivity uses a staggered-adoption design: 192 engineers who adopted coding agents vs 74 who had not yet, with person and month fixed effects. Caveats stated by the authors: adoption is self-selected, business growth confounds output, quality proxies are imperfect, several metrics come from automated coders, survey wording changed between waves.

**Labour demand and juniors.**
- Junior share of technical departments fell from 21% to 14% since early 2025; junior share of technical hires from 27% to 9%; junior postings dropped sharply after December 2025. Discussion of lower demand for juniors started in core technical teams in January 2026; by April engineering and research had de-emphasised lower-band hiring. About a third of ML managers and a fifth of SWE managers said they hire less due to AI.
- Technical departments' share of headcount fell from 61% to 56% (still growing in absolute terms).
- Administrative/clerical functions stayed small: agent assistants, automated review and outsourced ticketing.

**Non-engineers writing software; engineers and managers coding more.**
- Coding-focused agent sessions by non-technical employees (no commits at baseline) rose from 2/month (Aug 2025) to 90/month (May 2026). Example: a sales rep built a custom dashboard and pipeline in 3–4 hours.
- Inside technical departments, the share of people *not* committing code in a 30-day window nearly halved. Engineer:PM ratio is about 17:1 and rising; manager commits doubled. "The supervising and coordinating roles within technical teams increasingly involve building and shipping code."
- Internal mobility: tenured employees 50% more likely to move departments per month in 2026 vs 2025. A product-content writing team built a "context graph" that let agents write product copy, then rotated into writing prompts and evals for Claude.

**Agents vs humans.**
- In March 2026 total agent work hours (autonomous + interactive) passed human hours for the first time. By August, employee-directed interactive agents worked about 6 hours per human hour.
- Code commits per engineer about 5× their level six months earlier. Comparing code by the same person, month and directory, agent-written vs hand-written code showed no difference in later deletion or revert rates.
- Non-technical output also rose (contracts processed, invoices, deals closed). A sales rep said automations replaced ~20% of prior tasks and let them reach 30% more customers.

**Bottlenecks and process (most relevant to Q9).**
- About 80% of interactive session wall-clock time is the agent *waiting for human input*. Reading all interactive-session output would take more than half a work week even for non-technical groups.
- Response: "meta-work". Standing instructions for agents grew from a few hundred (Jul 2025) to ~8,500 a year later. Meta-work (skills, plans and reviews for other agents, dashboards/monitors for agent pipelines, documenting how work is done) rose from 10% of interactive sessions (fall 2025) to 22% (spring 2026), driven by agent management: specs for multi-agent runs, one agent reviewing another, pipeline monitoring. Examples: an engineer set up an "agent chief of staff" to triage agent requests; another wrote a performance review for their Claude team.
- In an April 2026 open-ended survey, 27% described productivity gains and 20% described their role shifting from doing work to managing Claudes. An engineer compared it to babysitting, where every agent raises its concern with equal urgency.
- Task difficulty ratchets: after each model release the share of very hard tasks rose (10% → 13%).
- Humans still own trust, accountability and governance; bug hunts increasingly surface organisational/tech-debt issues needing human decision-making. Median meeting time up 20% year over year; technical ICs up 16%. "A break from managing the agents typically looks like jumping into a meeting."
- Agents appear in nearly half of active public Slack channels, mostly in dedicated Claude-human channels; they *added* to human communication rather than replacing it. "Agents become teams for a single employee."
- Pressure to make human work agent-visible: decisions made in unlogged meetings or DMs leave agents with stale context (example: agents kept routing swag requests to someone named on an old doc). Working and deciding in the open is described as critical.

**Hiring criteria.** Scorecard mentions of candidates' AI tool use roughly tripled (technical) and quadrupled (non-technical) since 2024. Biggest increase for technical roles: autonomy and judgment; domain expertise mentions shrank. Non-technical: customer and mission orientation up, execution skills down.

**What employers can do (authors' view).** Broad stock ownership (aligning ICs who "manage agents" and act as "their own business line"); an early-warning system of role-level demand/productivity metrics; prioritising internal reallocation over layoffs (with trade-offs). They note none of this addresses the junior hiring slowdown, which needs public policy.

## Key quotes
1. "This acceleration makes human attention the bottleneck for agent output." (Key findings)
2. One engineer described work as facing "an army of Claudes, with every one asking for my attention." (Introduction)
3. "Claude sessions amount to around 80% idly waiting for human input." (Bottlenecks and process)
4. "Agents become teams for a single employee, rather than nodes with high connectivity to many employees at once." (Bottlenecks and process)
5. "Individual contributors orchestrating teams of agents look more like managers in terms of the knowledge they need and the interdependencies in their work." (What employers can do)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 11: human attention is the true bottleneck | Measured directly: ~80% of interactive session time is agents waiting on humans; output volume exceeds half a work week of reading | ✅ confirmed (strong quantitative support) |
| F-001 / vision: agent code needs heavy verification because of slop risk | Within-person comparison finds no difference in deletion/revert rates for agent-written code (with stated proxy limitations) | ⚠️ nuance: quality proxies did not degrade at Anthropic; does not remove the need for verification |

## Relevance to our framework
- **Human hours (primary):** best evidence that in an agent-first company, the human job becomes *agent management* (specs, review loops, monitors, triage) plus meetings and decisions. The factory should treat "meta-work" as first-class: give each human an inbox/"chief of staff" that triages agent requests by urgency, so agents don't all demand attention equally.
- **Any employee contributes:** non-technical coding sessions grew 45× in nine months; supports a human-hours mode open to PMs, sales, legal, ops.
- **Shared context pattern:** decisions must land in agent-visible channels (public Slack, docs). Our factory should make "work out loud" a design rule: human decisions get logged where autonomous runs read them, or autonomous agents act on stale context.
- **Autonomous dev / AMS:** agent hours > human hours with fleets doing maintenance and migrations; the human layer is "thin". Supports sizing the autonomous queue large and protecting human review time.
- **Risk to design for:** junior pipeline erosion (see also S-073) and work intensity; an engagement model should include learning paths, not only throughput.
