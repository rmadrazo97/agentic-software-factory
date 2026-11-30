# Upgrading the model inside an agent product: "Not all model upgrades are upgrades" (Microsoft for Developers) + "Rebuilding Devin for Claude Sonnet 4.5: Lessons and Challenges" (Cognition)

> **Source record**
> - **ID:** S-393
> - **Author / org:** Waldek Mastykarz, Principal Developer Advocate, Microsoft; The Cognition Team
> - **Type:** article (two practitioner posts)
> - **Date:** 2026-07-06 (Microsoft); 2025-09-29 (Cognition)
> - **URL:** https://developer.microsoft.com/blog/not-all-model-upgrades-are-upgrades/ · https://cognition.com/blog/devin-sonnet-4-5-lessons-and-challenges (old cognition.ai URL redirects)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (both read through a fetch tool that returned structured notes, numbers and short verbatim quotes, not the raw posts)
> - **Cited in:** —
> - **Agenda:** Q21
> - **Content policy:** notes only (copyrighted)

## Summary
Two practitioner accounts that an upgrade is a hypothesis to test on your own workload, and sometimes a harness change rather than a config flip. Microsoft compared Claude Sonnet 4.6 and Claude Sonnet 5 inside the same harness (GitHub Copilot Chat in VS Code) on 15 of its own scenarios, 5 runs each: the newer, cheaper-per-token model tied on completion and lost on quality for architecture work, won on instruction-following for code upgrades, and used about 10 to 12x more tokens, making one task class 3.7x more expensive per run. Cognition did not swap Sonnet 4.5 into Devin; it rebuilt parts of the harness (prompt reminders, context budgeting, keeping its own memory and compaction) because the model behaved differently (context-window awareness, self-written notes, parallel tool calls), then reported internal eval gains and kept the old Devin available alongside the new one.

## Detailed notes

### Microsoft: Not all model upgrades are upgrades
- Harness fixed: GitHub Copilot Chat in VS Code. Models: Sonnet 4.6 vs Sonnet 5 (33% lower per-token price).
- Tasks: 12 Azure architecture scenarios grounded in Microsoft Learn docs (120 runs) and 3 SharePoint Framework upgrade scenarios (30 runs); 5 runs per model per scenario, 150 runs total, on an internal eval platform.
- Scoring: binary criteria, a "Select" gate (did it attempt the right task) plus quality dimensions judged by a calibrated LLM; cost from real per-turn token data at Copilot's published rates.
- Architecture: completion 75% vs 75%; idiomatic quality 90% (4.6) vs 78% (5); cost per run $0.54 vs $0.47; Sonnet 5 used about 12x more tokens at the median.
- Code upgrades: completion 60% vs 100%; config correctness 0% for both; cost per run $0.55 vs $2.01 (about 10x tokens). Sonnet 4.6 failed all five runs of one version-pinning task.
- Sonnet 5's token use was highly variable (one run 6.6M tokens, another 16k).
- Neither model completed structural migrations whose steps were missing from the docs: fixing the information gap would help both models more than switching.
- Conclusions: measure on your workload; lower per-token price does not mean lower cost; predictable token use matters for budgeting at scale.

### Cognition: Rebuilding Devin for Claude Sonnet 4.5
- Rebuilt rather than swapped because the model changed how the agent should be structured.
- Context-window awareness: the model summarises early and rushes to finish near its limit; mitigated with reminders at the start and end of the prompt and by enabling the 1M-token beta while capping use at 200k.
- Note-taking: the model writes its own summary files; Cognition tested relying on them instead of its memory and compaction systems, found the notes missed details, and kept its own systems.
- Parallel tool calls and self-written verification scripts: faster sessions but faster context burn; sometimes overly complicated workarounds instead of root-cause fixes.
- Reported internal results: 2x faster, +12% on Junior Developer Evals, planning +18%, end-to-end evals +12%.
- Rollout: the new Devin shipped in "Agent Preview" while the older Devin remained available.

## Key quotes
1. "You won't know which direction your workload goes until you measure it." (Microsoft)
2. "Measure first, upgrade second." (Microsoft)
3. "Neither model can discover what isn't documented." (Microsoft)
4. "Sonnet 4.5 is the first model we've seen that is aware of its own context window" (Cognition)
5. "we had to add reminders both at the beginning and the end of the prompt" (Cognition)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q21: evaluate candidates on the team's own work | Microsoft: 150 runs on its own scenarios showed mixed results the vendor benchmarks would not predict | ✅ confirmed |
| Q21: score model + harness pairs | Cognition: the new model needed harness changes (prompts, context budget, memory) to pay off | ✅ confirmed |
| Q21: shadow then promote | Cognition ran the new version as an opt-in preview next to the old one (a staged rollout, not a described shadow mode) | ⚠️ partial: staged opt-in, not shadow traffic |

## Relevance to our framework
- **Upgrade = candidate runner profile, judged on the client's replay set** on three axes: accepted-task rate, quality score, and cost/tokens per accepted task (with variance). A newer model that wins on quality but multiplies tokens may be right for one lane and wrong for another.
- **Per-lane decisions:** the same candidate can be promoted for one task class (e.g. dependency upgrades) and rejected for another (architecture), so pins should be per lane, not global.
- **Expect harness work:** budget a harness-tuning step (prompt reminders, context caps, memory settings) before judging a new model; compare old pair vs tuned new pair.
- **Staged rollout with fallback:** keep the old profile selectable (opt-in preview, then default), as Cognition did.
- **Check context before blaming the model:** missing docs/skills caused failures for both models; fixing them can beat an upgrade.
- **Light for solo/SMB:** 5 runs x a dozen of the client's own tasks, scored by a simple pass gate plus cost, is enough to make a defensible upgrade decision.
