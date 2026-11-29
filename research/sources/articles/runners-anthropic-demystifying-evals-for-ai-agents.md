# Demystifying evals for AI agents

> **Source record**
> - **ID:** S-390
> - **Author / org:** Mikaela Grace, Jeremy Hadfield, Rodrigo Olivares, Jiri De Jonghe (Anthropic Engineering)
> - **Type:** article
> - **Date:** 2026-01-09
> - **URL:** https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (read through a fetch tool that returned detailed structured notes and short verbatim quotes, not the raw article)
> - **Cited in:** —
> - **Agenda:** Q21
> - **Content policy:** notes only (copyrighted)

## Summary
Anthropic's practical guide to agent evals. Its key move for Q21 is that "the agent" being evaluated is the **model and the harness together**: a restrictive scaffold can make a capable model look weak, so scores belong to the pair. It separates capability evals (low pass rates, room to climb) from regression evals (near 100%, catch drift), recommends starting with 20 to 50 tasks drawn from real failures, grading outcomes rather than paths, isolating trial environments, and reading transcripts. It notes that teams with evals can test and adopt a new model in days rather than weeks, and reports how Claude Code, Descript and Bolt built their eval suites.

## Detailed notes

### Vocabulary
- Task (one test with inputs and success criteria), trial (one attempt; run several because outputs vary), grader (scoring logic, possibly several per task), transcript/trajectory (full record of a trial), outcome (final environment state, e.g. whether the reservation exists, not whether the agent said so).
- **Evaluation harness** (runs tasks, records, grades, aggregates) vs **agent harness / scaffold** (lets a model act: processes inputs, orchestrates tools, returns results).

### Model + harness as the unit
- Evaluating an agent means evaluating harness and model as one system. The article cites a case where a restrictive scaffold plus grading bugs produced a low score that rose sharply once both were fixed.

### Graders
- Code-based (fast, objective, brittle), model-based (flexible, needs calibration against humans), human (gold standard, slow). Weighted, binary or hybrid scoring; partial credit for multi-part tasks.

### Capability vs regression evals
- Capability evals start low; regression evals should sit near 100%. Capability tasks that saturate "graduate" into the regression suite.

### Roadmap
1. Start early with roughly 20 to 50 tasks from real failures; small samples suffice when effects are large.
2. Seed from manual checks and user-reported failures.
3. Unambiguous tasks with reference solutions; 0% across many trials often means a broken task.
4. Balanced sets (should-do and should-not-do cases), e.g. web search over- and under-triggering.
5. Stable, isolated environments; shared state caused correlated failures and inflated scores (an agent read git history from earlier trials).
6. Grade outcomes, not step order.
7. Calibrate LLM judges against experts; one judge per dimension; allow "Unknown".
8. Design graders so passing requires solving the real problem.
9. Read transcripts to confirm failures are fair.
10. Watch saturation (SWE-bench Verified went from about 30% to above 80%).
11. Treat evals as living artifacts; product people and domain experts can contribute tasks by PR.

### pass@k vs pass^k
- pass@k: at least one success in k tries (fine when you can sample and pick). pass^k: all k succeed (needed for consistency); 75% per trial gives about 42% pass^3.

### In practice
- Claude Code: fast feedback first, then narrow evals (concision, file edits), then complex behaviours (over-engineering), combined with production monitoring, A/B tests and user research.
- Descript: three dimensions ("don't break things, do what I asked, do it well"); moved from manual grading to calibrated LLM graders; separate quality and regression suites.
- Bolt: built its eval system in about three months after the agent was already in wide use; static analysis, browser-agent app testing, LLM judges.
- Model adoption: teams with evals can test a new model in days rather than weeks, learn its strengths, tune prompts and upgrade quickly (general claim, not tied to a named team).
- Evals are one layer of a "Swiss cheese" stack with production monitoring, A/B tests, user feedback, transcript review and human studies.

## Key quotes
1. "Evals make problems and behavioral changes visible before they affect users" (intro)
2. "20-50 simple tasks drawn from real failures is a great start." (roadmap)
3. "it's often better to grade what the agent produced, not the path it took." (grading)
4. "You won't know if your graders are working well unless you read the transcripts and grades from many trials." (reading transcripts)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q21 framing: score model + harness pairs, not models alone | Agent evals evaluate harness and model together; scaffold limits can make a capable model look weak | ✅ confirmed |
| Q21: evaluate candidates on your own work | Start from 20 to 50 tasks from real failures and user reports; evals let teams adopt new models in days | ✅ confirmed |

## Relevance to our framework
- **Two suites per client:** a near-100% regression suite (replayed past tasks that must keep passing) and a small capability suite (tasks the current pair still fails). An upgrade candidate must hold the first and ideally lift the second.
- **Unit of evaluation = runner profile** (model ID + harness version + config), consistent with S-388 pinning.
- **Isolation matters for fair comparison:** each trial in a fresh sandbox (our runtime design), no shared git history between trials.
- **Report pass^k for unattended lanes:** an overnight lane needs consistency, so compare pairs on pass^3, not best-of-k.
- **Light for solo/SMB:** 20 to 50 replayed tasks with outcome graders (tests pass, diff accepted) plus reading a handful of transcripts is a complete first upgrade gate.
