# goose Recipe Reference Guide (+ "Subrecipes For Specialized Tasks")

> **Source record**
> - **ID:** S-193
> - **Author / org:** goose project (Agentic AI Foundation; repository `aaif-goose/goose`, formerly `block/goose`)
> - **Type:** platform/repository (docs in the repository)
> - **Date:** repository at commit `c546eaa` (2026-11-26); docs undated
> - **URL:** https://github.com/aaif-goose/goose/blob/main/documentation/docs/guides/recipes/recipe-reference.md (published at https://goose-docs.ai/docs/guides/recipes/recipe-reference) + `documentation/docs/guides/recipes/subrecipes.md`
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: recipe reference read for schema, extensions, parameters, retry, settings, sub_recipes, template support, validation rules; subrecipes guide read through "Parameter Handling". Not read: the full examples, `storing-recipes.md`, `validate_recipe.rs` source.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** repository is Apache-2.0; notes plus short snippets.

## Summary
S-098 noted that goose packages workflows as YAML recipes; this record documents the schema details that matter for manifest design. A recipe is one YAML (or JSON) file with required `title`, `description` and `instructions` and/or `prompt`, plus `version`, `parameters` (typed, with required/optional/user_prompt), `extensions` (MCP servers, with an `available_tools` allowlist), `settings` (provider/model/temperature/max_turns), `response` (JSON Schema for structured output), `retry` (shell success checks), and `sub_recipes` (path references with pre-set values). Recipes are **Jinja templates**: parameters are substituted with `{{ }}`, and **template inheritance** works through `{% extends "parent.yaml" %}` with overridable `{% block %}`s. A built-in `recipe_dir` variable references companion files. Validation (`goose recipe validate`) enforces that every template variable has a parameter and every parameter is used.

## Detailed notes

### Location and format
- `.yaml` (recommended) or `.json`; the docs note `.yml` isn't supported by the CLI. Loaded from the current directory, `GOOSE_RECIPE_PATH` directories, or a GitHub repo configured via `GOOSE_RECIPE_GITHUB_REPO` (needs authenticated `gh`).
- `version`: recipe format version, default `"1.0.0"`.

### Schema
- Required: `title`, `description`, and at least one of `instructions` (system-level, templated) or `prompt` (first user message; required headless).
- `parameters[]`: `key`, `input_type` (`string`, `number`, `boolean`, `date`, `file`, `select`), `requirement` (`required`, `optional`, `user_prompt`), `description`, `default`, `options` (for `select`).
- `extensions[]`: `type` (`stdio`, `builtin`, `platform`, `streamable_http`), `name`, `cmd`, `args`, `env_keys` (names of required env vars, not values), `timeout`, `bundled`, `description`, `available_tools` (subset of the server's tools). An explicit `extensions` block **replaces** the defaults (e.g. the `summon` delegation extension must be listed unless `sub_recipes` exist).
- `settings`: provider, model, temperature, `max_turns`.
- `response.json_schema`: structured output; output validated against it.
- `retry`: `max_retries`, `checks[]` (`type: shell`, `command` must exit 0), `timeout_seconds`, `on_failure`, `on_failure_timeout_seconds`. On failure the agent's message history is reset and the run restarts.
- `sub_recipes[]`: `name`, `path` (relative or absolute), `values` (pre-set parameters that the model can't override), `sequential_when_repeated`, `description`. Each subrecipe becomes a tool; it runs in an isolated session; subrecipes can't nest.
- `activities`: Desktop-only prompt buttons (ignored by CLI).

### Templating and inheritance
- Jinja-style substitution in `instructions`, `prompt`, `activities` (and in values passed to subrecipes; `indent()` filter for multi-line YAML).
- `{% extends "parent.yaml" %}` + `{% block prompt %}…{% endblock %}` for inheritance; escaping with `{{'{{literal}}'}}`.
- Built-in `recipe_dir` (the recipe's directory) for referencing companion files such as style guides.

### Validation rules (from the reference)
- prompt-or-instructions present; valid JSON Schema in `response`; all template variables defined as parameters and **no unused parameters**; optional parameters must have defaults; **`file` parameters can't have defaults** (to prevent importing sensitive files).

### Example (Apache-2.0, from the reference)
```yaml
sub_recipes:
  - name: "security_scan"
    path: "./subrecipes/security-analysis.yaml"
    values:
      scan_level: "comprehensive"
retry:
  max_retries: 5
  checks:
    - type: shell
      command: "test $(cat /tmp/counter.txt 2>/dev/null || echo 0) -ge 3"
```

## Key quotes
1. "Use `{% extends "parent.yaml" %}` for template inheritance" (Template Support, Template Inheritance)
2. "All template variables must have corresponding parameter definitions, and all defined parameters must be used (no unused parameters)" (Validation Rules)
3. "File parameters cannot have default values to prevent importing sensitive files" (Validation Rules)
4. "subrecipes cannot define their own subrecipes (no nesting allowed)." (Subrecipes, How Subrecipes Work)
5. "Pre-set values take precedence over context-based parameters." (Subrecipes, Parameter Handling)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-098: recipe fields `title`, `description`, `instructions`/`prompt`, `extensions`, `parameters`, `response`, `retry`, `settings`, `sub_recipes`, `activities` | Confirmed; plus `version` (default 1.0.0) and Jinja template inheritance | ✅ confirmed |
| S-098: roles map loosely to recipes/sub-recipes | Subrecipes are tools run in isolated sessions with fixed `values`; no nesting | ✅ confirmed |

## Relevance to our framework
Goose shows a **single-file workflow manifest** that a headless runner executes directly, which matches our "runners do the work" stance. Patterns to adopt or avoid:
- **Typed parameters with strict use-checks** (no undefined and no unused parameters; no defaults for file inputs) are cheap, valuable validations for our workflow manifests.
- **Success checks in the manifest** (`retry.checks` = shell commands that must exit 0) are a declarative form of the back-pressure gates from F-003; our workflow kinds should declare their checks the same way.
- **`available_tools` allowlist per MCP server** and **explicit extension list replaces defaults** give least-privilege by declaration.
- **Pre-set subrecipe values that the model can't override** is the right rule for parameters we bind in a parent workflow.
- **Avoid Jinja `extends` for manifests:** text-level template inheritance makes the YAML invalid until rendered, so schema validation and editor tooling break. Prefer structured overlays (see S-196 flavors, S-197 template refs) for inheritance.
- **`recipe_dir`-relative file references** is the right default for prompts and companion files.
