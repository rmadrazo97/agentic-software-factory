# Docker Agent (docker/cagent): YAML/HCL agent configuration, versioned schema, flavors and OCI distribution

> **Source record**
> - **ID:** S-196
> - **Author / org:** Docker, Inc. (repository `docker/cagent`; product name "Docker Agent", CLI `docker agent`)
> - **Type:** platform/repository
> - **Date:** repository at commit `d926bb8` (2026-11-28); docs undated
> - **URL:** https://github.com/docker/cagent (README, `agent-schema.json`, `docs/configuration/overview/index.md`, `docs/configuration/flavors/index.md`, `docs/configuration/hcl/index.md`, `docs/configuration/agents/index.md`, `docs/concepts/distribution/index.md`); docs canonical at https://docs.docker.com/ai/docker-agent/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README intro, the JSON Schema's top-level properties and definitions list, the configuration overview (sections, versioning, metadata, reusable MCPs), the flavors page, the start of the HCL page, the agents reference (grep for `sub_agents`, `instruction_file`) and the distribution page (push/pull, signing) read. Not read: per-tool docs, evaluators, budgets, permissions and routing pages in depth.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** repository is Apache-2.0; notes plus short snippets.

## Summary
Docker Agent defines one or more agents in a single **YAML (or HCL) file**: top-level `version`, `metadata`, `models`, `agents` (only required section), `providers`, `mcps`, `toolsets`, `skills`, `commands`, `rag`, `permissions`, `budget(s)`, `evaluators`, `runtime` and `flavors`. Reusable named definitions (`mcps`, `toolsets`, `skills`, `models`, `providers`) are declared once and referenced by name from agents. The schema is a published JSON Schema with an **integer config version (current 16)**; older files are **auto-migrated**, and strict parsing explains which version a key needs or that a key was removed. **Flavors** are named in-file overlays applied with JSON Merge Patch plus `key+` (append) and `key-` (remove) extensions, selected at run time with `--flavor`. Agents are **distributed as OCI artifacts** (`docker agent share push/pull`) with optional signatures (DSSE + in-toto statement in manifest annotations), and sub-agents can reference other agents by registry reference, ideally digest-pinned.

## Detailed notes

### Document structure
- Sections (overview page): `version`, `metadata` (`author`, `license`, `description`, `readme`, semver `version`, `tags`, for registries), `models` (named, with provider parameters), `agents` (map; `root` is the entry agent), `rag`, `mcps` (reusable MCP servers referenced via `toolsets: [{type: mcp, ref: <name>}]`), `providers`, `permissions` (`allow`/`deny` patterns such as `shell:cmd=sudo*`), `commands`, `skills` (named skill groups referenced via `use_skills`), `toolsets` (named toolset definitions), plus `budget(s)`, `evaluators`, `runtime`, `flavors`.
- Agent fields include `model` (inline `provider/model` or a named model), `description`, `instruction` (string or list of strings) **or** `instruction_file` (one or more paths relative to the config file; no absolute paths or `..`; local configs only), `toolsets`, and `sub_agents` (local names, registry references like `myorg/agent:tag`, or `name:reference`; enabling the `transfer_task` tool). The docs recommend pinning external sub-agents by digest (`name@sha256:…`).
- Toolset refs such as `ref: docker:duckduckgo` reference servers from Docker's MCP catalog.
- HCL is an alternative syntax converted to the same YAML structure internally and validated by the same schema.

### Versioning and validation
- `agent-schema.json` at the repo root; `version` enum `"0"`…`"16"`; `agents` required with `minProperties: 1`.
- Older configs are migrated automatically to the latest schema; using newer syntax under an older `version` fails with a hint to bump `version`; a removed key (example: the `safer` shell flag, removed in version 15) fails with a hint to delete it rather than downgrade.

### Flavors (in-file overlays)
- `flavors.<name>` is a partial config document applied over the rest before parsing; enabled with repeatable `--flavor` on `run`, `chat`, `eval`, `serve api|a2a|mcp`, applied in the order given. Flavors a file doesn't define are ignored, so one flag set can be applied across a fleet; external sub-agents loaded from OCI/URL receive the same flavors.
- Merge semantics: objects merge recursively; scalars and arrays replace; `null` deletes; `key+` appends to an array (scalar promoted to array, so `instruction+` extends a prompt); `key-` removes matching entries.

### Distribution
- `docker agent share push ./agent.yaml <registry>/<repo>:<tag>` / `share pull`; `docker agent alias` for local names.
- `--key` signs (Ed25519/ECDSA/RSA private key or a ≥16-byte secret for HMAC); pull with `--key` verifies and refuses on failure; `--encrypt` additionally stores an encrypted copy. The YAML layer stays in clear; the proof is a DSSE envelope with an in-toto Statement v1 (`predicateType: https://docker.com/docker-agent/share/publication/v1`) in the OCI manifest annotation `io.docker.agent.attestation`, verifiable with standard in-toto/cosign tooling.

### Example (Apache-2.0, flavors page; two of its examples combined and trimmed)
```yaml
agents:
  root:
    model: claude
    toolsets:
      - type: think
models:
  claude: {provider: anthropic, model: claude-sonnet-5}
flavors:
  cheap:
    models:
      claude: {model: claude-haiku-4-5}
  with-shell:
    agents:
      root:
        toolsets+:
          - type: shell
```

## Key quotes
1. "A flavor is a named YAML patch declared in the agent file itself, under the top-level `flavors` section." (Flavors, Overview)
2. "When you load an older config, Docker Agent automatically migrates it to the latest schema." (Configuration overview, Config Versioning)
3. "The YAML is **always pushed in clear**; only the proof goes into the OCI manifest annotations." (Agent Distribution, Signing)
4. "YAML and HCL are just two syntaxes for the same Docker Agent configuration model." (HCL Configuration)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (brief) "Docker cagent (YAML agents)" | Confirmed; now branded Docker Agent (`docker agent`), YAML or HCL, OCI distribution | ✅ confirmed (renamed) |

## Relevance to our framework
The most "Docker Compose for agents"-like system found. Patterns to adopt:
- **Named reusable blocks referenced by name** (`mcps`, `toolsets`, `skills`, `models`, `providers`) inside one document avoid duplication without a template language. Our root manifest should allow declaring tools, models and runners once and referencing them by name.
- **Integer schema version + automatic migration + version-aware error hints** is friendlier than Kubernetes-style `apiVersion` bumps for small teams, and keeps old manifests working. Consider `apiVersion` plus a migration tool that rewrites files.
- **Overlays as JSON Merge Patch with `+`/`-` list operators** solve the list-merge weakness of RFC 7386; this is the concrete overlay mechanism we were missing (Kustomize-like, but declared next to the base). Use it for per-environment or per-client variants (e.g. `--flavor cheap`, `--flavor ci`).
- **`instruction_file` with containment rules** (relative, inside the config directory, no `..`) is the right prompt-reference rule.
- **OCI as the package format** with tags, digests and signed in-toto attestations gives install, pinning (digest) and provenance for free with existing registries. A strong option for distributing our packages, alongside git refs.
- **One model, two syntaxes** (YAML/HCL) supports the idea that our model should be syntax-independent and validated after normalisation.
