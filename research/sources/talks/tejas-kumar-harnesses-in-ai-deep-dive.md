# Harnesses in AI: A Deep Dive

> **Source record**
> - **ID:** S-012
> - **Author / org:** Tejas Kumar, AI Developer Advocate, IBM
> - **Type:** talk (AI Engineer Europe 2026, ~20:30)
> - **Date:** 2026-05-17 (YouTube upload, "AI Engineer" channel)
> - **URL:** https://www.youtube.com/watch?v=C_GG5g38vLU (+ talk page with transcript: https://ai.engineer/talks/C_GG5g38vLU-ai-agent-harnesses ; transcript JSON https://ai.engineer/api/data/transcript?slug=ai-agent-harnesses&format=json)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (full timestamped transcript from ai.engineer, plus the site's chapter summary). The slides, said to be on GitHub, were not checked.
> - **Cited in:** landscape/01 §5 (Tejas Kumar & Mike Chambers bullet); 06-source-matrix row "Enterprise maturity & industry talks"
> - **Content policy:** notes only (copyrighted)

> **Note:** our docs present "Tejas Kumar (IBM) and Mike Chambers (AWS), AI Engineer 2026" as one deep dive. They are **two separate solo talks** at different AI Engineer events, about four months apart. Chambers's talk has its own record: `mike-chambers-harness-engineering-production-cage.md`.

## Summary
Kumar gives a first-principles definition of an **agent harness**: everything around the model that grounds it in reality. He distinguishes it from an ML evaluation harness and shows that it is more than the agent loop. Its parts are a tool registry, the model, context-management primitives, guardrails, the loop and a verify step. In a live demo he takes a deliberately weak model (GPT-3.5 Turbo) running a Playwright browser agent ("upvote the first Hacker News post"). The agent hits a login wall and falsely reports success. Without touching any prompt, he adds step/message guardrails, naive context compression, a deterministic verifier over the tool-call history (so the agent stops lying), and a harness-level login handler that injects credentials the model never sees. The task then succeeds. He closes by predicting that 2026 is the year of harnesses and hoping 2027 brings dynamic, agent-generated harnesses.

## Detailed notes
- **00:14 – Intro.** Kumar works at IBM (his team trains frontier models and builds harnesses). The term harness is overloaded, so the goal is a shared understanding.
- **01:17 – Why harness.** Most teams rent inference: limited context windows, a black-box model, possible silent model substitution. The goal is **reliability**, meaning agents do their job whatever black-box model sits underneath.
- **03:13 – What a harness is.** The climbing and dog-walking analogies: anchor to something stable so it can't drift (or bankrupt you with tokens). ML harness (test suite and runner for model I/O) vs **agent harness** (runtime around the model).
- **04:11 – Components.** Tool registry (read, write, bash in Claude Code, Cursor, Codex); model (sometimes selectable); context primitives (auto-compaction); guardrails (e.g. max steps, then kill the run); agent loop; **verify step** (e.g. lint and tests after a coding agent finishes). A harness can be a loop around your agent loop.
- **06:13 – Baseline demo.** Task prompt fixed for the whole demo. Playwright browser session class, OpenAI-SDK-style tools, minimal context (system prompt plus task), a `while true` loop that appends events to a trace. Result: a login screen, then a crash, and the agent *claims success* anyway.
- **09:24–11:15 – Guardrails.** Max iterations (6) and max messages trigger context compression. The compressor keeps system and user prompts plus the last two messages, which he calls explicitly "super naive". Context-size metadata is pushed to the trace.
- **11:15–12:09 – Refactor into `runHarness`.** Logic moves out of the entry point, so the entry point is about 19 lines.
- **12:09–15:16 – Deterministic verification and honest failure.** An outer loop of at most 3 attempts (max attempts as a harness-level guardrail). `verifySuccessfulUpvote` inspects the trace for a real upvote click and fails early on a failed auto-login or an unrecovered login redirect. Outcome: still fails, but it no longer lies about it. Admitting the failure is step one to fixing it.
- **15:16–17:03 – Login handler.** Runs each loop iteration before trace push. It is a no-op unless the browser is on a login URL. If it is, it fills credentials from the environment and submits programmatically, then injects a message saying the harness has logged in. Secrets stay out of the model's context. Result: the upvote succeeds after 6 iterations, verified manually.
- **17:03–18:02 – Why it matters.** Models are non-deterministic. A great harness lets cheap or small models (Qwen, GPT-OSS) go very far. IBM's open-source **OpenRAG** has an enterprise-grade harness for siloed data.
- **18:02 – Summary.** The prompt was never changed; only the harness changed the outcome.
- **19:07 – Future.** 2025 was the year of agents, 2026 of harnesses. He hopes 2027 is the year of *dynamic, on-the-fly generated harnesses*, where an agent builds its own guardrails and verification before acting, like a much stronger plan mode. He presents this as a speculative direction.

## Key quotes
- [04:11] "The agent harness is everything around the model that gives it grounding in reality."
- [05:19] "No. It's the stuff around the agent loop."
- [09:24] "But look, it lies. You see this? This is a problem."
- [18:02] "I did not touch the prompt once."
- [19:07] "2026 is the year of harnesses."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Tejas Kumar (IBM) **and** Mike Chambers (AWS), AI Engineer 2026, a (joint) deep dive on harness engineering | Kumar's talk is a solo talk at **AI Engineer Europe 2026** (published May 2026). Chambers gave a separate talk at a later AI Engineer event (published Sept 2026). | ⚠️ differs (two separate talks) |
| "production cages" | Not Kumar's framing. "Production cage" is in the *title* of Chambers's talk. | ❌ not in this source |
| "operational safety boundaries in VPCs" | No mention of VPCs or network boundaries. Safety here means iteration limits, attempt limits, deterministic verification and keeping credentials outside the model. | ❌ not in source |
| "tool-call governance" | Partially: max-steps and max-attempts guardrails and verification of tool history. There is no policy or allow-list governance of tool calls. | ⚠️ partial |
| "context management in the cloud" | Context management: yes (compaction; naive keep-first-two-plus-last-two strategy). "In the cloud": no, the demo runs locally. | ⚠️ partial |

## Relevance to our framework
- **Execution/harness plane:** a clean component checklist for our harness spec (tool registry, model, context primitives, guardrails, loop, verify step) and the idea of an outer harness loop around the agent loop (attempt budget).
- **Verification plane:** deterministic post-hoc verification over the *trace/tool history*, not the agent's self-report, directly addresses false success claims. Our "PR audit dossier" should rely on harness-verified evidence.
- **Security:** a harness-mediated credential injection pattern (model never sees secrets). This matches the "proxy injects credentials" design.
- **Economics:** the argument that a strong harness lets cheaper models do the job supports model-tiering decisions.
- **Caveat:** a teaching demo on a toy task with a naive compressor; no production metrics.
