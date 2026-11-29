# Serena ("The IDE for Your Coding Agent", oraios/serena): README, "The Project Workflow" (project config, indexing, onboarding and memories, multiple projects) and the onboarding prompt template

> **Source record**
> - **ID:** S-244
> - **Author / org:** Oraios AI (oraios/serena)
> - **Type:** platform/repository: open-source MCP server (folder: `platforms/`)
> - **Date:** living documentation, undated; current as retrieved (README mentions Serena v2 with a REPL-based agent interface)
> - **URL:** https://github.com/oraios/serena (README, `LICENSE`, `src/serena/resources/config/prompt_templates/simple_tool_outputs.yml`); https://oraios.github.io/serena/02-usage/040_workflow.html (source `docs/02-usage/040_workflow.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README and the Project Workflow page read in full, the onboarding prompt template read; the memories, configuration, tools and evaluation pages were not read, so the self-reported agent evaluation is noted but not checked
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (Serena application GPL-3.0-or-later; its SolidLSP language-server client is MIT)

## Summary
Serena is an MCP server that gives any coding agent IDE-like, **symbol-level** tools (find symbol, file outline, find references, rename, replace symbol body, insert before/after symbol, diagnostics) instead of line numbers and text search. It is stack-agnostic by delegating to **language servers (LSP)** through an abstraction layer (SolidLSP) covering 40+ languages, or alternatively to a paid JetBrains plugin with richer refactorings. Its **project workflow** is directly about onboarding codebases: create a project (languages auto-detected from source files), optionally **index** it to pre-cache symbols for large repos, and run an **onboarding** step in which the agent writes durable memories in a fixed layout (`core`, `tech_stack`, `suggested_commands`, `conventions`, `task_completion`, and per-module memories for distinct modules such as frontend/backend). For several apps it offers two options: a monorepo folder (or symlinked one) opened as one multi-language project, or **external project access** from a primary project (read-only or full), backed by a project server that spawns language servers per project.

## Detailed notes

### What it provides (README)
- Semantic retrieval, editing, refactoring and debugging tools, "akin to an IDE's capabilities", exposed via MCP to clients such as Claude Code, Codex, OpenCode, Gemini CLI, IDE assistants and desktop apps.
- "Agent-first tool design": high-level abstractions instead of line numbers or primitive patterns, said to make agents faster and more reliable in large, complex codebases.
- **Backends:** language servers via LSP (default, free; support for over 40 languages listed, from Ada to Zig, including config languages such as Terraform, YAML, Nix, Rego) or the Serena JetBrains plugin (paid; uses the IDE's analysis).
- **Capability matrix (LSP backend):** find symbol, symbol overview, find referencing symbols, find declaration (generally not for external dependencies), find implementations (some languages only), query external projects, diagnostics; rename symbols; replace symbol body, insert before/after symbol, safe delete. Move, inline, type hierarchy, dependency search and debugging are JetBrains-only.
- Basic file/search/shell tools exist but are disabled by default inside harnesses (Claude Code, Codex) that already provide them.
- A simple memory system "for long-lived agent workflows", often combined with `AGENTS.md`; can be disabled.
- Layered YAML configuration: global, launch CLI, per-project (with local overrides), context (per client) and composable "modes".
- The README quotes self-reported verdicts from agents (Claude Code, Codex CLI, Copilot CLI) after an evaluation of about 20 routine tasks; methodology is on a docs page we did not read.

### Project workflow (040_workflow.md)
- Steps: project creation → activation → onboarding (creating memories) → coding tasks.
- **Creation:** `serena project create`; for an existing project the languages are detected from source files and the main language activated, prompting if several are found; `--language` for empty projects; `--index` to index immediately.
- **`.serena/project.yml`** (versioned with the project; `project.local.yml` for git-ignored overrides): project name, language servers to spawn, language backend, encoding, ignore rules, write access, LSP workspace folders, an initial prompt, a shell command run on activation, and the tools and modes to use.
- **Indexing:** `serena project index` pre-caches symbol information to avoid delays on first use in larger projects; afterwards updated automatically when files change.
- **Activation:** by asking the LLM ("Activate the project …") or at server start with `--project`; single-project contexts such as `claude-code` disable switching.
- **Onboarding and memories:** on first start for a project, Serena runs an onboarding process to store memories it can draw on later; memories reference each other with `mem:NAME`, kept in sync on rename, with `serena memories check` for stale references.
- **Preparing a project:** works best on well-structured code (poorly on "God classes"); type annotations help in dynamic languages; start from a clean git state so the agent can read its own `git diff`; Serena cannot use a debugger (LSP backend), so it relies on logs, linting and tests, and tasks should start with lint and tests passing.
- **Multiple projects:**
  - One agent, several related projects: make a **monorepo folder** containing all of them (symlinks allowed) and open it as one project, enabling all languages.
  - Or keep a primary project and enable **external project access** (modes `ext-readonly` / `ext-full` in the REPL interface; `query_project` + `list_queryable_projects` in the legacy interface). The other project must be a known Serena project; with LSP, a `serena start-project-server` process spawns language servers for accessed projects.
  - Several agents on one project: run Serena in HTTP mode and share one instance (and its language servers).
  - Several agents on different projects: one Serena instance per project.

### Onboarding prompt (simple_tool_outputs.yml, `onboarding_prompt`)
- Tells the agent it sees the project for the first time and must assemble "durable, non-obvious information" into memory files for future agents; read the `memory_maintenance` memory first (style and update thresholds).
- Target layout: `mem:core` (top-level source map and project-wide invariants), `mem:tech_stack` (languages, frameworks, build tools, package manager, version pins), `mem:suggested_commands` (dev, test, lint, format, run entrypoints, plus OS-specific shell differences), `mem:conventions` (style, naming, type hints, design patterns), `mem:task_completion` (exact commands to run when a task is done).
- If the project has clearly distinct modules (e.g. frontend/backend), create per-module `mem:<module>/core` memories.
- Read only the files needed; ask the user if essential information is missing; onboarding is complete only when every memory has actually been written.

## Key quotes
1. "Serena's **agent-first tool design** involves robust high-level abstractions, distinguishing it from approaches that rely on low-level concepts like line numbers or primitive search patterns." (README)
2. "Language servers implementing the language server protocol (LSP) — the free/open-source alternative which is used by default." (README, Programming Language Support)
3. "For an existing project, the programming languages will be detected based on the source files present, and the main language will be activated automatically." (Project Workflow, Explicit Project Creation)
4. "Your task is to assemble durable, non-obvious information about the project and write it to memory files that future agents will consult." (onboarding prompt template)
5. "If the projects are strongly related, create a **monorepo folder** that contains all the projects as sub-folders, and open that monorepo folder as a project in Serena." (Project Workflow, Multiple Projects)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| `/verify` cold-starts from README/package.json/Makefile and persists the recipe as a project skill (S-149) | Serena's onboarding does the same for commands and conventions, persisting them as memories (`suggested_commands`, `task_completion`) rather than as a skill | ✅ consistent (different storage) |
| OpenAI's AGENTS.md as a short map into deeper docs (S-020) | Serena's `mem:core` is a "top-level source map" with references to focused memories, including per-module ones | ✅ consistent |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase.** Serena's onboarding layout is a ready checklist for our onboarding skill's output: source map and invariants, tech stack with version pins, commands (dev/test/lint/run), conventions, "definition of done" commands, and **one sub-map per module/app**. We would write these as committed files reviewed in the onboarding PR (S-242 pattern) rather than as hidden memories. Indexing up front is the large-repo step.
- **(b) Declaring stacks and apps as code.** `.serena/project.yml` (languages, language servers, ignore rules, write access, activation command, tools) is close to what a per-app entry in `.factory/` needs; its versioned file + git-ignored local override is a clean split for client vs. developer settings.
- **(c) Sharing context across apps.** Two concrete options for multi-app factories: one workspace folder containing all apps (symlinks across repos) with all languages enabled, or a primary app plus **read-only access to sibling apps' symbols** through a shared project server. The second matches our "centralised context" goal while keeping write scope to one app; shared HTTP mode lets several agents reuse one set of language servers.
- **(d) Staying stack-agnostic.** LSP is the broadest neutral semantic layer (40+ languages through one client abstraction), and Serena shows it can be served to any harness via MCP; tree-sitter maps (S-243) remain the fallback where no language server works.
- **Fit with `.factory/`:** register a semantic-code MCP server as a tool name in Agent `tools`, with external-project access mode (`readonly` vs `full`) bounded by Policy; the onboarding prompt structure belongs in a `core:onboard` skill.
