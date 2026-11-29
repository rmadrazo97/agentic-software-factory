# kagent `api.kagent.dev/v1alpha3`: Agent, AgentTemplate, Harness and EgressPolicy CRDs (+ "Kubernetes API type conventions", "Configuration and Compilation")

> **Source record**
> - **ID:** S-197
> - **Author / org:** kagent project (repository `kagent-dev/kagent`)
> - **Type:** platform/repository (Go API types, design docs, Helm chart)
> - **Date:** repository at commit `68b2d19` (2026-11-24)
> - **URL:** https://github.com/kagent-dev/kagent (`go/api/v1alpha3/agent_types.go`, `agenttemplate_types.go`, `harness_types.go`; `docs/kubernetes-api.md`; `docs/architecture/configuration-and-compilation.md`; `helm/kagent/templates/example-agents.yaml`; CRDs in `helm/kagent-crds/templates/`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the Agent, AgentTemplate and Harness Go types, the API conventions doc (full), the first part of the configuration-and-compilation doc, and the first example AgentTemplate in the Helm chart read. Not read: EgressPolicy, SandboxTemplate, ModelConfig types in depth; the other architecture docs.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** repository is Apache-2.0; notes plus short snippets.

## Summary
kagent defines agents as **Kubernetes custom resources** and, in its new `api.kagent.dev/v1alpha3` group, splits an agent into three resources with separate owners: **`AgentTemplate`** ("what the agent does": model config reference, description, system prompt or a ConfigMap reference, prompt-template data sources, MCP tool bindings with per-tool approval, skills and plugin bundles from **immutable, digest- or commit-pinned artifacts**, shared sub-agents), **`Harness`** ("how to run a class of agents": exactly one of `kagent`, `codex`, `claude` or `byo`, plus workload image/command, env, worker pool and snapshot location), and **`Agent`**, which pairs one template (`inline` or `ref`) with one `harnessRef` and optional `egressPolicyRefs`. Validation is done by the CRD's structural schema, kubebuilder markers and CEL rules at admission; cross-object checks are reported in `status.conditions` by the controller, which compiles each Agent into a **revision** with a digest-pinned workload image. A written API-conventions guide explains the design rules.

## Detailed notes

### Resource split (configuration-and-compilation doc + types)
- `Harness`: selects one runtime variant (kagent, Codex, Claude, BYO), with CEL rules such as "BYO harnesses must specify workload.image" and "Claude harnesses do not support workload.command or workload.args"; kagent-specific options for memory (TTL, model) and compaction (interval, token threshold, summarizer). No status subresource; readiness is reported on Agents that use it. `kagent install` creates `kagent-default`, `codex-default` and `claude-default` Harnesses as ordinary Helm-owned objects.
- `AgentTemplate` spec: `modelConfig` (reference), `description`, `systemPrompt` **or** `systemPromptFrom` (ConfigMap key), `outputSchema` or `outputSchemaFrom`, `outputSchemaStrict`, `promptTemplate.dataSources` (named prompt libraries usable as `{{include "builtin/…"}}`), `tools[]` (exactly one of `mcp` {server ref, `tools` allowlist, `requireApproval`} or `subAgent` {name, description, `templateRef`}), `skills[]` ({name, `source`}), `plugins[]` (Agent Plugins bundle with selected skills).
- `ArtifactSource` = exactly one of `oci` (must match `…@sha256:<64 hex>`), `git` (`url` + full 40- or 64-hex `commit`), or `bucket.s3` (with `versionId`); optional relative `path` (no `/` prefix, no `..`). **Mutable refs are not accepted by the schema.**
- `Agent` spec: `template` (`inline` complete spec **xor** `ref` to a same-namespace AgentTemplate), required `harnessRef`, optional `egressPolicyRefs` (max 16). Inline specs are complete values, not overrides. All references resolve in the Agent's namespace; cross-namespace needs explicit authorization policy.
- Status: `observedGeneration`, `desiredRevision`, `latestSuccessfulRevision`, `workloadImage` (digest-pinned), `warnings`, and conditions `Accepted`, `ResolvedRefs`, `Compatible`, `EgressPoliciesApplied`, `Ready`. Existing sessions may keep an older revision.
- Ownership: RBAC decides who may create Harnesses; an admission policy is needed if Agent authors must be limited to an allowlist of Harness references. The resource boundary "does not grant authorization by itself".

### API conventions (docs/kubernetes-api.md)
- Go types are the source of truth; CRD schemas are generated, never hand-edited. Native objects with `metadata` (identity), `spec` (user intent), `status` (controller observations).
- Own typed reference types (with `group`/`kind` defaults) rather than strings like `"namespace/name"`; keep inline config and references in separate fields and define valid combinations; keep secrets out of spec and status.
- Typed, named fields; explicit `+required`/`+optional`; defaults and bounds via markers; unions as typed sibling fields with `ExactlyOneOf`/`AtMostOneOf`/`AtLeastOneOf`; CEL only for conditional rules; cross-object checks belong to the controller and surface as status conditions; Gateway API cited as prior art.

### Example (Apache-2.0, from the Helm chart, Helm templating removed and trimmed)
```yaml
apiVersion: api.kagent.dev/v1alpha3
kind: AgentTemplate
metadata:
  name: platform-kubernetes
spec:
  modelConfig: {name: "<default ModelConfig>"}
  systemPrompt: |
    You are a Kubernetes specialist. ...
  tools:
    - mcp:
        server: {kind: RemoteMCPServer, name: "<release>-tool-server"}
        tools: [k8s_get_resources, k8s_get_pod_logs]
    - mcp:
        server: {kind: RemoteMCPServer, name: "<release>-tool-server"}
        requireApproval: true
        tools: [k8s_apply_manifest, k8s_delete_resource]
  skills:
    - name: k8s-troubleshooting
      source: {oci: "<image>@sha256:<digest>", path: "<skill path>"}
```

## Key quotes
1. "Agent is a runnable definition with an explicit template and harness." (`agent_types.go`)
2. "This boundary lets platform owners manage runtime policy independently from Agent authors." (Configuration and Compilation)
3. "Inline template specs are complete values, not overrides." (Configuration and Compilation)
4. "Do not encode references as `"namespace/name"` strings." (Kubernetes API type conventions, Identity and references)
5. "Go API types are the source of truth." (Kubernetes API type conventions)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (brief) "Kagent or other Kubernetes-CRD agent operators (agents as CRDs)" | Confirmed; the current API (`api.kagent.dev/v1alpha3`) also models Codex and Claude as harnesses, not only kagent's own runtime | ✅ confirmed |
| ADR-0003: autonomous lanes run on pluggable headless runners we configure but don't build | kagent's `Harness` resource with `codex`/`claude`/`byo` variants is exactly this seam, expressed declaratively | ✅ consistent (independent precedent) |

## Relevance to our framework
The strongest precedent for **separating "what an agent does" from "how it runs"**, which is our ADR-0003 seam. Patterns to adopt:
- **Three kinds: Role/AgentTemplate (behaviour, portable), Runner/Harness (runtime, platform-owned), Agent (binding of one to the other plus policy refs).** Different people own each, enforced by permissions on kinds. For us: consultancy/client admins own Runners and Policies; teams own Roles and Workflows.
- **Kubernetes object envelope** (`apiVersion: <group>/v1alpha1`, `kind`, `metadata.name`, `spec`, `status`) gives us versioning, labels/selectors and tooling familiarity for free, even if we never run on Kubernetes.
- **Only immutable artifact references** for skills and plugins (OCI digest, full git commit, S3 version id) enforced by schema patterns, with **relative-path containment** rules. Stricter than Warp/gh-aw (which accept tags and pin at compile time). A good rule for the production profile; allow tags only in dev with a lock step.
- **Per-tool approval in the tool binding** (`requireApproval: true` on a list of mutating tools) is a declarative form of our risk-tiered approvals (F-003).
- **Typed references, unions via ExactlyOneOf, secrets never inline, cross-object errors surfaced as conditions**: copy these conventions into our spec's style guide.
- **Compile to revisions:** each manifest change produces a new revision with a pinned runtime; running sessions keep their revision. This is the same atomic-apply idea as Warp's "keep last valid definition".
