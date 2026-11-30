# Letta docs: "MemFS" (git-backed memory), "Memory & dreaming" and "Shared memory" + the paper "Sleep-time Compute: Beyond Inference Scaling at Test-time"

> **Source record**
> - **ID:** S-522
> - **Author / org:** Letta (docs); paper by Kevin Lin, Charlie Snell, Yu Wang, Charles Packer, Sarah Wooders, Ion Stoica, Joseph E. Gonzalez
> - **Type:** platform/repository docs + paper (arXiv 2504.13171)
> - **Date:** docs undated, read 2026-11-30; paper 2025-04-17
> - **URL:** https://docs.letta.com/concepts/memfs/index.md (+ https://docs.letta.com/configuration/memory/index.md, https://docs.letta.com/concepts/shared-memory/index.md, https://docs.letta.com/llms.txt, https://arxiv.org/abs/2504.13171)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the three docs pages read in full (Markdown versions); the docs index skimmed; for the paper only the abstract was read. The old "sleep-time agents" guide URL now redirects to "Memory & dreaming"; Letta's "context repositories" blog and the Context Constitution repo not read
> - **Cited in:** —
> - **Agenda:** Q22, Q28
> - **Content policy:** notes only (copyrighted)

## Summary
Letta describes itself as a lab building agents that "learn from experience" through memory rather than weight updates, and its current design is a near neighbour of both Chase's knowledge factory (S-517) and our context design. Each agent's long-term memory is **MemFS**, a **git repository of Markdown files with YAML frontmatter**: root files load into the system prompt every turn, sub-directories with a `MEMORY.md` index stay out of context until needed, skills live under `skills/`, and **every memory edit is a git commit**. Learning happens in two places: the agent edits memory itself when it learns something durable (or on `/remember`), and **"dreaming"** runs **background subagents in git worktrees** that review recent conversations and consolidate lessons, triggered after N agent steps or on context compaction. An optional second background pass reviews proposed updates, but it "does not ask you for approval". **Shared memory** repositories, owned by the organisation, give several agents the same team knowledge and skills. The underlying research, **sleep-time compute**, shows that reasoning over a context offline before queries arrive cuts the test-time compute needed for the same accuracy by about 5x. It matters to us because it confirms "knowledge as files in git" as the converging shape, while making the opposite choice from ours on review.

## Detailed notes

### MemFS (docs)
- The memory is part of the agent's state, held in a git repository belonging to the agent (hosted by Letta for cloud agents), projected onto whatever machine the agent runs on as a real checkout edited with ordinary file tools; edits become memory everywhere once committed and pushed. Also called a "context repository".
- Each memory is Markdown with `name` and `description` frontmatter. **Root files** load into the system prompt every turn (identity, key user preferences, durable project facts, critical workflow rules). **Directories with their own `MEMORY.md`** stay out of context; the root `MEMORY.md` lists them as signposts (progressive disclosure).
- **No vector index by default**: agents search memory with normal file tools; a keyword or semantic search add-on is optional.
- **Versioning:** every memory edit is committed; this gives history, conflict resolution and a boundary between saved and uncommitted memory. Local-only agents commit locally and the user backs up.
- **Memory subagents (dreaming, memory doctor) use git worktrees** so they update memory concurrently without blocking the main agent.
- **Agent-owned skills** live under `$MEMORY_DIR/skills` and are versioned with memory.

### Memory & dreaming (docs)
- `/init` bootstraps memory for a project (inspects the repo, asks about working style, can review prior sessions with subagents); `/doctor` audits placement, duplication and system-prompt token use.
- The agent updates memory when it learns something durable; `/remember <lesson>` teaches explicitly and the agent picks where it belongs and commits it.
- **Dreaming:** background subagents review recent conversations, consolidate lessons, and update memory without interrupting work. Trigger: after a set number of completed agent steps, or when the context window is compacted.
- **"Agent reviews before applying"**: a second background conversation reviews and revises proposed updates; costs more tokens and does not ask the user for approval.
- **Reorganise:** large cleanups back up the repo before splitting files, merging duplicates or restructuring.
- Cloud quotas: 5 MiB per memory repository on Free, 50 MiB on Pro (latest snapshot, not history). Keep bulky data elsewhere with summaries and links in memory.

### Shared memory (docs)
- An organisation-owned git repository attached to several cloud agents, cloned beside each agent's MemFS; agents read and edit with file and git tools and must commit and push; others pull. Use for team conventions, product knowledge, research, plans.
- A shared repo can provide skills (`skills/<name>/SKILL.md`); detaching stops loading them. Replaces the older "shared memory blocks" API.

### Sleep-time compute (paper abstract)
- Let a model "think" offline about a context before queries arrive, anticipating questions and precomputing useful inferences.
- On stateful variants of GSM-Symbolic and AIME, it cuts the test-time compute needed for the same accuracy by **about 5x**; scaling sleep-time compute raises accuracy by up to **13%** (GSM-Symbolic) and **18%** (AIME).
- Amortised across related queries on the same context (Multi-Query GSM-Symbolic), average cost per query falls **2.5x**. Works best when queries are predictable from the context. Includes a case study on an agentic software-engineering task.

## Key quotes
1. (MemFS) "Every memory edit is committed to the MemFS git repository."
2. (MemFS) "Memory subagents such as dreaming and memory doctor use git worktrees so they can update memory concurrently without blocking the main agent."
3. (Memory & dreaming) "Dreaming uses background subagents to review recent conversations, consolidate useful lessons, and update memory without interrupting your active work."
4. (Memory & dreaming, on "Agent reviews before applying") "This uses more model tokens and does not ask you for approval."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Context design: "Context is Markdown in the client's git, and nothing else"; no vector store (Deferred) | Memory is Markdown in git; no vector index by default | ✅ confirmed (same shape, from a memory-first vendor) |
| Security, Memory: learnings change only by pull request | Agents and background subagents commit memory directly, with no human approval | ⚠️ differs: review is our wall [S-334, S-339] |
| Context design: scheduled review runs on a `schedule` lane | Dreaming runs on step counts or compaction, not on a clock | ⚠️ differs in trigger, same role |

## Relevance to our framework
- **Planes:** control (context layout), observability and learning, security (memory poisoning).
- **Convergence:** Letta (memory vendor), LangChain (Context Hub, S-518), OKF (S-520) and our context design all land on **Markdown + frontmatter + git-style versioning + an index file for progressive disclosure**. That is evidence for value 4: no store to build.
- **Worktree per memory writer** is a neat isolation trick, and in our factory it is already the norm: each run, the review lane included, works on its own branch in its own sandbox (runtime).
- **Unreviewed self-editing** is the counter-pattern: an agent fooled once writes a lesson every later run trusts (security, blast radius "poison future runs"). Our human merge on `context/**` is the structural answer.
- **Sleep-time compute** gives the economics for a curator on a schedule: precomputing over stable context is cheaper than re-deriving it on every query; for us it argues for the review lane and onboarding to write summaries once, not for every run to rediscover them.
- **(a) Pattern:** knowledge as an agent-maintained git repo, background consolidation in a separate worktree, organisation-shared repo for team knowledge and skills.
- **(b) Lightest adoption:** nothing new for storage; optionally add "compaction" as a trigger idea for the review lane only when a client's runs show repeated rediscovery (deferred until named). Keep review mandatory.
- **(c) Values:** files-in-git serves *borrow proven parts* and *the client owns it* (but Letta hosts cloud memory repos, which would strain it). Self-approval strains *safe by structure* and *autonomy inside bounds* (an agent widening what later runs trust); we keep the human merge.
