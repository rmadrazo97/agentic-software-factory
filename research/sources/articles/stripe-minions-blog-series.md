# Minions: Stripe's one-shot, end-to-end coding agents (Parts 1 and 2)

> **Source record**
> - **ID:** S-027
> - **Author / org:** Alistair Gray (Leverage team), Stripe
> - **Type:** article (two-part blog miniseries)
> - **Date:** Part 1: 2026-02-09 · Part 2: 2026-02-19
> - **URL:** Part 1: https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents · Part 2: https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both parts; images/diagrams not viewed, only their captions)
> - **Cited in:** landscape/02 §1; landscape/06 (source matrix row "Minions & Orbit architecture"); deep-dives/agent-design/agent-specs-and-constitution.md (org table); deep-dives/delivery-workflow/git-and-version-history.md (§ workspaces, case-study table); deep-dives/economics/roi-and-maintenance-economics.md (Stripe container cost)
> - **Content policy:** notes only (copyrighted)
> - **Companion record:** `stripe-orbit-minions-9000-prs-talk.md` (the later StripeDev talk that introduces Orbit, Gru, TEST.md and the 9,000 PRs/week figure). Those items are **not** in this blog series.

## Summary
Stripe describes "minions", its in-house, fully unattended coding agents built to complete a task in one pass, from a Slack message to a pull request that passes CI and is ready for human review. Part 1 covers the user experience and a short tour of the architecture. Part 2 covers the implementation: pre-warmed EC2 "devboxes", a forked Goose harness, "blueprints" (state machines that mix deterministic nodes with agent nodes), scoped rule files, a central MCP server called Toolshed, and a limit of at most two CI rounds. The main argument is that investment in human developer productivity (environments, tooling, feedback loops) carries over directly to agents. Volume figures: over 1,000 merged minion-only PRs per week in Part 1, and over 1,300 in Part 2.

## Detailed notes

### Part 1 (2026-02-09): what minions are and how engineers use them
- **Framing.** Unattended agents let work run in parallel at a time when developer attention is one of Stripe's scarcest resources. Engineers still use interactive tools (Claude, Cursor) for planning and pairing.
- **Volume.** More than a thousand merged PRs per week are produced entirely by minions. They are human-reviewed but contain no human-written code.
- **Why build in-house.**
  - The codebase spans hundreds of millions of lines across a few large repositories.
  - The backend is mostly Ruby (not Rails) with Sorbet typing, plus many homegrown libraries that LLMs have not seen.
  - The code moves over $1T per year in payment volume and carries regulatory and compliance obligations.
  - Minions reuse the tooling human engineers already use ("if it's good for humans, it's good for LLMs").
- **Entry points.**
  - Most runs start from Slack: tag the app in a thread, and the minion receives the whole thread plus its links.
  - CLI and web UIs also exist.
  - Integrations with internal docs, the feature-flag platform and the ticketing UI. For example, CI detects a flaky test, opens a ticket, and the ticket has a button that starts a minion to fix it.
  - A web UI shows the minion's decisions and actions.
- **Output.**
  - The minion creates a branch, pushes it to CI, and prepares a PR using Stripe's template.
  - The engineer then requests review from another engineer, or gives the minion follow-up instructions.
  - A run that is not fully correct is still a useful starting point.
- **Architecture tour.**
  - **Devboxes:** the same machines engineers use. They are pre-warmed so one is ready in 10 seconds with code and services loaded. They are isolated from production and the internet, so no human permission checks are needed. This gives parallelism without git worktrees, which "wouldn't scale at Stripe".
  - **Agent loop:** a fork of Block's goose. Orchestration interleaves agent loops with deterministic code (git operations, linters, testing) so that required steps always run.
  - **Rule files:** minions read the same rule files as Cursor and Claude Code. Almost all rules are conditional on subdirectory.
  - **MCP:** used for docs, tickets, build status and Sourcegraph code search. Relevant MCP tools run deterministically over links in the prompt before the run starts, to "hydrate" the context.
  - **Toolshed:** a central internal MCP server with "more than 400" tools. Each agent gets a curated subset.
  - **Feedback layers:**
    - A local executable picks lints by heuristic and runs them on each push in under 5 seconds ("shift feedback left").
    - CI then selectively runs tests from a suite of over 3 million.
    - Autofixes are applied automatically. Failures without an autofix go back to the minion.
  - **CI budget:** at most two CI rounds, because CI costs tokens, compute and time, and returns diminish.

### Part 2 (2026-02-19): implementation details
- **Volume update.** Over 1,300 merged minion-only PRs per week, up from 1,000 at Part 1.
- **Devboxes, "hot and ready".**
  - Agents need environments that are parallel, predictable and isolated. That is hard to achieve on laptops, where containers and worktrees are difficult to combine.
  - A devbox is an AWS EC2 instance holding source code and running services under development. Engineers already use their IDE over SSH to a devbox. Devboxes are "cattle, not pets", and engineers often run about six at once, one per task.
  - The target is ready within 10 seconds. A warm pool is provisioned in advance: giant repos cloned, Bazel and type-checking caches warmed, codegen services started. The box is checked out to recent master across the main repos.
  - Devboxes were built for humans long before agents. Parallelism, predictability and isolation turned out to suit agents too.
- **The agent.**
  - Goose was forked in late 2024 and adapted to Stripe's LLM infrastructure. Development then focused on the unattended use case, since third-party tools (Cursor, Claude Code) already serve supervised use.
  - There is no human-facing interruptibility.
  - Because the devbox is quarantined, the agent runs with full permissions and no confirmation prompts. The blast radius is one devbox.
- **Blueprints, the central orchestration primitive.**
  - Contrast: workflows are fixed graphs of steps; agents are a loop with tools.
  - A blueprint is a workflow defined in code in which each node is either deterministic code or a scoped agent loop. Example agent nodes: "Implement task", "Fix CI failures". Example deterministic nodes: "Run configured linters", "Push changes".
  - The result looks like a state machine. Deterministic nodes save tokens and CI cost and remove chances for error ("putting LLMs into contained boxes").
  - Blueprints make per-subtask context engineering easy: restricting tools, changing system prompts, trimming conversation history.
  - Teams build custom blueprints, for example for LLM-assisted migrations that a plain codemod cannot handle.
- **Context from rule files.**
  - Unconditional global rules are used sparingly, otherwise context fills before the work starts.
  - Rules are scoped to subdirectories or file patterns and attached automatically as the agent moves through the tree.
  - Stripe standardised on Cursor's rule format, kept support for an older homegrown format, and syncs the rules into a format Claude Code reads. The three main agents (minions, Cursor, Claude Code) therefore share guidance.
- **Context from MCP and Toolshed.**
  - Many agent types share one capability layer: no-code agent builder, services, third-party agents, CLIs, Slack bots.
  - Adding a tool to Toolshed gives it to "hundreds of different agents".
  - Toolshed now has "nearly 500" tools. Minions get a deliberately small default subset, and users can add themed tool sets.
  - A security control framework blocks destructive tool actions. Devboxes run in the QA environment with no real user data, no production services and no arbitrary egress.
- **Iteration.**
  - Shift-left again: pre-push hooks fix common lints, and a background daemon precomputes and caches lint heuristics so lint fixes take under a second.
  - The minion blueprint loops locally on a lint node before pushing.
  - Then one full CI run, with autofixes applied. Failures without an autofix go to an agent node for one more local fix, followed by a second push and CI run.
  - After that, the branch goes back to the human operator.
- **Conclusion.** Earlier investments in human developer productivity (docs, environments, iteration loops) "pay dividends" for agents.

## Key quotes
1. Part 1, intro: "Minions are Stripe's homegrown coding agents. They're fully unattended and built to one-shot tasks."
2. Part 1, "How do minions work?": "Devboxes are pre-warmed so one can be spun up in 10 seconds, with Stripe code and services pre-loaded."
3. Part 2, recap: "Over 1,300 Stripe pull requests (up from 1,000 as of Part 1) merged each week are completely minion-produced"
4. Part 2, Blueprints: "a blueprint is like a collection of agent skills interwoven with deterministic code"
5. Part 1, CI: "often one, at most two, CI runs—and only after we've fixed everything we can locally"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Devboxes on AWS EC2, pre-warmed, booting in under 10 s with Bazel caches and type checking ready (landscape/02 §1) | EC2 instances drawn from a pre-warmed pool. Target is ready "within 10 seconds". Warming includes Bazel and type-checking caches. | ✅ confirmed (the source says "within/in 10 seconds", not "under") |
| Harness forked from Goose (landscape/02 §1) | Block's goose was forked in late 2024 and customised | ✅ confirmed |
| Internal MCP server exposing 400+ corporate tools (landscape/02 §1, landscape/06) | Toolshed: "more than 400" tools in Part 1, "nearly 500" in Part 2. Minions get a curated small subset, not all of them. | ✅ confirmed (the figure has since grown) |
| `TEST.md` files guide deterministic test execution | Not in the blog series. TEST.md appears only in the later talk (see companion record). | ❌ not in this source |
| Scaled from 1,000 to 9,000 merged PRs/week (landscape/02 §1; git-and-version-history) | The blogs give >1,000 (Part 1) and >1,300 (Part 2). 9,000 comes only from the later talk. | ⚠️ differs: not from the blog series |
| Ruby monorepo of 100M+ lines | "Hundreds of millions of lines of code across a few large repositories". Backend mostly Ruby + Sorbet. | ⚠️ differs: several large repos, not one monorepo. "100M+" understates it (the talk says ~300M). |
| Minions evolved into Orbit (landscape/02 §1) | No mention of Orbit. In the talk, Orbit is a separate web app that launches minions; minions were not replaced. | ❌ not in source (and wrong per the companion record) |
| "Sharp reduction in unit cost per change compared with local interactive use" (landscape/02 §1) | Only qualitative cost remarks: deterministic nodes save tokens and CI cost, and CI rounds are capped. No unit-cost comparison with local use. | ❌ not in source |
| Sandbox compute $0.04–$0.09 per container run at Stripe (economics/roi §1) | No cost figures of any kind | ❌ not in source |
| "Dual Git identities (Author vs Reviewer); automated PR checkpoints" (git-and-version-history table) | No mention of dual git identities. PRs follow Stripe's template and a human requests review. | ❌ not in source |
| Agents operate in pre-warmed, isolated environments with warm repo snapshots (git-and-version-history §workspaces) | Yes: devboxes are isolated from production and the internet and pre-loaded with repos | ✅ confirmed |

## Relevance to our framework
- **Execution plane:** blueprints are a concrete design for a hybrid deterministic/agentic state machine. Required steps (lint, push, CI) are code nodes, never left to the LLM. This is a strong pattern for our workflow engine.
- **Environment / sandbox:** reuse the human dev environment as the agent sandbox, with a warm pool and QA-only data. Full permissions inside a bounded blast radius replace confirmation prompts.
- **Context:** directory-scoped rule files shared by all agent tools; deterministic pre-hydration of links through MCP before the run; a central tool registry (Toolshed) that hands each agent a curated subset.
- **Verification and economics:** shift-left lint loop before CI, autofixes, and a hard cap of two CI rounds as an explicit cost/benefit policy.
- **Gap in our docs:** we cite the 9,000 PRs/week figure against this blog. The blog says 1,000–1,300. Citations should be split between this record and the talk record.
