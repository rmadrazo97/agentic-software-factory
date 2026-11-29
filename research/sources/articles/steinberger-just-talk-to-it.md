# Just Talk To It - the no-bs Way of Agentic Engineering

> **Source record**
> - **ID:** S-061
> - **Author / org:** Peter Steinberger (steipete; solo developer, later known for OpenClaw, which S-058 cites as built "essentially solo with AI agents")
> - **Type:** article (personal blog post, ~4,400 words)
> - **Date:** 2025-10-14
> - **URL:** https://steipete.me/posts/just-talk-to-it
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (the article text; the header graphic was not inspected)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
A first-hand account of how one developer working alone on a ~300k-LOC product structures his day with **3–8 coding agents running in parallel**, all in one terminal grid and mostly in the *same* working folder, with no worktrees, no orchestration app and few custom commands. He argues that most agent tooling (subagents, plugins, orchestration GUIs like Conductor, elaborate spec workflows, MCPs) is "charade" that works around model weaknesses, and that the real skills are judging a change's "blast radius", talking to the model, stopping it mid-way when needed, and spending regular time on agent-driven refactoring. It is the minimalist counterpoint to gstack (S-058, S-059): same goal of one person shipping like a team, opposite philosophy on process and tooling. It also includes a deliberate boundary on *when* he works (he does not let mobile agents pull him in when he's out).

## Detailed notes

**Context.** He works alone: a ~300k-LOC TypeScript React app plus a Chrome extension, CLI, Tauri client and Expo mobile app. Vercel deploys a PR preview in ~2 minutes; nothing else is automated. Agents now write "pretty much 100%" of his code. The post follows a "Claude Code Anonymous" meetup in London and updates his earlier "Optimal AI Workflow" post.

**Harness and layout.** Daily driver: Codex CLI. He runs **3–8 agents in parallel in a 3×3 terminal grid**, most in the same folder, experiments in separate folders. He tried worktrees and PRs but always went back, because it is fastest. Agents make atomic git commits of *only the files they edited*, which took a lot of iteration on his agent file. He says hooks won't stop a determined model.

**Why not worktrees.** He runs one dev server and clicks through it to test several changes at once; a branch per change would need several dev servers, and OAuth callback domain limits get in the way.

**Blast radius.** Before each change he estimates how long it will take and how many files it will touch: "many small bombs" or one "Fat Man" plus a few small ones. Several large changes at once make isolated commits and resets impossible. Watching agents: if something takes longer than expected, he hits escape, asks "what's the status", then steers, aborts or continues; stopping mid-way is safe. When unsure of impact, he asks for options before changes.

**Model and harness choice.** gpt-5-codex on medium settings for nearly everything. A long comparison with Claude Code (context size, token efficiency, message queuing, speed, tone). On other harnesses (amp, Factory, Cursor, Auggie, opencode, crush) he sees little room between the user and the model company. He pays ~$1k/month across subscriptions.

**Plans and specs.** He rarely uses big plan files; "let's discuss" or "give me options" makes the model wait for approval. He no longer does big upfront specs ("the old way"): he discusses with the agent, has it write a spec only for tricky work, has another model review it, and pastes back the useful parts. For UI work he deliberately under-specs, watches the browser update live, queues more changes and "morphs the chaos into the shape that feels right."

**How a working session looks.** Usually one main feature plus smaller related tasks in other agents. While writing the post: a new data importer in a separate folder (so he can review its approach as a PR), while the main repo runs a refactor in another agent.

**Prompts.** Prompts are short (often 1–2 sentences plus a screenshot; at least 50% contain a screenshot). He mostly speaks them (voice dictation).

**Mobile, web agents and boundaries.** Codex web is his "short-term issue tracker": an idea on the go becomes a one-liner from the phone, which he reviews later on the Mac. He could review or merge from the phone but chooses not to: his work is "already addictive enough", and he doesn't want to be pulled in when out with friends.

**Orchestration tools.** Conductor, Terragon, Sculptor and others: he tried many and "None stick". In his view they work around current inefficiencies, hide the terminal, and are thin wrappers around the SDK plus worktree management. Almost every engineer goes through a phase of building their own tools.

**Background tasks.** He uses tmux for long-running CLI tasks (dev servers, deadlocking tests), just by telling the agent to "run via tmux".

**MCPs vs CLIs.** Most MCPs "should be clis"; an MCP costs context permanently (GitHub's MCP ~23k tokens), while a CLI shows its help on first use. He uses chrome-devtools-mcp occasionally "to close the loop", and API keys that let the model curl his endpoints.

**"But the code is slop!"** About **20% of his time is refactoring**, all done by agents: duplication (jscpd), dead code (knip), lint and deprecation plugins, consolidating API routes, docs, splitting large files, adding tests and comments, dependency and tool upgrades, slow tests. Refactor days suit low-focus or tired days. He prefers phases of fast iteration followed by paying back debt over doing it on each commit.

**Slash commands (few, rarely used).** `/commit` (tells the agent that several agents work in the same folder, so commit only your own changes), `/automerge` (one PR at a time: react to bot comments, get CI green, squash), `/massageprs` (the same without squashing, to parallelise many PRs), and the built-in `/review` (GitHub review bots do most of it).

**Other tricks.** Queue "continue" messages before walking away from a long refactor; ask for tests after each feature in the same context; ask the model to "add code comments on tricky parts"; trigger words like "take your time" for hard problems.

**Agent file.** ~800 lines, written by the agent ("organizational scar tissue"): whenever something happens, the agent adds a concise note. It covers git rules, product explanation, naming and API patterns, React patterns, migrations, testing, and ast-grep rules (suggested as a commit-blocking git hook).

**Conclusion.** "Just talk to it. Play with it. Develop intuition." Managing agents takes skills similar to managing engineers (he cites Simon Willison). Not writing code doesn't mean not thinking hard about architecture and design; expectations of what to ship went up.

## Key quotes
1. "I run between 3-8 in parallel in a 3x3 terminal grid, most of them in the same folder, some experiments go in separate folders." (§ Harness & General Approach)
2. "Whenever I work, I think about the 'blast radius'." (§ Blast Radius)
3. "Sure, I could do way more with my phone and even review/merge this, but I choose not to. My work is already addictive enough as-is" (§ Web-Based Agents)
4. "I spend about 20% of my time on refactoring. Ofc all of that is done by agents" (§ But the code is slop!)
5. "Usually I work on one main feature and some smaller, tangentially related tasks." (§ Do you do spec-driven development?)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 §4 principle 7 "Isolation by default" (worktrees, sandboxes) | For a *human's own session*, he rejects worktrees: several agents share one folder and one dev server, and safety comes from atomic per-agent commits and small blast radius | ⚠️ differs: isolation is right for autonomous runs, but a human driving several agents may choose a shared tree |
| F-001 §4 principle 11 "Protect human attention" | Supports it from the human side: he caps parallelism by blast radius, steers by "what's the status", and sets boundaries on mobile use | ✅ consistent |
| F-001 §4 principle 6 "Specs start tiny and grow from real cases" | Agrees: no big upfront specs; spec only for tricky work; the agent file grows from incidents ("scar tissue") | ✅ confirmed |

## Relevance to our framework
- **Human working hours (main fit).** A detailed picture of one person's agent-first day: one main feature plus a few side tasks in parallel agents, short spoken prompts with screenshots, interrupting and steering, PR review of experimental approaches, and scheduled refactor time. Patterns for us: (a) **blast-radius budgeting** as the human's rule for how many parallel agents to run and how big each task is; (b) **"commit only your own files"** as the minimum rule when several agents share a working tree; (c) a regular **refactor cadence (~20%)** that agents carry out and the human directs.
- **Boundary between human sessions and autonomous work.** His phone becomes an *idea inbox* (one-liners turned into tasks for later review), not a place to merge. That is a useful model for how humans feed the factory's autonomous queue outside working hours without being pulled in.
- **AMS.** Agent-run refactor days (duplication, dead code, dependency upgrades, slow tests) are exactly the low-risk maintenance work an autonomous lane can own on a schedule.
- **Counterpoint to keep in view.** He sees orchestration GUIs, subagents and plugins as mostly unnecessary for a skilled solo developer. Our framework's human-hours mode should not force a heavy process on people who work well this way: offer the factory's gates at the boundary (PR, merge), not inside their session.
- **Caution.** Solo developer and opinion piece (October 2025, before later model and tool releases); tool comparisons are dated.
