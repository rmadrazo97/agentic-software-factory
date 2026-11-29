# What is Codemode

> **Source record**
> - **ID:** S-023
> - **Author / org:** Armin Ronacher (Earendil)
> - **Type:** article (personal blog)
> - **Date:** 2026-10-06
> - **URL:** https://lucumr.pocoo.org/2026/10/6/codemode/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (via the blog's Atom feed; code blocks skimmed, not reproduced)
> - **Cited in:** landscape/01 §4 ("Code Mode orchestration and fast classifiers"); deep-dives/economics/roi-and-maintenance-economics.md ("Cloudflare and Armin Ronacher on 'Code Mode'"); deep-dives/observability-and-learning/production-tracing.md (Ronacher row)
> - **Content policy:** notes only (copyrighted)

## Summary
Ronacher explains why Pi 1.0 added MCP support *via Codemode*, after a year of recommending CLIs/scripts over MCP tools in context. Bash composes programs in the execution environment ("hands"), but some operations must be native harness tools ("brain"): reading images, spawning subagents, calling image or classifier models, calling MCP servers. Codemode lets the model write JavaScript that calls the harness's own tools, running in a locked-down sandbox on the harness side (QuickJS in WASM, no network/filesystem/timers), so loops, concurrency and large structured outputs bypass the LLM's context, and state can be stored in the transcript. It is the most detailed primary explanation of the Codemode and classifier claims in his talk.

## Detailed notes
- **Background.** A year earlier he argued "Code Is All You Need" and that MCP needs code. Pi 1.0 adds MCP support through Codemode.
- **What are tools.** Tool definitions become token structures; whether a model calls a tool is an RL outcome. Pi leans on CLI/Bash because composition is easy and models learn file-system semantics. Limitation: Bash only composes *programs*; some things must be harness-native (e.g., `read`/`view_image` so the harness can inject image payloads; subagents).
- **Brains vs. hands.** The harness ("brain") is trusted and runs on one machine; the execution environment ("hands") is where Bash and tools run, often sandboxed (e.g., with Gondolin) while the harness is not. Different filesystems and trust levels.
- **Orchestrating the harness.** Codemode runs on the harness side in its own sandbox: in Pi, QuickJS inside a WASM runtime with no network, no file system, no timers, limited RAM; the only effect is calling more tools. Name credited to Cloudflare. Regular Bash tool calls put only the trailing 2,000 lines into context; via Codemode, larger outputs come back structurally. Agents typically probe 5–10 items, then write a script to process the rest. `store()` stashes state in the transcript for later invocations. Pi caps concurrent tool executions at four with a queue.
- **Examples from real Pi sessions (agent-written code).** Image generation via the internal AI SDK; classifier model **"Jev"** used for mass sentiment analysis of GitHub issues and, in a 30-step loop, to drive a game engine (`tankctl`) for debugging; calling MCP servers with progressive tool search (e.g., Sentry MCP).
- **Modern MCP is a fight.** Some servers (Cloudflare) implement Codemode inside the MCP server, leading to "Codemode in Codemode": double JSON escaping, confusing for smaller models, inner code cannot call outer tools.
- **MCP desires.** Structured content (outputSchema), consistent results regardless of batch size, large binary data support, composable tool search across multiple servers.
- **Future.** Not a reversal of the CLI advice: the MCP ecosystem converged on "code". Open problems: durability of Codemode invocations (ideas from durable workflow engines; maybe Starlark for determinism), images/binary data, small models.

## Key quotes
1. "bash has one fundamental limitation which is that it can only compose programs that run." (What Are Tools)
2. "Codemode runs in the harness, in its own sandbox." (Orchestrating The Harness)
3. "durability with Codemode is trickier" (Future of Codemode)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Code Mode: agent writes and runs JavaScript/Bash to orchestrate tool calls without saturating context | JavaScript (not Bash) runs harness-side to call harness tools; Bash remains the separate execution-environment tool | ⚠️ differs slightly (Codemode is JS; Bash is separate) |
| Ultra-fast classifier models such as "Jeff" | The classifier is spelled **"Jev"** | ⚠️ differs (name) |
| Economics deep-dive: exposing hundreds of tool definitions balloons context; code-execution environment collapses token usage by orders of magnitude | Rationale (keep tools and outputs out of context) confirmed; no quantitative token savings given | ⚠️ differs (no magnitude claimed) |
| Credit to Cloudflare | Cloudflare coined the name; also criticized for Codemode inside MCP servers | ✅ confirmed |

## Relevance to our framework
- **Execution plane / security:** the brain-vs-hands split (trusted harness vs. sandboxed execution environment) and a capability-less JS sandbox for orchestration are directly reusable design patterns.
- **Tooling/MCP strategy:** progressive tool discovery instead of loading all MCP tools into context; requirements list for MCP servers we build (structured output, consistent batching).
- **Cost:** classifier models for high-volume decisions inside agent-written workflows.
- **Open issue to track:** durability of agent-written workflows (snapshotting invocations).
- **Related post (not recorded separately):** "Mario and Earendil" (2026-04-08, https://lucumr.pocoo.org/2026/4/8/mario-and-earendil/) announces that Pi's creator Mario Zechner joined Earendil; useful only to correct the "co-founder of the Pi agent" attribution.
