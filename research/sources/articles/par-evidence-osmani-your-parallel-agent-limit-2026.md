# Your parallel Agent limit

> **Source record**
> - **ID:** S-565
> - **Author / org:** Addy Osmani (addyosmani.com; at the time of retrieval, Member of Technical Staff at Anthropic working on Claude Code, previously Google)
> - **Type:** article (folder: `articles/`)
> - **Date:** 2026-04-07
> - **URL:** https://addyosmani.com/blog/cognitive-parallel-agents/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
Osmani argues that the conversation about parallel agents counts throughput and ignores what it costs the human. Running four sessions is not four times one session: the person holds four mental models, four trust calibrations and a constant "background vigilance" about what might be silently going wrong. Context-switch recovery, judgment calls that cannot be batched, and per-thread trust calibration do not parallelize, so supervision scales but understanding does not. His own ceiling is **three to four threads** depending on complexity, and he now time-boxes sessions, sizes each thread to be reviewable in about 30 minutes, and reduces scope before reducing count.

## Detailed notes
**The cost.** Cites Simon Willison (in a conversation with Lenny Rachitsky): four agents in parallel and you are wiped out by 11am. Names an "ambient anxiety tax": vigilance about threads not checked for twenty minutes. Comprehension debt (his earlier concept) compounds across threads.

**Where the load lives.**
- *Context switching:* the cost is in recovery (reloading where a task started, what approach was chosen, what earlier decisions constrain), and with four threads recoveries never complete before the next switch.
- *Judgment calls:* parallel agents create a continuous stream of interrupting decisions (does this match architecture principles; redirect or not; is this error drift) that "can't queue up like email".
- *Trust calibration:* each thread has its own implicit trust level that decays when unwatched; losing track means re-reading everything.

**Why it does not scale linearly.** The agent generates; the human still evaluates, decides, trusts and integrates, all single-threaded. "You can supervise more agents than you can deeply understand", and supervision without understanding is where comprehension debt lives.

**Finding your ceiling.** Usually found by overshooting: by noon you are "just accepting output", which feels like productivity. The ceiling varies with: complexity per thread (scope matters more than count); quality of the upfront brief (crisp acceptance criteria make a thread self-contained); session length (open-ended threads hold open loops); and the person's day (sleep, meetings).

**What he changed.**
- Time-box sessions; define duration before spawning; size each thread to resolve within it with output reviewable in about 30 minutes; otherwise split the task or drop a thread.
- Three focused, well-reviewed threads beat six half-supervised ones for code he would merge without a second pass. His typical ceiling: three to four.

**Calibration advice.** Start one thread below what feels right; watch review quality, not agent count (when confidence in what you accept drops, you hit the ceiling); treat the anxiety of not knowing a thread's state as a signal; reduce scope per thread before reducing count.

## Key quotes
- "More agents running doesn’t mean more of you available." (opening)
- "You can supervise more agents than you can deeply understand." (Why adding agents doesn't scale linearly)
- "My ceiling for a typical session is somewhere around three to four threads depending on complexity." (What I've actually changed)
- "Watch your review quality, not your agent count." (How to calibrate)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-072 (Yegge): sustained agent-driven work only in short bursts (3–4 hours a day) | Independent practitioner reports exhaustion by late morning with four agents and recommends time-boxed sessions | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** *a personal WIP limit of about three threads, set by review quality, with time-boxed sessions and per-thread scope sized for a ~30-minute review*. The limit is per person and per day, not a tool setting.
- **(b) Lightest adoption:** no enforced limit in lane C (we do not police a person's own CLI). Instead (1) the brief template gains "acceptance criteria" and "expected review time" so a thread is self-contained, and (2) the person's own queue shows how many of *their* `session` PRs are open and unreviewed, the same count F-003 uses as the autonomous-lane WIP limit. A soft warning at a default of 3 open, unreviewed own PRs (ours, tunable) is the lightest nudge.
- **(c) Values:** serves *protect human attention* (8). A hard cap on a person's own sessions would strain *doors, not a harness* (2) and *everyone builds* (7), so the nudge stays advisory.
