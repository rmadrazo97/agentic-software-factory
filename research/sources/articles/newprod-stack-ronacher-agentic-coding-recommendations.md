# Agentic Coding Recommendations

> **Source record**
> - **ID:** S-375
> - **Author / org:** Armin Ronacher (creator of Flask; Sentry, later Earendil)
> - **Type:** article (blog post)
> - **Date:** 2025-06-12
> - **URL:** https://lucumr.pocoo.org/2025/6/12/agentic-coding/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted)

## Summary
A practitioner's opinionated guide to setting up projects so coding agents (he used Claude Code) work well in them. The most-cited part is the stack advice: for a new backend, choose Go, because explicit context flow, cached tests, structural interfaces and low ecosystem churn make it easy for agents; Python's "magic" (pytest fixtures, async event loops) and slow startup hurt the agent loop. Beyond language, he argues for fast, robust, observable tools (a `make dev` with a pidfile guard and log file), simple code (plain SQL, no clever abstractions, local permission checks), conservative dependency upgrades, and refactoring before a codebase passes the agent's complexity threshold. It is one experienced engineer's evaluation on his own workload, not a benchmark, and he warns the advice will age quickly. Note: our existing records S-010 and S-023 are other Ronacher pieces; this one is not yet recorded.

## Detailed notes

### Setup
- Uses Claude Code (Max plan, mostly Sonnet), runs it with permission checks off (and suggests Docker to contain that), rarely uses MCP: the agent calls ordinary CLIs (e.g. `psql`). Playwright MCP is the exception, for browser automation.

### Choice of language and stack
- From his evaluation across languages on his workload, he strongly recommends **Go for new backend projects**:
  - *Context system:* Go's context value flows explicitly through call paths, which agents can follow.
  - *Test caching:* `go test` runs incrementally, so the agent does not need to work out which tests to run; he contrasts Rust, where agents sometimes get `cargo test` syntax wrong.
  - *Simplicity* and *structural interfaces*: few surprises for an LLM.
  - *Low ecosystem churn:* backward compatibility and explicit version moves reduce outdated generated code, in contrast to JavaScript's fast-moving ecosystem.
- **Python** (his first choice originally) drawbacks: agents struggle with "magic" such as pytest fixture injection and with async/event-loop runtime problems; slow interpreter startup slows the agent's many short process runs.
- **Frontend:** Tailwind, React with TanStack Query and Router, Vite. Not fully happy. TanStack's file-based router uses `$` in file names, which agents trip on through shell interpolation.

### Tools
- Anything the agent can run or observe is a tool. Rules: fast; clear errors on misuse; robust against "an LLM chaos monkey"; observable.
- Example: `make dev` runs services via a process manager with (1) a pidfile guard so a second instance won't start on the same port, and (2) all output logged to a file the agent can read. Debug mode writes sign-in emails to stdout and `CLAUDE.md` tells the agent to read the log, so it can complete login flows in a browser on its own.

### Speed, stability, simplicity
- Fast compile and run matter because agents write throwaway tools constantly. Logs should be informative but terse, with verbosity knobs.
- Prefer stable libraries (Go stdlib, Flask). Be *more* conservative with upgrades than before: agent-driven upgrades checked only by tests did not work well for him. Prefer generating small code over adding dependencies.
- **Write simple code:** functions with long descriptive names over classes; no inheritance or clever hacks; plain SQL rather than ORM tricks (agents write good SQL and can match it against SQL logs); keep permission checks local and visible so agents don't forget them on new routes.

### Parallelism and refactoring
- Run several agents in parallel; isolate shared state (filesystem via a second checkout, databases, Redis). Mentions `container-use` and cloud agents, which he had not yet found effective himself.
- Agents do well until complexity passes a threshold of how much they must hold at once; refactor (e.g. extract a component library from scattered Tailwind markup) at the right moment.

## Key quotes
- "if you can choose your language, I strongly recommend Go for new backend projects." (Choice Of Language)
- "This greatly reduces the likelihood of AI generating outdated code" (on Go's low ecosystem churn)
- "Have the agent do “the dumbest possible thing that will work”." (Write Simple Code)
- "Use plain SQL. I mean it." (Write Simple Code)
- "There is no such things as user error or undefined behavior!" (Tools)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet; Q29 is new) | — | — |

## Relevance to our framework
- **(a) Idea to first spec:** the first spec should record the *agent-relevant* stack constraints, not just the product ones: fast test command, single dev command, where logs go. These are cheap to decide at day zero and expensive later.
- **(b) Stack and scaffold:** gives concrete criteria for admitting a stack pack: explicit data flow, typed or structurally checked, fast incremental tests, low ecosystem churn, little framework magic. A stack pack should ship a **`make dev`/`bin/dev` with a pidfile guard and a log file**, a debug mode that surfaces emails/links to logs, and AGENTS.md rules such as "plain SQL", "permission checks stay in the route". This is exactly the kind of content that belongs in a pack's skills and AGENTS.md rather than in framework code.
- **(c) First deploy and handover:** "be conservative with upgrades" supports making dependency upgrades a separate AMS-lane task with its own verification, not something the build lane does opportunistically; and supports pinning the stack pack version per app.
- Caveat for findings: single-practitioner evidence on his own workload; pair it with S-376 (typed-language trend) before generalising.
