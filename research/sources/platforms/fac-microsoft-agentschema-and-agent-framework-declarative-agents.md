# AgentSchema (microsoft/AgentSchema) + Microsoft Agent Framework "Declarative Agents"

> **Source record**
> - **ID:** S-195
> - **Author / org:** Microsoft (Copilot Studio and Foundry teams; Agent Framework team)
> - **Type:** platform/repository (spec repository + product docs)
> - **Date:** AgentSchema repository at commit `b7833d1` (2026-06-24); Learn page "Last updated on 2026-10-26"
> - **URL:** https://github.com/microsoft/AgentSchema (docs site https://microsoft.github.io/AgentSchema/) + https://learn.microsoft.com/agent-framework/agents/declarative
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: AgentSchema README, the `schemas/v1.0/` files for `AgentDefinition`, `AgentManifest`, `PromptAgent` (grep), `Template`, `Policy`, `ContainerAgent` and `Workflow` (descriptions), and the `travel` example pair (`travel.yaml`, `travel_manifest.yaml`) read; the Learn page read in full. The `microsoft/agent-framework` repository could not be cloned or fetched from this environment (HTTP 403/404), so its declarative-workflow samples and schema were not read.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** AgentSchema is MIT-licensed (Copyright Microsoft Corporation): notes plus short snippets. Learn page is copyrighted: notes only.

## Summary
Microsoft has a shared, versioned **agent object model** for YAML agent files. **AgentSchema** ("a collaboration between Microsoft Copilot Studio and Microsoft Foundry") publishes JSON Schemas under `schemas/v1.0/` (written in YAML, generated from a TypeSpec-style emitter into docs and C#/Python/Go/TypeScript runtimes). An `AgentDefinition` is discriminated by **`kind`** (`prompt`, `hosted` = container agent, `workflow`), and an **`AgentManifest`** wraps a definition as a `template` with typed `parameters` and required `resources` (models, tools), which is the closest thing to a Helm chart for agents that we found. The Agent Framework (C#/.NET and Python, prerelease packages) loads such YAML (`kind: Prompt`, `name`, `instructions`, `model`, `outputSchema`) at runtime through an agent factory, with `=Env.VAR` expressions for environment values.

## Detailed notes

### AgentSchema object model (v1.0)
- Purpose (README): easy to read, easy to add to existing repos, an **exchange format between Copilot Studio and Foundry**, and a unified "agentic primitive object model". Object model and docs are auto-generated from the `agentschema-emitter` project; runtimes in several languages.
- `AgentDefinition` (required `kind`, `name`): `displayName`, `description`, `metadata` (free-form: authors, tags, examples), `inputSchema` and `outputSchema` (property schemas; inputs participate in template rendering), `policies[]`.
- `PromptAgent` (`kind: prompt`): `model` (string id or a `Model` object with connection/options), `tools` (map or list; each with `kind` such as `function`, `bing_search`, `openapi` with `specification: ./file.openapi.json`, `mcp` with approval modes `always`/`never`/specified, `file_search`, `code_interpreter`, `web_search`, custom), argument `bindings` to input properties, `template` (`format` e.g. mustache/jinja2 + `parser`), `instructions`, `additionalInstructions`.
- `ContainerAgent` (`kind: hosted`): `protocol`, container `image` or `dockerfile` path, `resources`, `environmentVariables`, or code-based ZIP deployment.
- `Workflow` (`kind: workflow`): `steps`.
- `Policy`: discriminated by `type`; currently `rai_policy` with `raiPolicyName` (an ARM resource id of a content-safety policy).
- Connections are separate typed objects (`ApiKeyConnection`, `OAuthConnection`, `ReferenceConnection`, `RemoteConnection`, `FoundryConnection`, `AnonymousConnection`).

### AgentManifest (template + parameters + resources)
- Required `name`, `displayName`, `template` (an `AgentDefinition`), `parameters` (property schema), `resources` (map or list of `{name, kind}` such as `model`, `tool`).
- Parameters are referenced inside the template as `{{param}}`; the schema describes them as "publisher parameters … that have been tested and are known to work". Parameter schemas can carry `enum`, `default` and `x-attributes` such as `kind: connection` or `kind: model` so a UI can offer the right picker.
- The `travel` example ships both forms: a concrete `travel.yaml` (model `gpt-4o`, three tools, instructions) and `travel_manifest.yaml`, which wraps the same agent in `template:`, replaces the model and connection names with `{{ model_name }}`, `{{ bing_travel_connection }}` etc., and declares those as parameters with an allowed-model enum.

### Agent Framework declarative agents (Learn page)
- Define agent configuration "using YAML or JSON files instead of writing programmatic code"; inline string or file. C#: `Microsoft.Agents.AI.Declarative` (prerelease) with `ChatClientPromptAgentFactory.CreateFromYamlAsync`; Python: `agent-framework-declarative` with `AgentFactory.create_agent_from_yaml[_path]` (with a `safe_mode` flag). Go support "coming soon".
- Example fields: `kind: Prompt`, `name`, `displayName`, `description`, `instructions`, `model.id`, `model.connection` (`kind: remote`, `endpoint`), `model.options` (temperature, topP), `outputSchema.properties`. Values such as `=Env.AZURE_OPENAI_MODEL` pull from environment variables.

### Example (MIT, AgentSchema `travel_manifest.yaml`, trimmed)
```yaml
template:
  name: Travel Basic Agent
  model: {{ model_name }}
  tools:
    tripadvisor_tool:
      kind: openapi
      connection: {{ tripadvisor_connection }}
      specification: ./tripadvisor.openapi.json
parameters:
  model_name:
    schema: {type: string, enum: [gpt-4o, gpt-4o-mini], default: gpt-4o}
    required: true
resources:
  tripadvisor_tool: {kind: tool, id: openapi}
```

## Key quotes
1. "AgentSchema is a client facing spec designed to make creating agents easier in a code first YAML file format." (README)
2. "This spec is a collaboration between Microsoft Copilot Studio and Microsoft Foundry." (README)
3. "The following represents a manifest that can be used to create agents dynamically." (`AgentManifest.yaml` description)
4. "Declarative agents allow you to define agent configuration using YAML or JSON files instead of writing programmatic code." (Learn, Declarative Agents)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (brief) "Microsoft declarative agents / Agent Framework YAML" exist | Agent Framework loads `kind: Prompt` YAML at runtime (prerelease); AgentSchema v1.0 is the shared schema behind it | ✅ confirmed (MAF repo itself not readable from here) |

## Relevance to our framework
Patterns to adopt for our manifests:
- **`kind` as the discriminator** of agent types (`prompt`, `hosted`, `workflow`) with one shared envelope (`name`, `description`, `metadata`, `inputSchema`, `outputSchema`, `policies`). Our resource kinds (Role, Workflow, Runner, Policy, Package) should share one envelope the same way.
- **Concrete file vs. manifest/template pair:** keep a runnable concrete definition, and publish a separate *manifest* that wraps it as `template` + typed `parameters` (with allowed values the publisher has tested) + required `resources`. That maps neatly onto our "out-of-the-box package with client-specific bindings" (which model, which connection, which repo).
- **Typed connections and resources referenced by name**, not embedded credentials; parameter hints (`x-attributes.kind: connection`) let a UI or agent pick valid bindings.
- **Generate schemas, docs and SDK types from one source** (their emitter); we should do the same so validators in our CLI, MCP server and docs never drift.
- **Policies as typed, discriminated objects attached to an agent** (`type: rai_policy`), extensible to our approval-tier and egress policies.
- Caution: `{{ }}` in the manifest makes the YAML non-parseable before rendering (same issue as goose's Jinja); prefer structured references for parameters.
