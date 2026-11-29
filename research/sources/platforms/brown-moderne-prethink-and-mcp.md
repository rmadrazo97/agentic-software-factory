# Moderne agent tools: Prethink (pre-resolved codebase context in `.moderne/context/`) and the Moderne MCP server (LST-backed search and refactoring)

> **Source record**
> - **ID:** S-225
> - **Author / org:** Moderne (maintainer of OpenRewrite)
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** unknown (docs undated; current as retrieved)
> - **URL:** https://docs.moderne.io/user-documentation/agent-tools/prethink ; https://docs.moderne.io/user-documentation/moderne-cli/how-to-guides/cli-prethink ; https://docs.moderne.io/user-documentation/agent-tools/mcp/overview/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 the three pages were read through a summarising fetch (WebFetch), not as raw text; quotes below are as returned by that fetch. Not read: agent chat, skills, remote MCP server, security pages; OpenRewrite LST docs.
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted)

## Summary
Moderne builds on OpenRewrite's **Lossless Semantic Tree (LST)**, a type-attributed syntax tree that keeps formatting, and exposes it to coding agents in two ways. **Prethink** is an OpenRewrite recipe run that writes "pre-resolved" structured context into each repository's `.moderne/context/` (CSV data with Markdown schema descriptions: service endpoints, database connections, external calls, messaging, dependency graphs, test-to-code mapping, test gaps, code-quality metrics, code smells, CALM and Mermaid architecture diagrams) and updates `AGENTS.md`/`CLAUDE.md`/`.cursorrules`/`copilot-instructions.md` with a table pointing to it, so agents discover context progressively instead of inferring architecture from raw code. The core is deterministic recipes; optional LLM "comprehension" adds class and method descriptions cached by source checksum. The **MCP server** (local, experimental; or remote on the platform) gives agents indexed search, semantic queries (types, method calls, implementations), IDE-grade renames and recipe execution. Moderne itself warns that agents call these tools inconsistently and recommends starting with skills.

## Detailed notes

### Prethink: what is generated
- Architecture: service endpoints, database connections, external service calls, messaging; API contracts per endpoint; FINOS CALM architecture JSON, `architecture.md`, Mermaid diagrams; coding conventions and error-handling patterns.
- Quality: method/class/package metrics (complexity, cohesion, coupling, stability, dependency cycles); code smells (God Class, Feature Envy, Data Class) with severity and metric evidence.
- Tests: test gaps (untested methods ranked by risk), test quality issues (flaky, silent-failure, "ghost" tests), test-to-implementation mapping.
- Dependencies: resolved graphs including transitive dependencies.
- Example files: `service-endpoints.csv`, `method-quality-metrics.csv`, `code-smells.csv`, `test-gaps.csv`, `test-mapping.csv`, `dependency-list-report.csv`, `database-connections.csv`, `calm-architecture.json`.
- Languages: Java/JVM (Spring MVC, JAX-RS, JPA, Kafka…), Node/TypeScript (Express, NestJS, Prisma, Jest…), Python (Django, FastAPI, Flask, pytest).

### Prethink: how
- One starter recipe (`io.moderne.prethink.UpdatePrethinkContextStarter`) runs dozens of discovery recipes in phases over the LST. The starter does not use AI; it estimates token counts per method so users can judge comprehension cost. Optional bring-your-own-LLM comprehension builds a knowledge graph and descriptions, cached by SHA-256 of source so only changed code is re-described.
- Open-source building blocks (`org.openrewrite.recipe:rewrite-prethink`) allow custom discovery recipes; Moderne module is preconfigured.
- `UpdateGitignore` lets `.moderne/context/` be committed; `UpdateAgentConfig` writes references into existing agent instruction files, creating `CLAUDE.md` if none exists.
- CLI flow over a directory of many cloned repos (synced with `mod git sync` from a CSV or an organization): `mod build <dir>` (LSTs) → install recipe jars → `mod run <dir> --recipe …Starter` → `mod git apply/commit/push <dir> --last-recipe-run` → open PRs. Guidance: start with a small subset of repos; regenerate in CI, weekly, or after major refactors and dependency updates.

### MCP server
- Local server (`mod mcp`) must start inside a git repo; builds a Trigrep text/structural index and LSTs in the background; tools appear as builds finish.
- 19 tools in groups: indexed search (`trigrep_search`, `trigrep_structural_search`, `grep`); semantic search (`find_types`, `find_methods`, `find_annotations`, `find_implementations`, `symbols_overview`); editing (`change_type`, `change_method_name`, `pattern_replace`); recipes (`edit_code`/`analyze_code` to find a curated recipe, `learn_recipe`, `run_recipe`, `query_datatable` with SQL over recipe data tables); status (`build_info` reports build tool and compile/test commands for Gradle, Maven, Bazel, npm, .NET; `build_status`; `lst_status`).
- Scope: local server = repos checked out on the workstation; for an entire code estate, Moderne points to its agent chat on a synced organization or the remote server over repos ingested into a tenant.
- Caveats stated by Moderne: agents don't call the tools consistently; tools overlap with built-in search so agents skip them; agent updates change tool selection; treat the local server as an experiment. Skills (workflow guidance, no LST needed) are recommended first, MCP added on top.

## Key quotes
- "Instead of forcing AI agents to infer your architecture from raw code, Prethink provides pre-resolved knowledge" (Prethink page)
- "Re-run the recipe as your codebase evolves so your AI agents always have current, accurate context." (Prethink page)
- "While the tools work, agents don't call them consistently." (MCP overview)
- "Start with the skills. They work on their own and teach agents the recipe development workflow." (MCP overview)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — | No prior Moderne/OpenRewrite records | — |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase:** run a deterministic discovery pass at onboarding that commits structured facts (endpoints, data stores, dependency graph, test gaps, hotspots) next to the code, then link them from `AGENTS.md`. This is cheaper and more trustworthy than LLM-written prose, and it doubles as an assessment report (test gaps, smells) for the client.
- **(b) Declaring stacks and apps as code:** endpoints, external calls and messaging in CSV are effectively a *derived* app/integration inventory; the factory can generate it rather than ask humans to declare it, and keep human declaration for intent only.
- **(c) Sharing context across apps:** running one recipe across a directory of many repos produces the same context shape in each, and service endpoints plus external calls across repos are the raw material for a cross-app integration map (which client calls which server). CALM gives a standard architecture format for that map.
- **(d) Stack-agnostic:** the pattern (deterministic extractors per language family + one shared output schema + links from agent instruction files) is stack-agnostic even though each extractor is not. Our factory should standardise the output schema and let packs provide per-stack extractors.
- **Fit with `.factory/`:** a pack skill (`context-refresh`) with per-stack scripts writing to a fixed folder (e.g. `.factory/context/` or `docs/agents/`), run by a scheduled lane that opens a PR when context changes; MCP tooling only as an optional `tools:` entry, given the vendor's own warning about inconsistent tool use.
