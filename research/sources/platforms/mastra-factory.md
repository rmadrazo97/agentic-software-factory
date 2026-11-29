# Mastra Factory

> **Source record**
> - **ID:** S-042
> - **Author / org:** Mastra (Kepler Software, Inc.)
> - **Type:** product page (product docs) + repository
> - **Date:** announced 2026-07-27 (blog "Announcing Mastra Factory"); docs current as retrieved
> - **URL:** https://factory.mastra.ai/ (full docs: https://factory.mastra.ai/llms-full.txt); announcement https://mastra.ai/blog/announcing-mastra-factory; code in https://github.com/mastra-ai/mastra (directories `mastracode/factory` = npm `@mastra/factory`, `mastracode/mastra-factory` = npm `create-factory`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (complete docs via llms-full.txt; announcement post via fetch summary; license from repo LICENSE.md and npm registry metadata)
> - **Cited in:** landscape/03 (row "Mastra Factory")
> - **Content policy:** notes only (docs and blog copyrighted; the code is Apache-2.0 but no code is reproduced here)

## Summary
Yes, a "Mastra Factory" product exists. It is an open-source (Apache-2.0) TypeScript software factory built on the Mastra agent framework and its "Mastra Code" coding agent. A **Factory Server** (its own project and Git history, separate from the target repositories) provides a web UI and coordinates work: issues arrive from GitHub/GitLab/Linear/Jira/incident.io/Slack, move across configurable **boards** of phases with **rules**, and are worked by agent **sessions**, each in its own **sandbox**, ending in pull requests that get their own review cards. Auth, storage and sandboxes are pluggable and independently configurable, and the whole thing can run on Mastra's platform, as a local server with platform resources, or fully self-hosted.

## Detailed notes

### Positioning (announcement, 2026-07-27)
- "From issue to production, run by agents": specialized agents triage issues, write and validate code, release changes, update docs, monitor production; integrates with GitHub, Linear, Slack. Built around explicit gates for intake, triage, planning, building, review and completion. Mastra supplies typed workflows, memory, scheduling, tools and observability. Mastra also runs a "Custom Factory" program (forward-deployed engineers co-building a factory in the customer's stack; seen in search results only, page not read).

### Architecture and concepts (docs)
- **Factory project** = server configuration and dependencies, kept in its own directory; created with `npm create factory@latest <name>` (flag `--no-platform` for self-host). **Target repository** = code the agents change; Factory clones it into an isolated sandbox per session and "never edits your local checkout".
- Components: Factory Server (web UI + coordination), Auth, Sandboxes, Storage. Used from web/mobile browser or Slack.
- **Sessions**: each runs a coding agent built on **Mastra Code**; observational memory condenses long conversations; each session gets its own sandbox and can expose an **app preview**. On Mastra platform, sessions can use Mastra Connect tools (destructive and GitHub/GitLab tools excluded because Factory's own tools handle repo access/review).
- **Work items** (issue cards on the Work board) and **Review items** (separate cards for PR review, with their own session). Default Work board: Intake -> Planning -> Building -> Review -> Done.
- **Boards and rules**: phases have kinds Resting / Working / Terminal. A Working phase starts an agent only if it has a **skill**; per phase you set skill, session name (shared or separate sessions per card), instructions, a **Goal** (a goal judge keeps the agent working until "done" is met, with optional run limit), and "Start on its own" (autonomous start, optionally conditional). Rules handle arriving work and card moves; routing decides which board receives an item.
- **Default human checkpoints**: starting a run (unless the phase self-starts), accepting a task before planning/building, approving a plan before implementation, merging a PR. Progress visible in Overview, transcripts and an **Audit log**.
- **Custom skills** (UI or skill files), a security-review section, **health metrics**.
- **Sandboxes**: per-repo Setup/Teardown commands, pre-clone for multi-repo factories, working directory (default `/workspace`), resources/Docker settings and env vars on platform sandboxes, local execution, or any other Mastra sandbox provider via a sandbox callback.
- **Storage**: PostgreSQL or libSQL/Turso (or other providers). **Auth**: Mastra platform by default, or any provider supporting Server and Studio auth; `null` for local dev.

### Factory-as-code
- The server is a TypeScript app: `new MastraFactory({ storage, auth, sandbox, scorers, coAuthor, vector, knowledge, ... })`, then `new Mastra(await factory.prepare())`. Scorers for the Factory code agent are a constructor option (none by default).
- Boards are normally edited in the UI and stored as data, but can be written from code with `factory.upsertBoard()` when definitions should live in version control; integration events and tool-result reactions can also be overridden in code. So: infra and composition are code-first; process (boards/rules) is UI-first with a code path.

### Models / neutrality
- Any provider via API key or supported subscription sign-in, at personal or organization credential scope (encrypted at rest); default model per factory. **Mastra Gateway** offers one connection to many providers billed in Mastra credits.

### Deployment options
- Fully on Mastra platform; local server with platform resources (auth, PostgreSQL, cloud sandboxes); fully self-hosted (own auth, storage, sandbox providers). Each piece independently swappable.

### Licensing and pricing
- `@mastra/factory` and `create-factory` npm packages: Apache-2.0. The mastra monorepo is Apache-2.0 except directories named `ee/`, which use a separate enterprise license. Platform/gateway usage billed in Mastra credits; no price list read.

## Key quotes
1. "Mastra Factory is an open-source software factory." (Get started)
2. "Factory clones that repository into an isolated sandbox for each session, then makes changes there and opens pull requests. It never edits your local checkout." (What's Factory?)
3. "Authentication, storage, and sandboxes can each be configured independently." (Get started)
4. "Software production is becoming a hierarchy of loops." (Announcement blog)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Open-source framework for software factories | Mastra Factory is an open-source software factory built on Mastra | ✅ confirmed |
| TypeScript, Apache 2.0 | `@mastra/factory` and `create-factory` are Apache-2.0 TypeScript packages; monorepo has `ee/` directories under a separate license | ✅ confirmed (note the `ee/` carve-out) |
| Factory server decoupled from repositories | Factory project lives in its own directory/Git history, separate from target repos; repos cloned into per-session sandboxes | ✅ confirmed |
| Swappable sandboxes, auth and models | Auth, storage and sandboxes configured independently; any Mastra sandbox provider; multiple model providers or Mastra Gateway | ✅ confirmed (storage is also swappable) |
| Higher initial setup overhead than turnkey SaaS | Not stated; a hosted "Deploy on Mastra platform" path exists, while self-host requires own auth/storage/sandboxes | ⚠️ opinion; partly true only for the self-host path |

## Relevance to our framework
- Closest **open-source** reference implementation of a configurable software factory; useful as a build-vs-adopt baseline and as a component source (sandbox abstraction, board/phase/rule model, goal judge, per-session sandboxes with setup/teardown).
- **Process modeling**: phase kinds (resting/working/terminal) + skills + "start on its own" + goal judges is a compact, transferable model of autonomy levels per lifecycle stage.
- **Factory-as-code gap**: boards are data by default; only optionally code (`upsertBoard`). Our framework should decide whether process definitions are first-class versioned artifacts (Warp-style) or runtime data (Mastra-style).
