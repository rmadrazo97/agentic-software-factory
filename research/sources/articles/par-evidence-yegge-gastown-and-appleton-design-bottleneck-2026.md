# Gas Town's Agent Patterns, Design Bottlenecks, and Vibecoding at Scale (Maggie Appleton) + Gas Town repository README and "Why These Features?" (Steve Yegge)

> **Source record**
> - **ID:** S-569
> - **Author / org:** Maggie Appleton (GitHub Next) on Steve Yegge's Gas Town; Steve Yegge (steveyegge/gastown)
> - **Type:** article (folder: `articles/`), with platform/repository material
> - **Date:** 2026-01-23 (Appleton); repository read at commit 94cc822 (2026-11-12)
> - **URL:** https://maggieappleton.com/gastown + https://github.com/steveyegge/gastown (README.md, docs/why-these-features.md). Yegge's original post https://steve-yegge.medium.com/welcome-to-gas-town-4f25ee16dd04 could not be fetched (HTTP 403); Yegge's words below are as quoted by Appleton.
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: Appleton essay and the two repository documents read in full; Yegge's "Welcome to Gas Town" post itself not read
> - **Cited in:** —
> - **Agenda:** Q34 (the Gas Town mechanisms themselves are recorded in more depth in S-587; this record is mainly Appleton's critical reading)
> - **Content policy:** notes only (Appleton essay copyrighted); Gas Town repository is MIT-licensed, but only notes are kept here

## Summary
Builds on S-587 (Gas Town repository docs) and S-477. Gas Town is Yegge's open-source orchestrator for running dozens of coding agents at once, the "stage 8" end of his eight-stage ladder of AI-assisted coding (Appleton places herself at stages 4 to 6, juggling a handful of agents while watching diffs). Its README states the problem it targets plainly: **"4-10 agents become chaotic"**; it claims to scale to 20 to 30 by giving agents persistent identities and work state in a git-backed ledger (Beads), a single human-facing coordinator (the Mayor), supervisor agents that detect stuck workers, a merge-queue agent (the Refinery), severity-routed escalation to humans, and a scheduler that caps concurrent workers. Appleton's essay is the best critical reading: the patterns (hierarchical roles, persistent tasks with disposable sessions, continuous work feeding, merge queues) are real signals of where tools will go, but Gas Town itself is "vibe designed", expensive, and shows the core new bottleneck: **design and planning**, plus humans' ability to review and take responsibility.

## Detailed notes
**Appleton: 1. Design and planning become the bottleneck.** Quotes Yegge that Gas Town churns through implementation plans so fast you must do a lot of design and planning "to keep the engine fed". Her own work, with only a few agents, is held up by design and product decisions (architecture, feel, priorities, sequencing), which agents cannot make. Moving fast without thinking leads to piles of generated code that do not match intent. Gas Town itself was built in 17 days (75k lines, 2,000 commits by Yegge's account) without upfront design; testers describe roles that forget, nudge badly, or cause chaos.

**2. Orchestration patterns worth keeping.**
- *Specialised roles with hierarchical supervision:* the Mayor talks to you and never writes code; Polecats do one isolated task then disappear; the Witness unsticks workers; the Refinery manages the merge queue. "Gas Town's hierarchical approach solves both a coordination and attention problem": one interface instead of checking which of dozens of agents is stuck or idle.
- *Persistent roles and tasks, ephemeral sessions:* identities and tasks live in git (Beads: small JSON work items with ID, status, assignee); sessions are killed and restarted freely to avoid context rot; new sessions can question the previous one ("seancing"). She notes Anthropic described the same idea for long-running harnesses.
- *Continuous work feeding:* each worker has a queue and a "hook" to its current task; supervisors nudge idle workers because models are trained to wait for instructions.
- *Merge queues and agent-managed conflicts:* the later an agent finishes the further main has moved; the Refinery resolves conflicts one change at a time, may "re-imagine" work, or escalates. She suggests stacked diffs (small, dependent changes merged individually) as an alternative that suits agents.

**3. Cost.** Yegge calls it "expensive as hell" and uses a second Claude account; Appleton guesses $2,000 to $5,000 a month and argues $1k to $3k a month for a saner version could still pay off against a senior salary.

**4. Should we stop looking at code?** Yegge says he has never seen the code. Appleton argues "how close should the code be" depends on domain and language, feedback loops, risk tolerance, greenfield vs brownfield, number of collaborators (teams must agree rules and a review pipeline, and coordination falls apart when everyone's agents move too fast) and experience. Quotes a Hacker News commenter that the bottleneck will be how fast humans can review code and take responsibility for it. She expects to move toward "code at a distance" only as harnesses with quality gates mature; cites GitHub Next's Agentic Workflows (agents in GitHub Actions on every commit) as the kind of guardrail that makes it less frightening.

**Gas Town README.** Problem table: agents lose context on restart; manual coordination; "4-10 agents become chaotic" vs "Scale comfortably to 20-30 agents"; work state lost in agent memory. Roles: Mayor (coordinator), Crew (your workspace), Polecats (workers with persistent identity, ephemeral sessions), Hooks (git-worktree-based persistent storage), Convoys (bundles of work items; `gt convoy create ... --notify --human`), Witness/Deacon/Dogs (watchdogs that detect stuck agents), Refinery (per-repo merge queue: batches merge requests, runs verification gates, merges via a Bors-style bisecting queue, isolates failures), Escalation (`gt escalate`, severities P0 to P2, routed through supervisors to a human "Overseer"), Scheduler (`scheduler.max_polecats` caps concurrent dispatch).

**"Why These Features?"** Frames the enterprise problem as not knowing who did what, which agent is reliable, what depends on what, or how the project stands across repos. Answers: per-agent identity in commits and records; per-agent work history; recursive decomposition (epic, feature, task) with roll-ups; cross-repo dependencies; validation records ("validated_by", tests passed, review approved, lint clean). Capability-based routing and federation are marked "Planned".

## Key quotes
- "Gas Town churns through implementation plans so quickly that you have to do a LOT of design and planning to keep the engine fed." (Yegge, quoted by Appleton, §1)
- "This is less cognitive overhead than constantly switching tabs between Claudes." (Appleton, §2)
- "So the bottleneck is going to be how fast humans can review code and agree to take responsibility for it." (HN commenter qcnguy, quoted by Appleton, §4)
- "4-10 agents become chaotic" (Gas Town README, problem table)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-477: Gas Town rotates multiple Claude accounts | Appleton: Yegge is "on his second Claude account to get around Anthropic's spending limits" | ✅ consistent |
| F-003: collisions are a design problem; one controller merges in batches (Capy, S-059) | Gas Town's Refinery is a per-repo merge queue that batches, verifies and merges; workers never merge | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** *one human-facing coordinator + persistent task state outside the session + merge queue + severity-routed escalation + a concurrency cap*. Also a practitioner threshold: past roughly 4 to 10 agents, ad-hoc tabs become chaotic.
- **(b) Lightest adoption:** we already have the equivalents without building an orchestrator: the tracker is the ledger (persistent tasks, sessions disposable), the service's single "Needs you" queue is the Mayor for people, the forge's merge queue (borrowed, not written) is the Refinery, `maxOpenPRs` is the scheduler cap. For lane C the lightest add is that a session ending without a PR writes its state back to the item (branch + plan/progress file), so a fresh session (attended or unattended) can resume.
- **(c) Values:** confirms *borrow proven parts* (4: a merge queue, an issue tracker, git) over inventing roles; Gas Town's sprawl is a warning for *thin by default* (1). Severity-routed escalation fits *protect human attention* (8).
