# Developers as Managers of AI Agents: A Workplace Shadowing Study

> **Source record**
> - **ID:** S-572
> - **Author / org:** Yi-Hung Chou, June Hyung Kim, Vasisht Kartik, Victoria Jackson, Tobias Schimmer, Thomas Zimmermann, James A. Jones (University of California, Irvine; University of Southampton; SAP Labs. Participants from an enterprise software company and an open-source foundation)
> - **Type:** paper (folder: `papers/`)
> - **Date:** 2026-10-24 (arXiv)
> - **URL:** https://arxiv.org/abs/2610.33588 (HTML: https://arxiv.org/html/2610.33588)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: abstract, introduction, background, method, RQ1 findings (time allocation, task switching) and design implications read; RQ2 sections on prompt intents and checking read only in part
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
The authors shadowed 11 professional developers for about 90 minutes each (≈15 hours) while they used coding agents on their own work, coded every activity and task transition, analysed 255 prompts, and ran 4.6 hours of follow-up interviews. Developers spent **33.4% of observed time formulating prompts or checking AI responses** (for 10 of 11 more than they spent inspecting code), **4.6% just switching and arranging windows**, and worked on 1 to 17 tasks with **0 to 101.6 task switches per hour**. Three management patterns emerged: Supervisor (delegates, inspects artifacts directly), Delegator (coordinates through dialogue, delegates checking too, most tasks and switches), Learner (uses agents to understand). Agents helped focus *within* a task but complicated attention *across* tasks; people improvised with timers, notes repositories and deliberate switching. The paper calls for tools that show which agent tasks are progressing, blocked, awaiting approval or need a human.

## Detailed notes
**Method.** Two workplaces (a multinational enterprise software company; a foundation running an open-source project with 1,000+ developers). Meeting-free ~90-minute sessions, screen recorded, no think-aloud; activity segments linked to tasks via git branch names; interviews showed participants visualizations of their own sessions.

**RQ1 attention.**
- Prompting + checking AI output averaged 33.4% of session time; one participant 77.9%; four spent under 3% inspecting code; one spent 36.2% inspecting code.
- Window switching averaged 4.6% (1.6% to 8.5%), about one to eight minutes per session, roughly half the time spent viewing or editing code (10.6%).
- Tasks: 1 to 17 per session; switching from 0 to 101.6 per hour; task count did not predict switch rate.
- Drivers of switching: mental load, responsibilities, agent orchestration (dispatch long tasks, switch while waiting), CI waits. One called it potentially "a context switching hell"; another works on fourteen things a day but only about three are "in my brain"; another says agents filling waiting time make them do things "more shallowly"; another carries a background worry about whether a review finished.
- Strategies: deliberate, designed switching; 10-minute watch timers to remember to check tasks; a personal notes repository for session context; one session per task.

**RQ2 patterns (as summarized).** Delegators averaged 11.7 tasks and 79.7 switches per session; Learners 3.3 tasks and 18.3 switches; Supervisors 2.0 tasks and 11.0 switches. Developers relied on agents for technical information available in code and docs, and on colleagues for organizational context, authority and collective alignment.

**Design implications.** Make verification evidence visible (link changes to artifacts and requirements, highlight fragile parts, present executed tests); for Delegators, coordination interfaces indicating which agent tasks are progressing independently, blocked, awaiting approval, or need intervention; expose dependencies and information flow across concurrent sessions. Calls for future studies of whether frequent switching affects cognitive load and task resumption.

**Limitations (stated).** Observation may change behavior; two workplaces; meeting-free sessions not representative of every workday.

## Key quotes
- "Developers spent an average of 33.4% of their observed time formulating prompts or checking AI responses, while task-switching rates ranged from 0 to 101.6 switches per hour." (Abstract)
- "I can work on like fourteen distinct things during a day but it’s really like only three of them are like in my brain, the other ones just happen in the background." (participant P7, §4.2)
- "[I] set [myself] 10-minute timers because I forget to check in on certain results of my tasks." (participant P6, §4.2)
- "a redistribution of developer control: from producing artifacts toward directing delegated work, deciding what to verify, and allocating attention across tasks." (Abstract)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-065: at Anthropic agents spend much of their time waiting on people; meta-work rose | In two other workplaces, a third of observed time is prompting and checking agents; task switching can exceed 100/hour | ✅ consistent (independent field data) |

## Relevance to our framework
- **(a) Pattern:** *a standard status vocabulary across agent tasks* (progressing, blocked, awaiting approval, needs a human) plus visible verification evidence; three ways of working (Supervisor, Delegator, Learner) that need different defaults.
- **(b) Lightest adoption:** reuse the tracker's item states and the existing gates' evidence; adopt the four-state vocabulary in the "Needs you" queue for the person's own items (no new store). Map the patterns to contributor levels: Learner fits F-005's learning mode; Delegator is the lane C power user who needs the queue most.
- **(c) Values:** serves *protect human attention* (8) and *everyone builds* (7). Field evidence that a 4.6% "window management" tax exists argues for one queue (F-003) rather than another dashboard.
