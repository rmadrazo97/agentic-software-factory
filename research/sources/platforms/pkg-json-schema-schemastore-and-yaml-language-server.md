# Editor and CI validation of YAML configs: JSON Schema Store (SchemaStore), Red Hat yaml-language-server, check-jsonschema

> **Source record**
> - **ID:** S-218
> - **Author / org:** SchemaStore project (`SchemaStore/schemastore`); Red Hat (`redhat-developer/yaml-language-server`); python-jsonschema (`check-jsonschema`)
> - **Type:** platform/repository
> - **Date:** unknown (READMEs and CONTRIBUTING current as retrieved)
> - **URL:** https://github.com/SchemaStore/schemastore (README.md, CONTRIBUTING.md; catalog at https://www.schemastore.org/api/json/catalog.json) (+ https://github.com/redhat-developer/yaml-language-server README.md; https://github.com/python-jsonschema/check-jsonschema README.md)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: yaml-language-server README read for settings, schema association, priority and suppression; SchemaStore README read in full and CONTRIBUTING read for overview, authoring guidance, catalog and multi-version sections; check-jsonschema README read in full (its full docs site not read). Kubernetes CRD schema validation is covered by S-202 and not repeated here.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only (SchemaStore Apache-2.0, yaml-language-server MIT, check-jsonschema Apache-2.0); short config snippets reproduced

## Summary
The de-facto way to give a YAML config format autocompletion, hover docs and inline errors in every major editor is to publish a **JSON Schema** and register it in **SchemaStore**'s `catalog.json` with `fileMatch` globs; Red Hat's yaml-language-server (used by VS Code's YAML extension and other LSP clients) downloads the catalog and auto-applies matching schemas. Files can also bind a schema explicitly with a `# yaml-language-server: $schema=<url>` modeline or a top-level `$schema` key, which take priority over the catalog. SchemaStore supports **multiple schema versions per format** and requires positive and negative test files. Its authoring guide warns against over-constraining (`additionalProperties: false`, closed enums, complex regexes) because schemas must not break when the tool adds fields. The same schemas run in CI and pre-commit with `check-jsonschema`.

## Detailed notes

### yaml-language-server
- Features: YAML syntax validation plus schema diagnostics (unknown node, wrong type, invalid child, **additional property**), schema-driven completion (including defaults), hover (schema descriptions, optionally the schema source), formatting.
- Settings: `yaml.schemas` (schema URI/path or `kubernetes` keyword -> glob(s), `!` to exclude), `yaml.schemaStore.enable` (default true) and `yaml.schemaStore.url` (default SchemaStore catalog, can point to a private catalog), `yaml.customTags` (e.g. `!Ref`, `!FindInMap sequence:string`), `yaml.kubernetesCRDStore.enable/url` (validates custom resources using a CRD schema catalog, default datreeio/CRDs-catalog), `yaml.kubernetesVersion`, `yaml.disableSchemaDetection`, `yaml.validate`.
- **Association methods:** modeline `# yaml-language-server: $schema=<url-or-path>` (IntelliJ-style `# $schema:` also accepted); inline top-level `$schema:`; `yaml.schemas`; custom schema provider; `json/schemaAssociations`. Relative modeline paths resolve from the YAML file's location.
- **Priority** (highest first): modeline, inline `$schema`, custom provider, `disableSchemaDetection`, `yaml.schemas`, schemaAssociations notification, SchemaStore.
- Suppression: `# yaml-language-server-disable` before a line, optionally with message substrings.

### SchemaStore
- "The largest collection of independent JSON schemas"; schemas in `src/schemas/json`, each with a catalog entry whose `fileMatch` tells IDEs/LSPs which files to apply it to. Also hosts an MCP server (`https://mcp.schemastore.org`) so AI assistants can search and fetch schemas.
- Consumers: yaml-language-server, Taplo and Tombi (TOML) use the catalog; VS Code core ignores it.
- Tests: positive (`src/test`) and negative (`src/negative_test`) fixtures in JSON, YAML or TOML; every schema must validate its tests with **Ajv**, schemas are linted in Ajv strict mode, other validators optional. `draft-07` recommended until editor support for later drafts improves.
- **Avoid overconstraint:** no regexes for cron, embedded DSLs or complex URIs; be wary of exhaustive enums without a string fallback; do not blindly add `additionalProperties: false`, because new tool versions add properties and unknown tools extend schemas. Stricter typo checking belongs in validators' strict modes.
- **Generic `fileMatch` patterns are rejected** (e.g. `config.toml`); use specific names or omit `fileMatch` so users opt in.
- **Multiple versions:** `name-1.2.json`, `name-1.3.json`, ... with a catalog `versions` map and `url` pointing to the latest:
  ```json
  { "fileMatch": [".agripparc.json"], "url": "https://www.schemastore.org/agripparc-1.4.json",
    "versions": { "1.3": "https://www.schemastore.org/agripparc-1.3.json", "1.4": "https://www.schemastore.org/agripparc-1.4.json" } }
  ```
- Self-hosted schemas can be referenced from the catalog by URL; descriptions should include a docs URL (`<description>\n<url>`).

### check-jsonschema (CI / pre-commit)
- CLI and pre-commit hook on python `jsonschema`; schema may be local or remote (downloaded and cached); built-in hooks for common formats (e.g. `check-github-workflows`); usage `check-jsonschema --schemafile schema.json instance.json`. The example pre-commit config pins the hook repo with `rev: 0.40.0`.

## Key quotes
- "Each catalog entry has a `fileMatch` field. IDEs and language servers use this field to know which files the schema should be used for" (SchemaStore CONTRIBUTING, Overview)
- "Do not blindly add `\"additionalProperties\": false`." (SchemaStore CONTRIBUTING, Avoiding Overconstraint)
- "Relative paths in modelines are resolved from the YAML file's location, not the workspace root." (yaml-language-server README)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-044: Warp publishes factory schemas as JSON Schema (`v1alpha1`) and validates in PR checks | Matches the standard pattern: JSON Schema for editors + same schema in CI | ✅ consistent |

## Relevance to our framework
- **One JSON Schema per `apiVersion`/kind, published at a stable versioned URL** (e.g. `https://schemas.ourfactory.dev/factory/v1alpha1/agent.json`), registered in SchemaStore with **specific** `fileMatch` globs (`factory.yaml`, `**/.factory/agents/*.yaml`) and a `versions` map. Clients get completion and errors in VS Code/JetBrains/Neovim with zero setup.
- **Every generated/template manifest starts with a modeline** so it validates even outside our layout:
  ```yaml
  # yaml-language-server: $schema=https://schemas.ourfactory.dev/factory/v1alpha1/factory.json
  apiVersion: factory.dev/v1alpha1
  kind: Factory
  ```
- **Same schema in CI and pre-commit** (`check-jsonschema --schemafile ...`), vendored or cached so CI is not dependent on a live URL; ship positive and negative fixture files with the schema and test them with Ajv.
- **Strict where we own it, open where others extend:** closed (`additionalProperties: false`) for our core fields to catch typos, but an explicit open `extensions`/`metadata` map (reverse-DNS keys, as in S-210/S-212) for client add-ons, so new tool versions do not break old schemas.
- **Private catalog:** clients with internal kinds can point `yaml.schemaStore.url` at their own catalog; our CLI can emit one. Also expose schemas through our MCP door (SchemaStore already runs an MCP server for this) so agents editing manifests can fetch the schema.
- **Schema validation is shape only;** org rules (e.g. "tier-3 work needs two human approvers") belong in policy-as-code (S-219), and CEL-style cross-field rules can follow the CRD model in S-202.
