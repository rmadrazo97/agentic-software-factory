# When Agents Fail: Model or Harness—Who's to Blame?

> **Source record**
> - **ID:** S-102
> - **Author / org:** Shao Zhang, Hangfan Zhang, Yuanyuan Shi, Hao Li, Min-Le Su, Kangcong Li, Jingping Wang, Chunjiang Mu (Shanghai Artificial Intelligence Laboratory)
> - **Type:** paper (arXiv preprint, "under review")
> - **Date:** 2026-10-23 (arXiv:2610.32483v1)
> - **URL:** https://arxiv.org/abs/2610.32483 (HTML version https://arxiv.org/html/2610.32483 used)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: abstract, introduction, setup (§5), main results summary, conclusion and parts of the results tables read from the HTML; appendices (per-benchmark details, token loads) skimmed only.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only; the paper is CC BY 4.0, so quotes are unrestricted (kept short anyway)

## Summary
A controlled third-party comparison of four general-purpose agent harnesses — **OpenCode, Codex CLI, Pi CLI and LangChain's DeepAgents** — crossed with four open-weight models (DeepSeek V4 Flash Preview, MiniMax M3, Kimi K2.7, Qwen3.6-35B-A3B) on six benchmarks (SWE-bench-45, Terminal-Bench 2, VitaBench, LOCA-Bench, ClawMark, AgentSkillOS), plus two fixed native systems (GPT-5.5 xhigh with Codex CLI; DeepSeek V4 Pro with DeepSeek's harness): 111 settings and 52,168 trajectories. Harness rankings **depend on the model and the task**; similar scores can hide very different execution profiles (clean completion vs crashes vs token burn). On the shared panel, **OpenCode ranks first in cross-model performance**. Claude Code and goose were not evaluated.

## Detailed notes

### Method
- Each harness keeps its native execution loop; a common agent adapter runs matched tasks under controlled conditions; the unit compared is the complete model–harness pair.
- Five measures: Valid Completion Rate (VCR, finishing normally with an evaluable result regardless of correctness); Model–Harness Fit; Cross-Model Fit (a harness's suitability across models); Interaction Residuals (pair-specific strengths/weaknesses); Token Load (tokens including failed attempts).
- Cross-benchmark summaries use a common three-model, four-harness panel (35,472 scheduled attempts, 72 configurations); one model lacked multimodal support for some benchmarks.

### Findings
- Rankings vary across models and benchmarks in both task score and operational validity; for one model, different harnesses can win on different dimensions.
- Examples from Table 2 (scores 0–100, Mean-of-4): with MiniMax M3, OpenCode leads SWE-bench-45 (62.78 vs 30.56 for Codex CLI and 31.11 for DeepAgents) and Terminal-Bench 2 (39.61), while Codex CLI leads LOCA-Bench by a wide margin (87.00 vs 21.00 for OpenCode). With Kimi K2.7, Pi CLI has the best Terminal-Bench 2 mean (43.82) and Codex CLI again leads LOCA-Bench (54.00). With DeepSeek V4 Flash Preview, the four harnesses sit within about 5 points of each other on SWE-bench-45.
- The lightest harness (token use) changes across configurations; low token use can mean premature termination, high use can mean repeated failed actions.
- Cross-Model Fit identifies OpenCode as a stable aggregate leader on the evaluated panel, but intermediate ranks depend on the chosen models and benchmarks.
- Recommendations: evaluate model–harness pairs, not components; train "harness-use" as a transferable model capability; adapt harness observation, recovery and resource-control policies to model and task.

## Key quotes
1. "Harness rankings vary across models and benchmarks; task performance and valid completion can favor different pairings" (Abstract)
2. "OpenCode ranks first in cross-model performance" (Abstract)
3. "interpreting agent failures requires examining both components and their particular pairing" (§7 Conclusion)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0002: model routing across vendors becomes possible and "is benchmarked with private replay suites" | Supports the premise: performance depends on the specific model–harness pair, so a vendor-neutral factory must benchmark pairs, not models alone | ✅ consistent (supports, does not test our suites) |

## Relevance to our framework
- **Company size:** applies to all; most relevant where clients want open-weight or cheaper models (solo founders, cost-sensitive startups).
- **Build vs reuse:** no build implication by itself; it argues that our harness choice is not neutral to model choice, so the harness seam must be swappable and our replay suites must score **pairs**, including valid-completion and token load, not just pass rate.
- **License and neutrality:** CC BY 4.0 paper; independent of the vendors evaluated.
- **Integration pattern:** evidence for picking an open, multi-provider harness (OpenCode led on cross-model fit; Pi and Codex CLI competitive on some pairs) as the default when clients bring non-frontier or open-weight models; keep Claude Code / Codex as native-pair adapters for their own vendors' models. Caveat: preprint, open-weight models only, Claude Code and goose absent.
