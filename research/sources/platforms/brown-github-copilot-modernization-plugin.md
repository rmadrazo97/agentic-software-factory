# GitHub Copilot modernization: the Copilot CLI plugin (`microsoft/github-copilot-modernization`: assess → plan → execute, rulebook, batch `repos.json`) + Microsoft Learn pages on assessment and plan customisation

> **Source record**
> - **ID:** S-226
> - **Author / org:** Microsoft (GitHub Copilot modernization / "app modernization")
> - **Type:** platform/repository: open-source plugin repository + product documentation (folder: `platforms/`)
> - **Date:** plugin v1.24.0 (from `plugin.json`, `main` as cloned); Learn CLI page "Last updated 2026-06-02"; other Learn pages undated
> - **URL:** https://github.com/microsoft/github-copilot-modernization ; https://learn.microsoft.com/en-us/azure/developer/java/migration/github-copilot-app-modernization-for-java-copilot-cli ; https://learn.microsoft.com/en-us/azure/developer/github-copilot-app-modernization/customize-modernization-plan ; https://learn.microsoft.com/en-us/azure/developer/java/migration/migrate-github-copilot-app-modernization-for-java-working-with-assessment
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ README, `plugin.json`, `skills/batch-modernization/SKILL.md` (first ~140 lines) and `references/repos-json-compatibility.md`, `skills/analyzing-architecture/SKILL.md` (first ~70 lines), and the heads of the knowledge-graph, constitution and sharing-learnings skills read; the three Learn pages read in full (text extracted from HTML). 🟡 Not read: the agent files, most of the ~230 files (other skills, schemas, scripts), the VS Code extension docs beyond the assessment page.
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (plugin repository is MIT-licensed; Learn pages are copyrighted)

## Summary
Microsoft ships its legacy-modernization agent as an open (MIT) **Copilot CLI plugin**: one user-facing `modernize` orchestrator routes to coordinators and executor agents through a three-phase **assess → plan → execute** pipeline for Java and .NET (assessment also detects JS/TS). Assessment runs locally (AppCAT, npm-check-updates, advisory checks; six "document facts": architecture, dependencies, API contracts, data, configuration, business workflows; plus CVE and six CWE reviews) and writes reports under `.github/modernize/`. Planning merges the assessment with an optional **rulebook** (`.github/modernize/rulebook/*.md`: target architectures, upgrade standards, guardrails) whose rules override assessment recommendations, and writes `plan.md` + `tasks.json`. Execution routes tasks to specialised executors with build/test self-verification, retries and per-task commits. A **batch mode** reads `.github/modernize/repos.json`, a declarative list of repositories (URL or path, branch, `include_paths`) grouped into `apps`, and runs a deterministic, schema-validated control plane over many repos. The IDE extension adds configurable assessments (domains, coverage, target runtime/compute/OS) and importable/exportable reports.

## Detailed notes

### Workflow and entry points (README, Learn CLI page)
- Install: `copilot plugin marketplace add microsoft/github-copilot-modernization` then `copilot plugin install …`; run `copilot --agent=github-copilot-modernization:modernize` (add `--allow-all` for unattended). Only `modernize` is user-invocable; a 3-level hierarchy (orchestrator → coordinators → executors).
- Workflows: broad intent ("modernize my application") runs all three phases; a specific task skips assessment; "execute the plan" runs an existing plan; headless with `--allow-all`.
- Capabilities: Java upgrades (8→11→17→21→25, Spring Boot 2→3, javax→jakarta), Azure migrations (Service Bus, Azure SQL, Redis, Key Vault, App Insights, Managed Identity), CVE fixing (Maven, NuGet), rearchitecture (monolith→microservices, WinForms/JSP→SPA, module extraction), deployment to Azure.
- Phase 3 executors query an "App Modernization MCP server" knowledge base for migration patterns; assessment does not call it.

### Rulebook (README)
- Any Markdown in `.github/modernize/rulebook/`; no fixed names; the orchestrator infers purpose from content. Policy types: target architectures, upgrade standards, guardrails (prohibited tech, auth standards), coding standards, migration strategy (6R preferences, phasing). Built-in defaults apply without a rulebook (e.g. Java 17+, Managed Identity, Bicep).

### Plan and customisation (Learn)
- `plan.md` sections: project header, Technical Framework (detected), Overview, Migration Impact Summary (app × original service → Azure service, auth), Open Questions & Questionnaire. The task list lives in a companion `tasks.json` (`.metadata/tasks.json` in the IDE flow).
- Customise by prompting Copilot to regenerate, not by hand-editing `plan.md`, because hand edits don't update `tasks.json`. Scope types: Upgrade, Migration to Azure, Containerization, Deployment. Default questionnaire: deployment target, integration testing, containerization. Tasks are created only where the agent has a matching skill/pattern; otherwise a warning is added and the step stays manual. Add "Guidelines" (constraints, conventions, links to internal docs) to steer execution.

### Assessment (Learn)
- Recommended vs custom assessment; domains Java Upgrade, Cloud Readiness, Security (ISO 5055); coverage levels (issues; + technologies; + dependencies); targets (OpenJDK 11–25; App Service/AKS/Container Apps; Linux/Windows; containerization).
- Report: application info, issue summary, issues by criticality (Mandatory, Potential, Optional) with files and line counts, dependencies, technologies grouped by function, insights. Reports per run are kept for history; import/export (including AppCAT `report.json` and Dr. Migrate context files) so others can review without re-running.

### Batch mode and `repos.json` (repository)
- V1: array of `{name, url|path}`. V2: `{producer?, repos: [{name, url|path, branch?, include_paths?}], apps?: [{identifier, repos: [...]}]}`. Names unique case-insensitively; HTTPS/SSH URLs only, credentials stripped; `include_paths` make each project path a separate **execution unit**; `apps` are grouping metadata; unknown fields preserved, secret-like ones redacted.
- Preflight states per unit: `ready`, `needs_attention` (dirty workspace, non-git), `blocked` (missing path, origin/branch mismatch, path escape).
- Deterministic scripts (resolve, clone, inspect, state, validate) never call agents or edit source; a lease-based session dispatches one phase invocation at a time; results are schema-validated and "never convert it to success based on agent prose". At the time read, batch Planning/Execution "remain disabled" (batch assessment only).

### Architecture analysis and shared knowledge (skills)
- `analyzing-architecture` produces per-unit sharded YAML (unit graph, behaviour, bindings, wire contracts, shared modules, cross-unit state, seams, migration boundary) plus global prose (project structure, tech stack, data model). Principles include: produce only artifacts that prevent a named failure mode; `source_loc: path:line` as identifier; evidence, never fabricated scores; "analyze observes; design decides".
- `building-java-knowledge-graph`: tree-sitter-based JVM knowledge graph, skipped gracefully if prerequisites are missing.
- `setting-up-constitution`: governance doc derived from structure, build files, config and docs, explicitly not from reading source files.
- `sharing-learnings`: git-tracked `learnings/<role>/<slug>.md` consumed at preflight and produced at completion by every worker.

## Key quotes
- "Rulebook constraints override assessment recommendations" (README, Enterprise Modernization Intent)
- "Direct edits to plan.md don't update the companion tasks.json file that drives execution" (Learn, Customize the modernization plan)
- "never convert it to success based on agent prose" (`skills/batch-modernization/SKILL.md`, step 7)
- "Produce **only** artifacts that reduce a named failure mode." (`skills/analyzing-architecture/SKILL.md`, Purpose)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — | No prior records on GitHub Copilot modernization | — |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase:** copy the shape: a local, deterministic-first assessment that writes a versioned report into the repo (`.github/modernize/assessment/...`), a plan as a human-readable file plus a machine task list, then execution with self-verification and per-task commits. Assessment reports are importable/exportable so a consultant can assess once and share.
- **(b) Declaring stacks and apps as code:** `repos.json` v2 is the closest public precedent for our missing "apps" declaration: repos by URL/path and branch, `include_paths` for sub-projects as separate execution units, `apps` grouping several repos into one application, and strict validation with preflight states. A `.factory/` `kind: App` (or a `spec.apps` list on Factory) could follow it nearly field for field.
- **(c) Sharing context across apps:** the rulebook is shared, prose-first policy that overrides per-repo findings; git-tracked learnings shared across workers and runs; per-unit sharded architecture artifacts plus global indexes (`unit_graph`, `wire_contracts`, `cross_unit_state`) are a concrete format for context that spans clients and servers.
- **(d) Stack-agnostic:** the plugin itself is stack-specific (Java/.NET, Azure targets), but the stack lives in skills and the MCP knowledge base; the orchestrator, plan format, batch control plane and rulebook are generic. That is the same split as ours: thin control plane, stack knowledge in packs.
- **Fit with `.factory/`:** rulebook ≈ prose guardrails that a Policy cannot express (a pack skill `references/` or `.factory/skills/<org>-standards/`); the deterministic batch control plane validating agent output against schemas supports our "missing data fails closed" rule; `plan.md` + `tasks.json` drift warning argues for one source of truth per artifact.
