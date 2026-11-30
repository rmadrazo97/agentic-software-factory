# The Cost of Interrupted Work: More Speed and Stress

> **Source record**
> - **ID:** S-575
> - **Author / org:** Gloria Mark (UC Irvine), Daniela Gudith and Ulrich Klocke (Humboldt University Berlin)
> - **Type:** paper (folder: `papers/`), CHI 2008 short paper, DOI 10.1145/1357054.1357072
> - **Date:** 2008 (CHI 2008, April 2008)
> - **URL:** https://www.ics.uci.edu/~gmark/chi08-mark.pdf
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (4 pages)
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
A classic lab experiment (48 participants answering 12 emails per condition) on what interruptions cost. Interruptions every two minutes, whether on the same topic as the task or a different one, made people finish **faster** with no more errors, but they wrote shorter messages and reported significantly **more stress, frustration, time pressure and effort**. The authors' reading: people compensate for expected interruptions by working faster, at a price. It predates coding agents, but it is the standard citation behind "interruptions are expensive" and it adds a nuance the agent debate misses: the cost of a constantly interrupted, agent-supervising day may show up as stress and shallower work rather than as slower output.

## Detailed notes
- **Design.** 3 × 2: interruption context within subjects (none, same-context, different-context), medium between subjects (phone vs instant message). Task: answer 12 emails as an HR manager as quickly, correctly and politely as possible. Interruptions every two minutes, to be answered immediately. Measures: time on task excluding interruption time, errors, politeness, words per email, a modified NASA-TLX plus stress, personality (openness; need for personal structure).
- **Time.** Task time was longest in the uninterrupted baseline; same- and different-context interruptions did not differ. Medium (phone vs IM) made no difference.
- **Quality.** No difference in errors or politeness; emails were longest with no interruptions (people wrote less when interrupted).
- **Workload.** Overall workload highest with different-context interruptions; stress, frustration, time pressure and effort all significantly higher in both interrupted conditions than baseline (stress about 6.9 baseline vs about 9.1 to 9.5 interrupted on a 20-point scale).
- **Individuals.** Higher openness to experience and higher need for personal structure predicted faster completion of interrupted work.
- **Interpretation.** Context of the interruption does not matter; any interruption changes the work pattern. People adopt a faster, more stressful mode; the extra reorientation time may be hidden by that speed-up. Caveats: lab setting, students, email task.

## Key quotes
- "people completed interrupted tasks in less time with no difference in quality." (Abstract)
- "people compensate for interruptions by working faster, but this comes at a price: experiencing more stress, higher frustration, time pressure and effort." (Abstract)
- "interrupted work may be done faster, but at a price." (Discussion)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Practitioner claim (S-563, S-565): context switching is very expensive | In this lab task the cost appeared as stress, effort and shorter output, not as lost time or more errors | ⚠️ nuance: "expensive" means human strain and shallower work more than measurable slowdown |

## Relevance to our framework
- **(a) Pattern:** *batch interruptions into chosen windows*; measure the human cost of supervising agents as strain and review depth, not only as time.
- **(b) Lightest adoption:** keeps the existing I-009 "Needs you with review windows" choice; for lane C the default is that agent questions wait in the person's queue (pull), consistent with S-563. No metric is added; if the client wants one, the delivery heartbeat's existing review-time and reopen numbers already catch "faster but shallower".
- **(c) Values:** serves *protect human attention* (8). Old, lab-based and not about developers: use only as background, never as a number in a client document.
