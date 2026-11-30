# Polygraph by Nx: a "meta-harness" for cross-repo agent sessions (synthetic monorepo graph, linked PRs and CI, merge order, session memory), plus Nx's `configure-ai-agents`

> **Source record**
> - **ID:** S-232
> - **Author / org:** Nx (Nrwl); product site says "Built by the Nx team"
> - **Type:** platform/repository (product page and documentation)
> - **Date:** unknown (living docs, read 2026-11-29; the product is in free early access)
> - **URL:** https://docs.trypolygraph.com/ (+ pages read as Markdown: /features/cross-repo-agent-sessions, /features/cross-repo-pr-and-ci-coordination, /features/institutional-memory, /use-cases/update-backend-and-frontend, /use-cases/update-multiple-microservices, /use-cases/set-up-a-software-factory; product page https://trypolygraph.com reached via https://nx.dev/blog/nx-cloud-introducing-polygraph; Nx AI page https://nx.dev/docs/features/enhance-ai)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the six docs pages above were read in full as raw Markdown; the product page was read as extracted text; the Nx "enhance AI" page was read only through a fetch-tool summary. Not read: CLI and MCP tool references, security page, quickstart, other feature and use-case pages, and the Medium post with the ~400-line reference factory script.
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted), short quotes

## Summary
Polygraph is Nx's answer to "agents only see one repo at a time": it indexes every repository an organization can access into one dependency graph (projects, what they depend on, what they publish, which APIs they define and consume), so an agent can treat separate repos as a **synthetic monorepo** without moving code. It is explicitly not an agent but a **meta-harness** around Claude Code, Codex or OpenCode: a session has a parent agent that plans across the selected repos and delegates per-repo work to child agents; PRs and CI runs from all repos are tied to one session; downstream consumers can be tested against unreleased packages before the publisher merges; and every session is recorded as searchable "institutional memory". Its docs include worked use cases for backend+frontend changes, contract changes across microservices (consumers first, publisher last), and a "software factory" loop. It is the closest public product to our Q2 target, though all claims are vendor statements without benchmarks.

## Detailed notes

### Cross-repo sessions and the graph
- Agents work on folders and files and have no notion of a repository; Polygraph adds it. You describe the change logically and relevant repos are added to the session.
- Graph built per repo: projects, dependencies, published artifacts, APIs defined and consumed. Manual dependencies can be added in the web app when extraction misses one. Polygraph also **learns edges from sessions**: repos that are repeatedly added to the same session get linked, which the docs call the most accurate edges.
- A repo can be in a session read-only, just for context (read an API, inspect a package, compare a consumer).
- Session start: pick repos from a list, or "chat about it" and let the agent add repos as scope narrows; choose which repo hosts the parent agent, or none (host in a session folder) for coordination-heavy work such as bumping a package everywhere. Add repos mid-session by name or by relationship ("all repos that depend on `@opentui/core`").
- Parent/child agents: the parent keeps overall context and plans; child agents in auxiliary repos message each other, ask for permissions and coordinate ("agent-to-agent protocol").
- Working copies per repo: `clone` (default), `worktree` from a local clone, or `superset` (one working copy for several repos), configured in `~/.polygraph/config.json` with per-repo overrides; `polygraph session prune` cleans up. CLI: `polygraph graph`, `polygraph repo list`, `polygraph session start|add-repo|resume|search`.

### PR and CI coordination
- Agent (or `polygraph git push-branch` / `create-pr`) opens draft PRs per repo through Polygraph's own integration, not the GitHub CLI; existing/manual PRs can be associated with the session; PR status synced into one view; metadata updates via an `update_pr` MCP tool or CLI.
- "Get CI green" treats all the session's CI runs as one unit; on failure the agent decides whether the fix is local, whether the shared change breaks a downstream consumer, or whether the plan must change.
- Downstream testing before release: `pack_and_copy` MCP tool packs the publisher and installs the tarball in the consumer inside the session, so consumer CI runs before the publisher PR merges.
- Review: each PR carries session context (repos, description, sibling PRs, CI state, agent traces); a read-only adversarial review across the whole change can be seeded with debriefs of past sessions.

### Use cases (rollout order)
- **Backend + frontend:** start in the backend repo, add the frontend, point at a spec file (e.g. `PRD.md`), ask the agent to read both repos, "confirm the auth contract and the shared response type", propose one plan bullet per repo before coding, then open a PR in each repo.
- **Shared event/contract across microservices:** read every consumer before touching the publisher; open consumer PRs that tolerate the new field first; usually consumers merge first and the publisher last; keep the publisher PR as a draft, resume the session later and mark it ready.

### Institutional memory
- Sessions record transcripts, descriptions, repos, branches, PRs and linked issues; search them by topic or backwards from a commit (`git blame` → session). The docs contrast this episodic memory with hand-maintained semantic memory (`CLAUDE.md`/`AGENTS.md`, built-in agent memory, notes servers), which they say rots: a stale note sends the agent the wrong way "with full confidence".

### "Set up a software factory" use case
- Loop: find work (e.g. issues labeled `factory`) → debrief from issue and past sessions → start session with relevant repos → implement → adversarial review for non-trivial changes → linked draft PRs with CI verified → record decisions → close issue and link session. Humans set intent and review outcomes; route only end-to-end-capable work through the factory.

### Nx in-repo (from the Nx "enhance AI" page, summary only)
- `npx nx configure-ai-agents` writes CLAUDE.md/AGENTS.md with workspace-specific guidance, installs agent skills (explore workspace, generate code, run tasks, monitor CI, link packages) and connects the Nx MCP server; the project graph tells agents which apps/libs exist, how they depend on each other, ownership via tags, and which projects a change affects.

## Key quotes
1. "Think of it as a synthetic monorepo, one working set spanning repos that stay where they are." (Cross-repo agent sessions)
2. "Polygraph itself isn't an agent." (Cross-repo agent sessions)
3. "a change touching five repos behaves as closely as possible to a change touching one" (Cross-repo PR and CI coordination)
4. "Usually the publisher merges last and consumers first, so consumers tolerate the new field before it appears on the wire." (Update multiple microservices)
5. "A software factory is a workflow, not a product." (Set up a software factory)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Uber grounds agents in a dependency graph (S-029) | Polygraph builds an org-wide repo graph (packages and APIs) and adds edges learned from session co-occurrence | ✅ consistent, extends to polyrepos |
| Our layer stays thin; processes live in skills (ADR-0003) | Polygraph positions itself as harness infrastructure around existing agents, with procedures such as `session-debrief` and `adversarial-review` exposed as skills | ✅ consistent |
| Third-party coverage claims cross-repo changes are not atomic | The docs read here give no atomicity guarantee; they handle it with merge ordering and draft PRs | ⚠️ not stated as a limitation, but no mechanism given |

## Relevance to our framework
- **(a) Assessing/onboarding an existing codebase:** onboard a *portfolio* by indexing repos into a graph (projects, deps, published artifacts, APIs) and allow manual edges where extraction fails. An assessment skill could emit exactly this graph per client.
- **(b) Declaring stacks and apps as code:** the graph should be *derived*, with a small declared override (manual edges). In `.factory/`, an `apps` list with `repo`, optional `path`, and `dependsOn`/`provides`/`consumes` for edges the scanner can't see; derived data stays out of the files (Design rule 1, no `status`).
- **(c) Sharing context across apps:** a cross-app work item = one session, many repos (some read-only), one parent plan, per-repo child agents, one CI view, linked PRs. Record each session and make it searchable as factory memory, separate from hand-written instruction files.
- **(d) Stack-agnostic:** sits around any harness (our Runner `harness.type` already abstracts this); downstream validation via pack-and-install generalizes to any package ecosystem.
- **Fit with `.factory/`:** the **merge-order rule** (consumers first, publisher last, publisher held as draft) is a policy-worthy invariant for contract changes and should be in a `cross-repo-change` skill with a Policy check; "route only work agents can carry end to end" matches our lanes model.
