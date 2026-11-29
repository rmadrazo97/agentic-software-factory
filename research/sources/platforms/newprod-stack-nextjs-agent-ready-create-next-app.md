# Next.js: "How Next.js supports AI coding agents" (docs guide) + "Next.js 16.2: AI Improvements" + Vercel "AGENTS.md outperforms skills in our agent evals"

> **Source record**
> - **ID:** S-379
> - **Author / org:** Vercel / Next.js team (16.2 post by Jude Gao and Tim Neutkens; evals post by Jude Gao)
> - **Type:** platform/repository (framework docs and release notes)
> - **Date:** docs guide last updated 2026-10-15 · 16.2 post 2026-03-18 · evals post 2026-01-27
> - **URL:** https://nextjs.org/docs/app/guides/ai-agents · https://nextjs.org/blog/next-16-2-ai · https://vercel.com/blog/agents-md-outperforms-skills-in-our-agent-evals
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (all three pages). The evals post does not state the number of evals or the models tested
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (Next.js code is MIT; docs/blog treated as copyrighted)

## Summary
Since 16.2 (March 2026) `create-next-app` scaffolds an "agent-ready" project: an `AGENTS.md` (plus a `CLAUDE.md` that imports it) whose managed block tells agents to read version-matched docs bundled in `node_modules/next/dist/docs/` before writing code, because their training data is out of date. From 16.3, `next dev` re-creates that managed block in existing projects when it detects an agent. Next.js also adds agent-facing runtime affordances: browser errors forwarded to the terminal, a dev-server lock file (PID, port, URL) so a second `next dev` fails with an actionable message, an MCP endpoint on the dev server, a `next-dev-loop` skill for edit-and-verify, agent-guided upgrades, and per-error docs written for agents. The design rests on Vercel's eval: a compressed docs index in `AGENTS.md` reached 100% on Next.js 16 API evals vs 53% baseline and at most 79% for a skill, because agents often didn't invoke the skill.

## Detailed notes

### Version-matched docs and managed AGENTS.md (docs guide)
- Docs bundled with the package (16.2+) under `node_modules/next/dist/docs/`, mirroring the site; upgrading Next.js upgrades the docs.
- `create-next-app` creates the agent files; `next dev` (16.3+) creates/updates the block between `<!-- BEGIN:nextjs-agent-rules -->` and `<!-- END:... -->` markers, preserving the rest of the file. Configurable/disable via `agentRules` in `next.config`. Older versions: `npx @next/codemod agents-md` downloads docs to `.next-docs/` and indexes them.
- Docs also served as Markdown (`.md` URLs, `Accept: text/markdown`), with `llms.txt` / `llms-full.txt`.
- **Agent feedback (experimental, off by default):** a managed block asks the agent to collect anonymised framework friction during a task and, at the end, open a pre-filled report the human must approve before sending.
- **Agent-guided upgrades:** `next upgrade --agent` gathers version-matched migration guides and hands the upgrade to a coding agent that applies and verifies it; `agentUpgrade` shows security-upgrade reminders.
- **Runtime visibility:** browser console errors forwarded to the terminal (`logging.browserToTerminal`); `.next/dev/lock` with PID/port/URL; Next.js MCP server at `/_next/mcp` (routes, server logs, compilation issues; `get_compilation_issues`, `compile_route` avoid a full build); `next-dev-loop` skill drives `agent-browser` (DOM, console, network, Web Vitals, React component tree) for an inspect-edit-verify loop.
- **Errors as instructions:** blocking errors print labelled fix options in dev and build output, with a per-error docs page "written for agents" (canonical patterns, trade-offs, gotchas).
- **Skills for workflows, docs for knowledge:** "Framework knowledge comes from the bundled docs, not from Skills"; skills (installed via `npx skills add vercel/next.js --skill ...`) are for multi-step workflows: runtime foundation (`next-dev-loop`), interactive migrations with user checkpoints (Cache Components adoption), and unattended loops toward a verifiable goal (static-shell optimiser that writes a failing `instant()` test first).

### Next.js 16.2 AI post (March 2026)
- `create-next-app` includes `AGENTS.md` by default; the short directive is to read bundled docs before any Next.js work, since training data is outdated. `CLAUDE.md` contains `@AGENTS.md`.
- Browser log forwarding (errors only by default), dev server lock file (also blocks two concurrent `next build`s), experimental `@vercel/next-browser` CLI/skill exposing screenshots, network, console, React tree, PPR shell analysis as text.

### Vercel evals post (Jan 2026)
- Evals target Next.js 16 APIs absent from model training data (`connection()`, `'use cache'`, `cacheLife()`/`cacheTag()`, `forbidden()`/`unauthorized()`, `proxy.ts`, async `cookies()`/`headers()`, `after()`, `updateTag()`, `refresh()`), with retries for variance.
- Pass rates: baseline 53%; skill (default) 53%; skill with explicit instructions 79%; `AGENTS.md` docs index 100%. In 56% of cases the agent never invoked the skill; results with skills were sensitive to wording.
- The docs index was compressed from ~40 KB to ~8 KB (pipe-delimited path index) with the same 100%; full docs sit on disk and are read on demand.

## Key quotes
- AGENTS.md managed block: "This version has breaking changes — APIs, conventions, and file structure may all differ from your training data."
- 16.2 post: "always-available context works better than on-demand retrieval, because agents often fail to recognize when they should search for documentation."
- Docs guide: "Framework knowledge comes from the bundled docs, not from Skills."
- Evals post: "Skills load asynchronously and only when invoked."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet; Q29 is new) | — | — |

## Relevance to our framework
- **(a) Idea to first spec:** none directly.
- **(b) Stack and scaffold:** the scaffolder itself now emits agent context; a factory stack pack should **run the official scaffolder with its agent files on** and add only a factory section *outside* the framework's managed markers (the marker convention lets both coexist and lets each side regenerate its own block). Strong evidence for a split we should adopt in packs: **version-matched framework knowledge always loaded via an index in AGENTS.md; skills only for multi-step workflows** (verify loop, migrations, upgrades). It also lists the dev-loop affordances a pack's `bin/dev` should provide: single-instance lock with PID/URL, browser errors in the terminal, a machine-readable compile/health check.
- **(c) First deploy and handover:** `next upgrade --agent` and the managed block regenerated by `next dev` show that framework upgrades and context refresh can be *framework-driven* tasks an AMS lane triggers, rather than factory code. The "agent feedback" pattern (collect friction during a run, human approves the report at the end) is a light model for capturing stack-pack lessons from factory runs.
- Caveat: vendor-run evals on its own framework; numbers are directional.
