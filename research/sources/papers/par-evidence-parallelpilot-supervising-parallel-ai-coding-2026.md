# ParallelPilot: Supporting Coordination and Monitoring in Parallel AI Coding

> **Source record**
> - **ID:** S-571
> - **Author / org:** Tao Long, Weili Shi, Hussein Mozannar, Maya Murad, Rafah Hosn (Microsoft Research AI Frontiers; Columbia University)
> - **Type:** paper (folder: `papers/`)
> - **Date:** 2026-09-27 (arXiv v1)
> - **URL:** https://arxiv.org/abs/2609.33113v1 (HTML: https://arxiv.org/html/2609.33113v1)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (main text, sections 1–10; appendices skimmed; figures read through their descriptions)
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
The most direct study we have of people running several coding agents at once. A formative interview study of 14 experienced "parallel AI coding" users found that **three concurrent sessions was the most common setup** (most ran two to four; the most anyone had run at once was three to eight; one ran 20 small cloud tasks), that parallelism is triggered by idle waiting time, and that all 14 paid a "coordination and monitoring tax": missed questions and stalls, lost track of which session did what, and hard context recovery. The authors distil five practices, **PILOT: Planning, Isolating, Logging, Observing, Triaging**, and build a probe (dependency-aware planner, run-logger with layered summaries, ambient dashboard with needs-attention cues). In a within-subjects study (n=16) it raised ticket throughput by 63% and peak concurrency from 2.31 to 3.25 agents, with less tracking effort and context switching, but **did not improve perceived control, intervention success or trust**: knowing *when* an agent needs you is not knowing *how* to steer it.

## Detailed notes
**Framing.** "Parallel AI coding" = several independent agent sessions at once. Two supervisory jobs from supervisory control theory (Sheridan): *coordination* (decomposition, dependencies, file boundaries, assignment) and *monitoring* (completions, errors, stalls, input requests, deciding where to intervene). Related work cited: agents produce output far faster than people read (33.9–46.8 tokens/s vs ~5.3 for reading; 140–200 lines/min vs 20–40 lines/min read); in one study 94% of 100+ developers failed to detect agent-inserted sabotage (as cited by the authors).

**Formative study (n=14, June 2026).** Mostly researchers and research interns plus engineers and managers, all heavy AI users with >2 parallel sessions 10–30+ times. Coding time split: 6.1% no AI, 48.6% single session, 45.3% parallel. Tools: CLI dominant (13/14). Concurrency: three sessions most common (8/14); most 2–4; max ever 3–8 (five said five, one said eight). Trigger: waiting for one agent; parallel work turns waiting into "full-time" supervision. Costs: "fried" quickly, cannot remember what was told to which session, missed alerts, long logs overwhelming (asked agents for markdown summaries), one person limited themselves to one screen.

**PILOT.**
- *Planning:* break goals into a manageable set; pick one primary task for close attention and secondary ones to check later; prepare context (approach, files, constraints, success criteria); reusable handoff of "spec, prior state, plan, and work done"; skills and AGENTS.md for repeat work.
- *Isolating:* 11/14 split work so agents do not touch each other's outputs (different files, worktrees/branches, different tools); misjudged overlap cost more reconciliation time than doing work sequentially.
- *Logging:* 7/14 kept markdown journals per task or issue (plans, attempts, progress, remaining work) to recover state and feed the next session.
- *Observing:* makeshift control rooms (tiled terminals, spinners, multiple monitors); centralization is the shared need: one place to check status and intervene.
- *Triaging:* four intervention cues: completion, clarification request, error, unexpected delay; questions and errors were most often missed ("wasting my agent's time").

**Probe.** Planner flags shared-file conflicts and output dependencies and schedules "waves" across agent windows (in the walkthrough a fourth window would not reduce waves, so three are kept "to keep supervision manageable"); run-logger stores raw records, mid-length session memory and one-line tracking summaries; dashboard with Done / Running / Next columns, blue/green/yellow states, needs-attention cues, summaries for catching up after a break, one click back to the CLI session.

**User study (n=16, August 2026, 20-minute blocks, six seed tickets).** Tickets completed 5.69 vs 4.19; time 13.76 vs 16.33 min; throughput 0.445 vs 0.272 tickets/min (+63%); peak concurrent agents 3.25 vs 2.31; 14/16 preferred it. Perceived control 3.94 to 4.31 and intervention success 3.94 to 4.13, not significant; trust and delegation confidence not improved; on "easier to verify" 9 saw no difference. Some felt they were "giving up my internal representation" or "not thinking as hard".

**Design implications.** Supervision should be a first-class layer around agents; separate an agent's reported finish from the developer's acceptance; design for re-engagement: a short path from status to code, decisions and evidence; abstraction level should be chosen per task (a schema change and a syntax fix need different defaults).

**Limitations (stated).** Small samples from one research organization; short blocks may understate context-recovery costs; no systematic code review required, so verification accuracy not measured; package evaluated as a whole.

## Key quotes
- "Working with three AI coding sessions at once was the most common setup, reported by 8 of 14 participants." (§3.5.1)
- "Knowing when to intervene does not necessarily mean knowing how to intervene." (§7, control and intervention)
- "triage cues that separate an agent’s reported finish from the developer’s acceptance" (§10)
- "making parallel work easier to coordinate and monitor does not, by itself, make agent work easier to verify or to intervene on." (§1)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: collisions are a design problem (S-084, S-059) | Isolation by file/worktree is a core practice; misjudged overlap costs more than sequential work | ✅ confirmed (qualitative) |
| I-009: a single "Needs you" channel reduces attention cost | A centralized view with needs-attention cues raised throughput and lowered tracking effort and context switching | ✅ confirmed (lab study) |

## Relevance to our framework
Directly answers the coordinator's "what does an engineer need *during* attended work" question: centralized live status, four intervention cues, layered summaries for catch-up, and a one-click path back to the session and its evidence.
- **(a) Pattern:** *PILOT*: plan with explicit file/dependency boundaries; one primary plus secondaries; isolate per worktree; log per task to a durable file; one centralized status view; triage on completion / question / error / unexpected delay; keep "agent says done" distinct from "human accepted".
- **(b) Lightest adoption:** we do not build a cockpit (*doors, not a harness*). The vendor CLIs already provide live status (e.g. Claude Code agent view, S-589). The factory adds only what crosses sessions: (1) each `factory start` item records its worktree, branch and a per-item progress file; (2) the item's state in the tracker distinguishes `agent-done` from `accepted` (the PR + gates already do this); (3) the "Needs you" queue lists the person's own items needing input or review. Typical concurrency to plan for: about three per person.
- **(c) Values:** serves *protect human attention* (8) and *doors, not a harness* (2). The null result on control warns against over-abstracting: every status line must link back to the run's evidence (value 8's "evidence from an executed run").
