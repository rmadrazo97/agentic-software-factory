# My AI Adoption Journey

> **Source record**
> - **ID:** S-563
> - **Author / org:** Mitchell Hashimoto (mitchellh.com; Ghostty, formerly HashiCorp)
> - **Type:** article (folder: `articles/`)
> - **Date:** 2026-02-05
> - **URL:** https://mitchellh.com/writing/my-ai-adoption-journey
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
Hashimoto describes six steps by which he went from skeptic to daily agent user, written explicitly as a measured counterweight to hype. The parts that matter for parallel work: he kicks off agents in the last 30 minutes of the day for research, exploratory attempts and issue triage; he runs "slam dunk" tasks in the background **one at a time, not in parallel**, while he does his own deep work; he **turns off agent notifications** because context switching is expensive and the human, not the agent, should decide when to check in; and he invests in "harness engineering" (AGENTS.md lines and scripts) so each agent mistake is fixed once. His goal is "always have an agent running", but he is not running multiple agents and does not currently want to; he estimates a background agent runs 10 to 20% of his working day.

## Detailed notes
1. **Drop the chatbot.** Chat interfaces are inefficient for brownfield coding; you need an agent that can read files, run programs and make HTTP requests.
2. **Reproduce your own work.** He redid his manual commits with an agent, without letting it see his solution. Lessons: split sessions into clear, actionable tasks ("don't try to draw the owl"); separate planning from execution sessions for vague requests; give the agent a way to verify its work. Knowing when *not* to use an agent is part of the gain.
3. **End-of-day agents.** The last 30 minutes of each day start one or more agents: deep research surveys, parallel attempts at vague ideas (not expected to ship, to expose unknown unknowns), and issue/PR triage via `gh` scripted in parallel. Agents were *not* allowed to respond to issues; he wanted reports for the next morning. Most finished within 30 minutes; he did not run agents all night. Result: a "warm start" the next morning.
4. **Outsource the slam dunks.** Each morning he filters the triage output for issues an agent will almost certainly solve, and keeps them going in the background, one at a time. Meanwhile he works in his normal deep-thinking mode. Turn off agent desktop notifications; check the agent during natural breaks. He links this to keeping skill formation on the tasks he still does by hand.
5. **Engineer the harness.** Each time an agent makes a mistake, engineer a fix so it never recurs: a line in AGENTS.md (each line in Ghostty's file maps to a past bad behavior) or a programmed tool (screenshot scripts, filtered test runs).
6. **Always have an agent running.** A goal, not yet a reality (10 to 20% of the day). He prefers slower, more thorough models that may take 30+ minutes for small changes. He is "not [yet?] running multiple agents" and finds one background agent the right balance with deep manual work. He wants agents only for genuinely helpful tasks, which requires a steady stream of good delegable work.

## Key quotes
- "Context switching is very expensive." (Step 4)
- "it was my job as a human to be in control of when I interrupt the agent, not the other way around." (Step 4)
- "I'm not [yet?] running multiple agents, and currently don't really want to." (Step 6)
- "anytime you find an agent makes a mistake, you take the time to engineer a solution such that the agent never makes that mistake again." (Step 5)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003 / I-009: questions go to a "Needs you" channel with review windows instead of interruptions | He disables agent notifications and checks agents at natural breaks: the human pulls, the agent does not push | ✅ consistent (first-hand, single person) |

## Relevance to our framework
A strong counterpoint to "more sessions is better" from a top practitioner: the limit he settled on is **one background agent plus his own manual work**.
- **(a) Pattern:** *pull, not push*: the person decides when to look; agents never interrupt focus work. Plus *end-of-day dispatch* (research, triage reports, exploratory attempts) and *harness engineering* (every repeated mistake becomes a rule or a tool).
- **(b) Lightest adoption:** the factory's "Needs you" digest (F-003, I-009) is already pull-based; for lane C, make the default for a person's own sessions "no push notification, show in the person's queue", with push only for `failed`/`needs input` on items the person marked urgent. End-of-day dispatch needs nothing new: it is an unattended run on a tracker item, read in the next morning's digest. Harness engineering maps to skills and `.factory/` rules changed by human-merged PRs.
- **(c) Values:** serves *protect human attention* (8) and *autonomy inside bounds* (6: triage agents report, never reply). Supports the Tensions row "Autonomy vs attention: attention wins".
