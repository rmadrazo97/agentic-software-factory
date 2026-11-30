# Introducing LangSmith Context Hub + "How to give your agent memory" + Managed Deep Agents docs: "Add memory" and "Add schedules" (LangChain)

> **Source record**
> - **ID:** S-518
> - **Author / org:** LangChain: Harrison Chase (Context Hub post), Jake Broekhuizen (memory post), LangChain docs team (Managed Deep Agents docs)
> - **Type:** article (two blog posts) + platform docs
> - **Date:** 2026-05-13 (Context Hub); 2026-06-24 (memory post); docs undated, read 2026-11-30 (Managed Deep Agents in beta)
> - **URL:** https://www.langchain.com/blog/introducing-context-hub (+ https://www.langchain.com/blog/how-to-give-your-agent-memory, https://docs.langchain.com/langsmith/python/managed-deep-agents-memory.md, https://docs.langchain.com/langsmith/python/managed-deep-agents-schedules.md)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: both blog posts read in full (quotes checked against the page HTML); the memory docs page read for layers, hot/cold memory and the approval section; the schedules page read for its patterns and declaration format. Context Hub product docs (`use-the-context-hub`) and the Engine docs not read
> - **Cited in:** —
> - **Agenda:** Q2, Q22
> - **Content policy:** notes only (copyrighted)

## Summary
These are the storage and loop parts of the knowledge factory in S-517, as LangChain ships them. **Context Hub** is a versioned store in LangSmith for `AGENTS.md` files, skills, policies and other bundles, with commits, rollback, tags (`dev`/`staging`/`prod`), pinning and comments, because context "is often written by non-engineers and changes fast, so GitHub isn't always the right fit". The **memory post** describes the loop as three steps: traces are captured (LangSmith Observability), a background process finds mistakes and lessons (LangSmith Engine), and the lessons are stored as durable context (Context Hub); it warns that most traces should stay history and that important memory-driven behaviour needs evals. The **Managed Deep Agents docs** make it concrete: two opt-in memory layers (agent-wide and per-user) mounted as files, hot `AGENTS.md` loaded every call and cold files read on demand, an optional approval interrupt before any memory write, and a nightly "memory refresh" cron as a named pattern. It matters to us because it shows the vendor version of what our context design does in git, and where they chose not to enforce (memory scope is "guidance, and nothing enforces it").

## Detailed notes

### Context Hub post (Chase, 2026-05-13)
- Agents = model + harness + context. Context (instructions, skills, policies) has an outsized effect; many failures trace to missing or stale context.
- Context needs a different home than code: non-engineers write it and it changes fast.
- Repos have a type (`skill` or `agent`) and a handle, and hold `SKILL.md`, `AGENTS.md`, policy and reference files.
- Versioning by commit, inspect and roll back; **tags** per environment; agents pull latest or a **pinned commit or tag**; **comments** on changes.
- Ways in: the LangSmith UI; the CLI uploading a local folder (a new commit each upload); an agent generating context (the "LLM wiki" example: `/raw/*` evidence, `/wiki/*` canonical pages, an index and a chronological log, plus a "lint" maintenance pass).
- Ways out: CLI sync to a local folder for any coding agent (pull overwrites the folder); in Deep Agents, a backend that routes `/memories/` to Context Hub.
- **Continual learning:** connect an issues board to the same context repo so issues and context updates stay linked.
- LangChain is working with Elastic, MongoDB, Pinecone and Redis on "an open standard for agent memory"; AGENTS.md and skills already serve procedural memory, but there is no shared spec for the rest.
- No approval workflow is described beyond review, comments, tags and promotion; no usage numbers.

### "How to give your agent memory" (Broekhuizen, 2026-06-24)
- Memory = durable context retrievable across runs. Traces are evidence; they become memory only when a lesson is turned into retrievable context.
- Long-term memory types: semantic (facts, preferences), episodic (past interactions, outcomes), procedural (instructions, workflows, policies, skills, tool-use rules). Many of the most visible improvements are procedural (formatting, tool order, delegation, tone).
- The loop: capture traces → a **background** process looks for mistakes or new learnings (Engine "analyzes traces for recurring issues", diagnoses root causes, proposes changes: add a rule, move an instruction, create an example, update a skill, change a routing policy) → store in Context Hub → next run starts with updated context.
- Principles: **not everything is a memory update** (most trace data stays history; some becomes dataset examples, evals, code or tool-schema fixes; only a small subset becomes durable context); **future runs must reload** (cached prompts, tools or skills need a refresh path); **protect important behaviour with evals**.
- Whether a human approves Engine's proposals is not stated. No numbers.

### Managed Deep Agents: "Add memory" (docs)
- No durable memory by default; opt in per layer. Backed by Context Hub.
- **Agent layer** `/memories/agent/`: shared by every caller (team conventions, reusable procedures). **User layer** `/memories/user/`: keyed on the authenticated person; requires a deployment that authenticates people, not an API key.
- Warning: agent memory is readable by every caller; the runtime tells the agent not to save caller-specific details there, and "nothing enforces it".
- **Require approval before a memory write:** a `FilesystemPermission` rule with `mode="interrupt"` on `/memories/**` pauses each write so a person sees the target path and can correct or reject it. Automatic hot-memory loading is not covered by such rules.
- **Hot vs cold:** `AGENTS.md` at a mount root is loaded into every model call; other files are read on demand. The runtime does not tier memory: without guidance a model keeps appending to `AGENTS.md` and every call pays for it.
- Turning memory off deletes nothing; re-declaring remounts the same repos.

### Managed Deep Agents: "Add schedules" (docs)
- Schedules are declared one per file in `schedules/` (cron, timezone, prompt or structured input) and provisioned as LangSmith crons at deploy, or created by the agent at runtime through tools.
- Named patterns: **memory refresh** (a daily or nightly cron reviews durable memory and stores condensed learnings), proactive digests, smart triage, follow-ups, orchestration check-ins.
- Ephemeral thread per run by default; a persistent thread when runs should share history.

## Key quotes
1. (Context Hub, Key takeaways) "Many failures trace back to context that's missing or stale."
2. (Context Hub) "Context files are faster to iterate on than model or harness changes"
3. (Memory post) "Most trace data should remain history."
4. (Memory post) "If the runtime caches prompts, tools, or skills, memory commits need a refresh path."
5. (Memory docs) "That instruction is guidance, and nothing enforces it."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Context design: context is Markdown in the client's git; drafts are PRs, certified is merged | Context Hub is a separate versioned store because "GitHub isn't always the right fit" for non-engineers | ⚠️ differs: we keep git and give non-engineers `ask` and PRs via doors |
| Security, Memory: a "lessons" table or memory store outside git breaks invariant 1 | Memory lives in Context Hub repos (versioned, commit-based) written by the agent at run time | ⚠️ differs (versioned, but not reviewed by default) |
| Context design: scheduled review on a `schedule` lane | "Memory refresh" nightly cron is a documented pattern | ✅ confirmed (same shape) |

## Relevance to our framework
- **Planes:** control (context and skills), observability and learning.
- **Agent vs user memory scope:** our design has one scope (repo-level, readable by members with forge access) and refuses per-user memory; LangChain's warning that scope is "guidance" is evidence for our choice to enforce scope by mount, not prompt (context invariant 1).
- **Approval interrupt before a memory write** is their opt-in; ours is the default (every context change is a human-merged PR, never-auto-merge on `context/**`).
- **Hot vs cold** matches our root `AGENTS.md` index plus `context/**` read on demand (onboarding §7 size limits).
- **"Most traces stay history"** and **"protect with evals"** match context "Shadow" (I-028) and F-006 implication 5.
- **Refresh path:** our runs read only the protected branch at start, so a merged lesson is live on the next run; no cache to invalidate except the service's image cache (security, caches keyed by commit).
- **(a) Pattern:** versioned knowledge store + nightly memory-refresh cron + approval interrupt on writes.
- **(b) Lightest adoption:** none needed for storage (git already gives commits, tags, pins, comments, rollback). Adopt the **"not everything is a memory update"** triage as prose in `core:context-review`: each finding is routed to context, a skill, a test/eval, or code, and only the first becomes a context PR.
- **(c) Values:** git storage serves *borrow proven parts*, *seams, not vendors* and *the client owns it*; Context Hub as the store would strain all three. Agent-written memory without review strains *safe by structure*.
