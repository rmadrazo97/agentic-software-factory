# Quantifying infrastructure noise in agentic coding evals

> **Source record**
> - **ID:** S-391
> - **Author / org:** Gian Segato (Anthropic Engineering); acknowledges Nicholas Carlini, Jeremy Hadfield, Mike Merrill, Alex Shaw
> - **Type:** article
> - **Date:** 2026-02-05
> - **URL:** https://www.anthropic.com/engineering/infrastructure-noise (also served at https://www.anthropic.com/research/infrastructure-noise)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (read through a fetch tool that returned detailed notes, numbers and short verbatim quotes, not the raw article)
> - **Cited in:** —
> - **Agenda:** Q21
> - **Content policy:** notes only (copyrighted)

## Summary
Holding model, harness and task set fixed, Anthropic varied only the container resources on Terminal-Bench 2.0 and moved the score by 6 percentage points (p < 0.01). Up to about 3x the per-task resource spec, extra headroom mainly removes infrastructure failures (error rate 5.8% to 2.1%) without a significant score change; above that it changes what is measured, by letting agents use resource-heavy strategies. SWE-bench showed the same direction but smaller (1.54 points from 1x to 5x RAM). The advice: treat resource configuration as a first-class experimental variable and distrust leaderboard gaps under 3 points unless configurations are documented and matched. For Q21 this means the "pair" being scored is really model + harness + runtime environment.

## Detailed notes

### Trigger
- Internal Terminal-Bench scores did not match the public leaderboard, and up to 6% of tasks failed on pod errors unrelated to the task.
- Cause: their Kubernetes setup made the per-task spec both the guaranteed floor and the hard kill ceiling; the leaderboard's sandbox provider tolerated temporary overallocation.

### Experiment
- Six resource configurations from strict 1x to uncapped on GKE; same Claude model, same harness, same tasks.
- Infra error rate: 5.8% (1x), 2.1% (3x), 0.5% (uncapped).
- 1x to 3x: errors down significantly (p < 0.001), success within noise (p = 0.40); most crashing tasks would have failed anyway.
- 3x to uncapped: errors down another 1.6 points, success up about 4 points; total +6 points over 1x (p < 0.01).
- Headroom rewards heavy approaches (big dependencies, expensive subprocesses, memory-hungry test suites); e.g. `bn-fit-modify` succeeds by installing the full Python data stack only when memory allows; `rstan-to-pystan` and `compile-compcert` gained most.
- Models differ in default strategy (some go lean, from scratch), so the resource setting decides which model's style wins: the effect replicated across several Anthropic models with varying magnitude; non-Claude models not rigorously tested.
- SWE-bench crossover: 227 problems x 10 samples; monotonic rise with RAM, only 1.54 points at 5x.
- Time limits and (anecdotally) time of day also moved pass rates.

### Recommendations
- Benchmark maintainers: specify a guaranteed allocation and a separate kill threshold per task; calibrate so floor and ceiling scores fall within noise (3x worked for Terminal-Bench); publish the enforcement method; run at multiple times and days.
- Labs: document and control resource config like prompt format or temperature.
- Leaderboard readers: be sceptical of gaps below 3 points until configurations match; binomial CIs alone already span 1 to 2 points; moderate configs spread just under 2 points, extremes 6.

## Key quotes
1. "Two agents with different resource budgets and time limits aren't taking the same test."
2. "Tight limits inadvertently reward very efficient strategies"
3. "A few-point lead might signal a real capability gap—or it might just be a bigger VM."
4. "A single exact spec sets the guaranteed allocation equal to the kill threshold, leaving zero margin"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q21: score model + harness pairs | Even with model and harness fixed, sandbox resources move scores by up to 6 points; the environment is part of the scored system | ✅ confirmed and extended |
| (implicit) public leaderboard ranks transfer to our setup | Small gaps (< 3 points) are not trustworthy unless the configuration matches | ⚠️ differs: public ranks are weak evidence for our runners |

## Relevance to our framework
- **Score the full runner profile:** model ID + harness version + sandbox resource limits + time limit. A candidate must be evaluated in the same sandbox class it will run in for the client.
- **Separate infra failures from task failures** in eval reports (OOM, pod killed, timeout) so an upgrade decision is not driven by infrastructure flakiness.
- **Decision threshold:** do not switch pairs on a gain of a couple of points from a small replay set; require a clear margin or a cost/latency win at equal quality, and repeat runs.
- **Sandbox sizing:** give the runtime a floor and a separate, higher kill ceiling (about 3x worked here) to cut infra noise without changing what is measured.
- **Light for solo/SMB:** run the old and new pair on the same machine type with the same limits; log infra errors separately; ignore public leaderboard deltas below 3 points.
