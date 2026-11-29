# Kubernetes CustomResourceDefinitions (structural OpenAPI schemas, CEL validation rules, ratcheting, defaulting, pruning) and Server-Side Apply

> **Source record**
> - **ID:** S-202
> - **Author / org:** Kubernetes project (SIG API Machinery / SIG Docs), kubernetes.io documentation
> - **Type:** platform/repository (official documentation, read as Markdown from `kubernetes/website`, `main` branch)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://kubernetes.io/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definitions/ (+ https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/custom-resources/, https://kubernetes.io/docs/reference/using-api/server-side-apply/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the CRD task page was read in its sections on creating a CRD, structural schemas, pruning, validation, validation ratcheting, the start of validation rules and transition rules, defaulting and publishing the schema (CEL function reference, resource-cost limits, printer columns, subresources and categories were not read). The custom-resources concept page was read in its sections on custom controllers and declarative APIs. Server-Side Apply was read in its sections on field management, conflicts, field managers, merge strategy, custom resources and comparison with client-side apply (ownership transfer, migration and API implementation sections skimmed).
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes plus short quotes and snippets. Kubernetes documentation is licensed CC BY 4.0.

## Summary
CRDs are how Kubernetes keeps its core small: anyone can add a new `kind` to the API by submitting a CustomResourceDefinition, which is itself a manifest. Since `apiextensions.k8s.io/v1`, every CRD must carry a **structural OpenAPI v3 schema** per version; the API server validates against it, **prunes unknown fields**, applies **defaults**, and publishes the schema so `kubectl` can validate client-side and `kubectl explain` can document it. Cross-field rules use **CEL** (`x-kubernetes-validations`), including **transition rules** that compare new and old values, and **validation ratcheting** lets schema authors tighten rules without breaking objects that were already stored. **Server-Side Apply** tracks which "field manager" owns each field and raises conflicts instead of silently overwriting another writer, which is what makes a declarative file and automated controllers safely co-own one object.

## Detailed notes

### Custom resources and declarative APIs (concept page)
- A custom controller plus custom resource gives a true declarative API: users declare desired state, controllers keep current state in sync ("Operator pattern").
- Signs an API fits the declarative model: a small number of relatively small objects; they configure apps or infrastructure; updated infrequently; humans read and write them; CRUD-style operations; **no cross-object transactions** (desired state, not exact state). Signs it doesn't: clients say "do this" and wait synchronously for a result.

### Creating a CRD
- A CRD names a `group`, a list of `versions` (each `served` on/off, exactly one `storage: true`, each with its own `schema.openAPIV3Schema`), a `scope` (Namespaced or Cluster) and `names` (plural, singular, `kind`, `shortNames`). The CRD name must be `<plural>.<group>`.
- Applying it creates REST endpoints `/apis/<group>/<version>/...`; readiness is signalled by an `Established` condition and by discovery.

### Structural schemas, pruning, defaulting
- With `apiextensions.k8s.io/v1` a structural schema is **mandatory** (it was optional in beta). Structural means: every node has a non-empty `type` (except int-or-string / preserve-unknown-fields escape hatches); fields under `allOf/anyOf/oneOf/not` must also be declared outside them; no `description/type/default/additionalProperties/nullable` inside those junctors; `metadata` only restricted for `name`/`generateName`.
- **Pruning:** unknown fields are removed before persisting, like built-in types. Legacy beta CRDs with `preserveUnknownFields: true` stored arbitrary data; migration path is a structural schema and `preserveUnknownFields: false`.
- Forbidden OpenAPI features in CRD schemas include `$ref`, `definitions`, `patternProperties`, `uniqueItems: true`, `additionalProperties: false`. Extra validation can come from admission webhooks.
- **Defaulting** (v1 only): `default` values in the schema are applied by the server.
- **Publishing:** structural, pruning-enabled schemas are published as OpenAPI v3 (lossless) and v2 (lossy); `kubectl` uses them for client-side validation and `kubectl explain`; they can also drive client generation and docs.

### CEL validation rules, transition rules, ratcheting
- `x-kubernetes-validations` (stable since v1.29) holds CEL expressions scoped to the schema node where they appear, with `self` bound to that value. Rules are **scoped to the current object**; no cross-object or stateful validation. Rules can carry `message`, `messageExpression`, `reason`, `fieldPath`.
- **Transition rules:** any rule that references `oldSelf` applies only on updates and can forbid specific state changes, e.g. jumping directly between `low` and `high`.
- **Validation ratcheting** (default from v1.30): an update is accepted even if the object is invalid, as long as every invalid part was already invalid and was not changed. It cannot make a valid object invalid. Purpose: let CRD authors add stricter validation without bumping the version or breaking workflows. Exceptions that never ratchet include `allOf/oneOf/anyOf/not`, `required`, list-type changes, property renames, and transition rules.

Snippet (CC BY 4.0, from the transition-rules section):
```yaml
type: string
enum: ["low", "medium", "high"]
x-kubernetes-validations:
- rule: "!(self == 'high' && oldSelf == 'low') && !(self == 'low' && oldSelf == 'high')"
  message: cannot transition directly between 'low' and 'high'
```

### Server-Side Apply
- Clients submit a **fully specified intent**: a partial object with only the fields they have an opinion on. The server merges it with the live object.
- The server tracks `managedFields` per object: which **field manager** (a required identity on apply, e.g. `kubectl`, or a controller name) last asserted each field. Changing a field owned by another manager is a **conflict**; the applier can force (become sole owner), drop the field from its intent (give up ownership), or adopt the live value (share ownership).
- Removing a field from your manifest deletes it (or resets it to default) only if no other manager owns it.
- Merge behavior is schema-driven: `x-kubernetes-list-type` (`atomic`/`set`/`map`), `x-kubernetes-list-map-keys`, `x-kubernetes-map-type` (`atomic`/`granular`). Without these, custom resources are merged with all lists treated as atomic.
- Compared with client-side apply (the `last-applied-configuration` annotation), SSA tracks ownership instead of last-applied state, so an applier always learns when its local values are stale, and can change API version between applies.

## Key quotes
1. "With `apiextensions.k8s.io/v1` the definition of a structural schema is mandatory for CustomResourceDefinitions." (Specifying a structural schema)
2. "All validation rules are scoped to the current object: no cross-object or stateful validation rules are supported." (Validation rules)
3. "You cannot use this mechanism to update a valid resource so that it becomes invalid." (Validation ratcheting)
4. "A fully specified intent is a partial object that only includes the fields and values for which the user has an opinion." (Server-Side Apply, overview)
5. "Transactions across objects are not required: the API represents a desired state, not an exact state." (Custom Resources, Declarative APIs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Warp validates factory definitions via JSON Schema in PR checks, a local/CI validator and an agent skill [S-044] | Kubernetes goes further: the same schema is enforced server-side, used client-side, drives pruning/defaulting and `explain` docs | ✅ consistent; Kubernetes is the stronger model |
| ADR-0003: gates are enforced server-side whatever tool a person uses | SSA and server-side field validation enforce schema and ownership at the API, not in clients | ✅ supports |

## Relevance to our framework
**Control plane and governance, Q24.** Concrete patterns to adopt:
- **Kinds are declared by schema, not by code.** Each factory kind (Agent, Skill, Tool, Policy, Lane) ships as a versioned schema (JSON Schema / OpenAPI v3, structural: every field typed). The same schema runs in the CLI (`factory validate`), in CI on the manifests repo, in the MCP door, and in the service. Publish it so editors and agents get completion and `factory explain <kind>.<field>`.
- **Extension without forking the core:** a client or skill pack can add a kind the way a CRD does (group, versions, schema) instead of us adding every concept to the core. Keep our core kinds few.
- **CEL-style rules for invariants inside one manifest** (e.g. "risk tier 3 requires two human approvers", "an autonomous lane cannot list itself as approver"); **transition rules** for dangerous state changes (e.g. lowering a gate's tier from 3 to 1 directly). Cross-manifest checks (references resolve, skills exist) belong to a separate validation pass, since the source shows per-object rules stay simpler.
- **Ratcheting** when we tighten schemas: existing client manifests keep working until the offending field is touched.
- **Prune unknown fields or reject them; never keep them silently.** Allow `x-`/annotation extension points instead (see Compose S-206).
- **Field ownership for co-written manifests:** where the factory itself edits manifests (self-improvement PRs, autoscaling of runners), record which manager owns which fields and raise conflicts instead of overwriting human intent.
