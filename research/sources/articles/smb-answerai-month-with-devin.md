# Thoughts On A Month With Devin

> **Source record**
> - **ID:** S-543
> - **Author / org:** Hamel Husain, Isaac Flath, Johno Whitaker (Answer.AI)
> - **Type:** article
> - **Date:** 2025-01-08
> - **URL:** https://www.answer.ai/posts/2025-01-08-devin.html
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (including the task appendix)
> - **Cited in:** —
> - **Agenda:** Q13
> - **Content policy:** notes only (copyrighted)

## Summary
A small R&D lab gave an autonomous, Slack-driven coding agent (Devin, late 2024) a month of its own real work on small codebases and side projects: **20 tasks, 3 successes, 14 failures, 3 inconclusive**. Two of the three successes were greenfield (a small planet-tracking app, a Notion-to-Google Sheets integration) and one was a research plan. Every task that **modified an existing project** failed, mostly because the agent did not learn the project's conventions and tooling (nbdev notebooks, a Quarto blog, an internal UI library). The team could not find a pattern that predicted success, and the agent spent days on impossible paths instead of reporting a blocker. It is dated (models and Devin have changed a lot since; S-507 is Devin's own later numbers), but it is one of the few small-team accounts with a per-task tally, and its failure modes match the newer studies.

## Detailed notes
**Setup.** Three Answer.AI staff, about a month, 20+ tasks from their actual work, given mainly through Slack. Tasks grouped as creating new projects, research, analysing existing code, and modifying existing projects.

**Creating new projects.**
- Success: a planet tracker for historical Jupiter/Saturn positions (started from a phone); a Notion → Google Sheets integration.
- Inconclusive: deploying several apps to one Railway instance; the task was likely impossible and the agent spent over a day hallucinating Railway features instead of saying so.
- Failures: synthetic data generation for Braintrust (overly complex; finished with another tool); an AI-notes ↔ Spiral integration ("spaghetti code"); Google Scholar scraping with Playwright (stuck parsing HTML); a minimal HTMX bulk-upload app; a DaisyUI theme matching FrankenUI (large confusing changes).

**Research.** Success: plan for a Discord summariser bot (pseudocode-level but useful). Failures: timestamped transcript summaries (generic); a DaisyUI theme (no effect).

**Analysing existing code.** Inconclusive: security review of a repo under 700 lines (real issues mixed with false positives); SSH key forwarding debug (fixated on one script). Failures: a Quarto blog PR (did not learn conventions); open-ended app review.

**Modifying existing projects (all failed).** Adding an API route to an nbdev app (wrote scripts to edit notebooks instead of editing them); migrating a project to nbdev; integrating MonsterUI; adding a conflict check between user input and database values (hours of agent effort vs about 90 minutes by hand); generating LLM context files for FastHTML examples (wrong format, unneeded dependencies and pytest).

**Failure modes named.** Pursuing impossible solutions for days; overly complex, hard-to-maintain code; technical dead-ends; hallucinated features and misread docs; ignoring project conventions and internal tooling; time lost salvaging. Slack UX and async model praised when it worked.

**Conclusion.** Useful only for tasks "so small and well-defined" that the person could do them faster; developer-driven, steerable tools (Cursor) avoided most problems. Hype and valuations predict real utility poorly; detailed reports of shipped work are better evidence.

## Key quotes
1. "Out of 20 tasks, we had 14 failures, 3 successes (including our 2 initial ones), and 3 inconclusive results." (Results)
2. "we couldn't discern any pattern to predict which tasks would work." (Results)
3. "Tasks it can do are those that are so small and well-defined that I may as well do them myself, faster, my way." (Johno Whitaker)
4. "Devin would spend days pursuing impossible solutions rather than recognizing fundamental blockers." (Conclusion)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-507 (Devin's 2025 review): 67% of Devin PRs merged | A small team's real tasks in early 2025: 3 of 20 succeeded; both are probably true for different task mixes and dates | ⚠️ task mix and date dominate any headline rate |
| F-003: full autonomy is fragile (S-078) | Same direction: autonomy became a liability without a stop on impossible paths | ✅ consistent |
| Onboarding §1: ambiguity is asked, never guessed | The agent guessed (hallucinated platform features) for over a day rather than asking | ✅ supports the rule |

## Relevance to our framework
- **(a) Pattern:** in small, idiosyncratic codebases the failure is **conventions and tooling**, not logic: every "modify existing project" task failed. Context (`AGENTS.md`, the `conventions` and `verify-<app>` skills) is the readiness signal for small repos, and **a hard stop on time/turns with a "blocked" report** turns days of wasted runs into one parked question.
- **(b) Lightest adoption:** already in our design: per-run turn/budget/time caps (*autonomy inside bounds*) and the "Needs you" digest. Add one rule to the run contract: when a cap trips or the agent concludes a requirement is impossible, the run ends with a short "blocked because" note on the work item, never a speculative PR. For Q13, cite this as the floor for unprepared small repos, and S-538/S-539 as the more current rates.
- **(c) Values:** serves *protect human attention* (no salvage work) and *doors, not a harness* (the team preferred steerable, person-driven tools: our lane C keeps them). Strains the "everything autonomous" pitch for Solo/SMB clients: autonomous lanes should start only after onboarding level 2–3 (context merged, build and tests run).
