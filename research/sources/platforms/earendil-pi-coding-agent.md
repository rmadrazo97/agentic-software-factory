# Pi: a minimal, extensible coding-agent harness (extensions, skills, packages, SDK, RPC)

> **Source record**
> - **ID:** S-099
> - **Author / org:** Mario Zechner and contributors; maintained by Earendil (GitHub org `earendil-works`; formerly `badlogic/pi-mono`)
> - **Type:** platform/repository (open-source monorepo + docs)
> - **Date:** unknown (living repo; latest release v1.7.0 on 27 Nov 2026; npm `@earendil-works/pi-coding-agent` 1.7.0 published 2026-11-27)
> - **URL:** https://github.com/earendil-works/pi ; site https://pi.dev. Read: repo `README.md`; `packages/coding-agent/docs/extensions.md` (intro, capabilities, event list), `sdk.md` (intro), `rpc.md` (intro), `skills.md` (intro), `packages.md` (intro); `packages/ai/README.md` (provider list); `earendil-works/pi-chat` README (intro); GitHub repo and releases pages; npm registry metadata; Armin Ronacher, "Mario and Earendil" (https://lucumr.pocoo.org/2026/4/8/mario-and-earendil/, 8 Apr 2026) for the move to Earendil.
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the extensions reference (159 KB) was read for its overview and table of contents only; CLI, containerisation and RPC command references not read.
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (docs not separately licensed); code is MIT

## Summary
Pi is an MIT-licensed, deliberately minimal coding-agent harness: it ships good defaults but **no sub-agents, no plan mode and no built-in permission system**, and expects users to add what they need through TypeScript **extensions**, **skills** (Agent Skills spec), prompt templates and themes, bundled as **Pi packages** installed from npm or git. It can be used interactively, in print/JSON mode for scripts, as a long-lived **RPC** subprocess (JSONL over stdin/stdout), or embedded in-process through a TypeScript **SDK**; the monorepo also contains a multi-provider LLM library (`pi-ai`, 30+ providers) and an agent runtime (`pi-agent-core`). It is the most "library-like" candidate and the closest fit to "import a harness and add our layer", at the price of building permissions and orchestration ourselves.

## Detailed notes

### Repository, ownership and maturity
- GitHub page (2026-11-29): about 124.6k stars, 16.1k forks, ~9,098 commits, 271 open issues. Licence MIT.
- Releases: v1.5.1 (9 Nov) to v1.7.0 (27 Nov). The npm package moved from `@mariozechner/pi-coding-agent` (last 0.73.1 on 2026-05-07) to `@earendil-works/pi-coding-agent` (67 versions since 2026-05-07).
- Ronacher's post (8 Apr 2026) announces that Mario Zechner joined Earendil; the code now lives under `earendil-works`. README: issues and PRs from new contributors are auto-closed by default and reviewed daily; RFCs for longer-term plans.
- Supply-chain hardening is explicit: pinned direct dependencies, `min-release-age`, `--ignore-scripts` installs, lockfile guarded, `npm audit signatures` in CI.

### Packages in the monorepo
- `pi-ai` (unified multi-provider LLM API), `pi-agent-core` (agent runtime with tool calling and state), `pi-coding-agent` (the CLI), `pi-tui` (terminal UI), `pi-durable` (durable conversation, task and document runtime), `pi-telemetry` (vendor-neutral telemetry contracts and reference adapter), `chord` (object runtime across processes with plugins, HTTP, workers, web and terminal clients).

### Extension model
- **Extensions**: TypeScript modules loaded from `~/.pi/agent/extensions/` or `.pi/extensions/` (hot-reload with `/reload`), running in-process with full OS permissions. They can register LLM-callable tools, commands, providers, virtual models and MCP servers; intercept, block or modify tool calls; inject context; customise compaction; prompt the user; draw TUI components; persist session state. Event surface covers project trust, resources discovery, session lifecycle (start, fork, compact, tree, shutdown), agent and turn events, provider request/response hooks, model selection, tool calls/results and user bash. Documented use cases include permission gates, path protection and git checkpointing.
- **Skills**: directories with `SKILL.md` per the Agent Skills specification; advertised by name/description and loaded on demand.
- **Packages**: bundle extensions, skills, prompt templates and themes; `pi install npm:…` / `git:…` / local path; failed installs are skipped with a warning.
- No built-in sub-agents or plan mode: "install a package that does it your way".

### Headless / SDK / server modes
- Print or JSON mode for automation; **RPC mode** (`pi --mode rpc --no-session`): long-lived child process speaking JSONL commands, responses and events, with a typed `RpcClient`; **SDK**: `createAgentSession()` in Node.js/Bun gives direct access to sessions, tools, models and resources. OpenClaw is cited as a real-world integration.
- **Permissions**: none built in; Pi runs with the launching user's permissions. The docs offer three containment patterns: Gondolin extension (route tools into a local Linux micro-VM), plain Docker, OpenShell policy sandbox.

### Model providers
- `pi-ai` lists 30+ providers, including OpenAI, Azure OpenAI, Anthropic, Google, Vertex AI, Mistral, Groq, Cerebras, xAI, OpenRouter, Vercel AI Gateway, Cloudflare, Amazon Bedrock, DeepSeek, Together, Hugging Face, GitHub Copilot, OpenCode Zen/Go, plus any OpenAI-compatible API (Ollama, vLLM, LM Studio). Only tool-calling models are in the chat catalog. Subscriptions (ChatGPT/Codex, Copilot) via `/login` OAuth.

### Multi-user / session sharing
- Sessions are local files; no shared server in the CLI. `earendil-works/pi-chat` is an extension that bridges **Discord and Telegram** channels to sandboxed Pi sessions, one Gondolin micro-VM per channel with persistent workspace, shared storage, memory and skills (needs QEMU and tmux). No Slack or Teams bridge was found in the pages read.

## Key quotes
1. "Pi is a minimal, extensible agent harness that you can make your own." (README)
2. "Pi ships with powerful defaults but skips features like sub-agents and plan mode." (README)
3. "Pi does not include a built-in permission system for restricting filesystem, process, network, or credential access." (README, Permissions & Containerization)
4. "An extension runs inside the Pi process with the same operating-system permissions." (Extensions doc)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none) | New topic: Pi is not mentioned in our docs (our Ronacher sources S-010/S-023 concern his talks and posts, not Pi) | — new topic |

## Relevance to our framework
- **Company size:** solo founders and technical startups who like a small, hackable tool; SMBs only if we supply the missing governance.
- **Build vs reuse:** reuse the loop, providers and TUI; **build** permissions/policy (as an extension plus a sandbox), sub-agents/roles and orchestration. More code than Claude Code, Codex or OpenCode, but all through official extension points, no fork needed.
- **License and neutrality:** MIT, 30+ providers, vendor-neutral telemetry package; company-backed (Earendil) but small maintainer team with gated contributions.
- **Integration pattern:** publish our factory as a Pi package (extensions for roles, policy gates and orchestration hooks; Agent-Skills-format skills); run it headless through RPC or the SDK inside a container/micro-VM; `pi-ai` could also serve as our model-gateway library independently of which harness we pick.
