# CrewAI docs: Agents, Crews and Tasks (JSONC project configuration and classic `agents.yaml` / `tasks.yaml`)

> **Source record**
> - **ID:** S-194
> - **Author / org:** CrewAI, Inc. (repository `crewAIInc/crewAI`)
> - **Type:** platform/repository (docs in the repository)
> - **Date:** docs `edge` version at commit `a66cefd` (2026-11-29); the changelog entries "Update installation and quickstart documentation for JSON-first crew projects" appear under Jun 17 and Jun 25, 2026
> - **URL:** https://github.com/crewAIInc/crewAI/tree/main/docs/edge/en/concepts (`agents.mdx`, `crews.mdx`, `tasks.mdx`), `docs/edge/en/learn/using-annotations.mdx`, `docs/edge/en/changelog.mdx`; published at https://docs.crewai.com/en/concepts/agents
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the configuration sections of the agents, crews and tasks pages, the classic YAML example in "Using Annotations", and the relevant changelog lines were read. Not read: flows JSON definitions in depth (only a grep), the CrewAI AMP/enterprise deployment docs.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** repository is MIT-licensed (Copyright 2025 crewAI, Inc.); notes plus short snippets.

## Summary
CrewAI was the best-known example of YAML-defined agents (`config/agents.yaml` + `config/tasks.yaml` bound to Python by `@CrewBase` decorators). The current docs have moved new projects to a **"JSON-first" layout**: one `agents/<name>.jsonc` file per agent and a `crew.jsonc` that lists agents by name, defines ordered tasks, the process type and default `inputs`. The classic YAML layout remains supported via `--classic`. Agents are defined by **role, goal and backstory** with `{placeholder}` interpolation; tools are referenced by registry name (`"SerperDevTool"`), by `custom:<name>` (loads `tools/<name>.py`), or Python callbacks by `{"python": "module.attribute"}`. The docs warn that loading a JSON crew can execute local Python code. No published JSON Schema, versioning field or package mechanism was found in the pages read.

## Detailed notes

### JSON-first layout (default for `crewai create crew <name>`)
- `crew.jsonc` (or `crew.json`) at the project root; each string in `agents` resolves to `agents/<name>.jsonc`, then `agents/<name>.json` (JSONC wins if both exist). JSONC allows comments and trailing commas.
- `crew.jsonc` fields: `name`, `agents` (names), `tasks` (ordered list), `process` (`sequential` or `hierarchical`), `verbose`, `memory`, `cache`, `max_rpm`, `planning`, `planning_llm`, `manager_llm`/`manager_agent` (the manager can be an agent file not in `agents`), `function_calling_llm`, `output_log_file`, `stream`, `tracing`, kickoff callbacks, and `inputs` (defaults for `{placeholders}`; `crewai run` prompts for missing ones).
- Agent file fields: any public `Agent` field, commonly `role`, `goal`, `backstory`, `llm` (`provider/model`), `tools`, `function_calling_llm`, `guardrail`, `step_callback`, and a `settings` block for behaviour flags (`verbose`, `allow_delegation`, `max_iter`, `max_rpm`, `memory`, `cache`, `planning_config`, …); values in `settings` take precedence over top-level duplicates.
- Task entries: `description` and `expected_output` required; `agent` must match a listed agent; `context` lists **prior** task names (forward references rejected); others include `output_file`, `tools`, `human_input`, `async_execution`, `guardrail(s)`, `guardrail_max_retries`, `markdown`, `input_files`, `output_json`/`output_pydantic`/`response_model`; `"type": "ConditionalTask"` with `condition`.
- Code references: `{"python": "module.attribute"}` for callbacks and classes; `"custom:<name>"` loads `tools/<name>.py` at runtime. Built-in tools by class name.

### Classic layout (`--classic`)
- `config/agents.yaml` (keyed by agent id with `role`, `goal`, `backstory`, `llm`, `tools`, flags) and `config/tasks.yaml`, loaded by `@CrewBase` (paths overridable via `agents_config`/`tasks_config`); `@agent`, `@task`, `@crew` decorated methods wire YAML entries to Python objects (`config=self.agents_config['researcher']`). Missing files fall back to empty dicts.

### Example (MIT, `crews.mdx`)
```jsonc
{
  "name": "Market Research Crew",
  "agents": ["researcher", "analyst"],
  "tasks": [
    {"name": "research", "description": "Research {topic} ...",
     "expected_output": "Structured research notes about {topic}.", "agent": "researcher"},
    {"name": "analysis", "description": "Analyze the research ...",
     "expected_output": "A markdown report ...", "agent": "analyst", "context": ["research"]}
  ],
  "process": "sequential",
  "inputs": {"topic": "AI Agents"}
}
```

## Key quotes
1. "Each string in `agents` resolves to `agents/<name>.jsonc` first, then `agents/<name>.json`." (Crews, JSONC Configuration)
2. "`context` is a list of prior task names; forward references are rejected so sequential context stays explicit." (Tasks, JSONC Configuration)
3. "Only run JSON crew projects from sources you trust." (Crews, warning)
4. "Python callbacks and custom classes use `{"python": "module.attribute"}`." (Crews, JSONC Configuration)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (brief) CrewAI defines agents in `agents.yaml`/`tasks.yaml` | Still supported as the "classic" layout; new projects default to `crew.jsonc` + `agents/*.jsonc` | ⚠️ outdated as the default |

## Relevance to our framework
CrewAI is a counter-example as much as a model:
- **One file per agent, referenced by name from a composition file** (`crew.jsonc` → `agents/<name>.jsonc`) is the same split as Warp's; it lets roles be reused across crews. Adopt it.
- **Ordered steps with explicit back-references only** (`context` may only name earlier tasks) is a cheap static check that keeps workflow graphs acyclic and reviewable.
- **Defaults for placeholders live in the composition file** (`inputs`), with the CLI prompting for the rest: a light, non-template parameter mechanism.
- **Avoid code references in manifests** (`{"python": …}`, `custom:<tool>` that executes on load). The docs' own trust warning is the reason; our manifests should reference tools only by declared, sandboxed interfaces (MCP, skills).
- Missing pieces we must add ourselves: no schema version field, no published schema, no packaging or pinning in the pages read.
- The YAML-to-JSONC move suggests that "YAML" is not sacred for users; comments and strict parsing matter more than syntax. Our spec could accept YAML and JSON as two encodings of one model, as Docker Agent does with HCL (S-196).
