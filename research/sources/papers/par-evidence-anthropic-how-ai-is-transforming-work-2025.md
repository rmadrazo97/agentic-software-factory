# How AI is transforming work at Anthropic

> **Source record**
> - **ID:** S-570
> - **Author / org:** Anthropic (research team; survey, interviews and Claude Code usage analysis)
> - **Type:** paper / research report (folder: `papers/`)
> - **Date:** 2025-12-02
> - **URL:** https://www.anthropic.com/research/how-ai-is-transforming-work-at-anthropic
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (figures read only through their captions)
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
In August 2025 Anthropic surveyed 132 of its engineers and researchers, interviewed 53, and analysed internal Claude Code transcripts. Self-reported Claude use rose from 28% to 59% of daily work in a year and the self-reported productivity boost from +20% to +50%; 27% of Claude-assisted work would not have been done otherwise. Yet **more than half say they can "fully delegate" only 0 to 20% of their work**: use is constant but supervised. Transcripts show agents running longer between human inputs (max consecutive tool calls 9.8 to 21.2; human turns per transcript 6.2 to 4.1 over six months). Engineers describe becoming "managers of AI agents", some "constantly" running a few instances, and a "paradox of supervision": supervising Claude needs the very skills that delegation lets atrophy. This is distinct from S-065 (Anthropic's later employment study), and is the earlier, survey-based snapshot.

## Detailed notes
**Survey (n=132).** Most common uses: debugging (55% daily), code understanding (42% daily), new features (37% daily). Use of Claude in daily work 28% to 59% over 12 months; productivity boost +20% to +50% (self-reported; roughly corroborated by a 67% rise in merged PRs per engineer per day when Claude Code was adopted internally). Productivity shows as slightly less time per task and much more output volume. 27% of assisted work would not have happened otherwise (papercuts, nice-to-have tools, exploration). 44% of assisted work is work people would not have enjoyed doing.

**Delegation.** Over half can fully delegate only 0 to 20%; respondents interpret "fully delegate" variously (no verification vs light oversight). People delegate tasks that are outside their context but low complexity, easily verifiable, well-defined, or boring; they keep design and "taste" work. One researcher runs many Claude instances simultaneously exploring different approaches ("having a million horses").

**Role shift.** Engineers increasingly see themselves as managers of AI agents; some constantly have a few instances running; one estimates their work shifted 70%+ to reviewing/revising code; another sees "taking accountability for the work of 1, 5, or 100 Claudes" as their future role. Skills broaden (backend engineers building UIs) while deeper skills may atrophy; the "paradox of supervision". Claude becomes the first stop for questions that used to go to colleagues (80 to 90% of one person's questions), reducing mentorship moments.

**Usage data (Feb vs Aug 2025).** Task complexity up; max consecutive tool calls per transcript 9.8 to 21.2 (+116%); human turns per transcript 6.2 to 4.1 (-33%); feature implementation 14.3% to 36.9% of transcripts; design/planning 1.0% to 9.9%; 8.6% of tasks are "papercut" fixes.

**Limitations (stated).** Convenience and purposive sampling; not anonymous (social desirability bias); recall bias for "12 months ago"; productivity is hard to measure and self-reports should be read with the usage data; transcripts sampled proportionately so only relative shifts are measurable.

## Key quotes
- "more than half said they can “fully delegate” only between 0-20% of their work to Claude." (How much work can be fully delegated)
- "constantly have at least a few [Claude] instances running" (interviewee, Role shift)
- "taking accountability for the work of 1, 5, or 100 Claudes" (interviewee, Role shift)
- "supervising Claude requires the very coding skills that may atrophy from AI overuse." (Skill transformations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-065 / F-003: engineers become managers of agents; human attention is the bottleneck | Same direction, earlier data: constant but supervised use; 0–20% fully delegable; role shift to reviewing | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** *delegate what is easily verifiable and low-context-cost; keep design and taste*. Agents now run ~20 actions between human inputs, so the human's job in attended work is fewer, higher-stakes interventions; and *keep people hands-on enough to supervise*.
- **(b) Lightest adoption:** the item's brief can carry a one-line "how will this be verified?" field (already implied by "evidence from an executed run"); items without a cheap verification path stay in the person's primary, attended session rather than being fanned out. For the supervision paradox, keep some items deliberately in the human's hands (a contributor-tier or learning-mode setting already exists in F-005).
- **(c) Values:** serves *protect human attention* (8) and *everyone builds* (7: learning modes). Self-reported numbers from a vendor's own staff: do not quote them as productivity evidence for clients (consistent with F-002's caution on secondary claims).
