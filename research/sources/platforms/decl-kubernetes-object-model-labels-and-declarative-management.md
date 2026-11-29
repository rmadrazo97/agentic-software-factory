# Kubernetes object model (apiVersion/kind/metadata/spec/status), labels, selectors, annotations, and declarative vs imperative object management

> **Source record**
> - **ID:** S-200
> - **Author / org:** Kubernetes project (SIG Docs), kubernetes.io documentation
> - **Type:** platform/repository (official documentation, read as Markdown from the `kubernetes/website` repository, `main` branch)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://kubernetes.io/docs/concepts/overview/working-with-objects/ (+ https://kubernetes.io/docs/concepts/overview/working-with-objects/labels/, https://kubernetes.io/docs/concepts/overview/working-with-objects/annotations/, https://kubernetes.io/docs/concepts/overview/working-with-objects/object-management/; sources at https://github.com/kubernetes/website/tree/main/content/en/docs/concepts/overview/working-with-objects)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the four pages (Objects in Kubernetes, Labels and Selectors, Annotations, Kubernetes Object Management). Linked pages (API conventions, common labels, kubectl book) not read.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes plus short quotes and snippets. Kubernetes documentation is licensed CC BY 4.0 (repository `LICENSE`), so excerpts are allowed with attribution; this record still paraphrases.

## Summary
Kubernetes defines everything as a uniform **object** with the same four-part envelope: `apiVersion`, `kind`, `metadata` (name, namespace, UID, labels, annotations) and `spec` (desired state), plus a system-written `status` (observed state). An object is a "record of intent" that controllers continuously reconcile. Two kinds of free-form metadata are split by purpose: **labels** identify and are queryable through **selectors**, **annotations** carry non-identifying data for tools. The docs compare three management techniques and recommend **declarative object configuration** (directories of files, `kubectl diff` then `kubectl apply`) for production, because it supports review, audit trails and multiple writers. This is the template most declarative systems (Backstage, Warp's `factory.yaml`, Compose, CRDs) copy.

## Detailed notes

### Objects in Kubernetes
- Objects are persistent entities representing cluster state: which apps run, their resources, and the policies around them (restart, upgrade, fault tolerance).
- An object is a **record of intent**: once created, the system keeps working to make it exist. This is the cluster's *desired state*.
- **spec vs status:** `spec` is set by the user at creation and describes desired state; `status` is supplied and updated by the system. The control plane continually drives actual state toward spec. Example: a Deployment spec asks for 3 replicas; if one fails (a status change) the system starts a replacement.
- **Manifests**: files, by convention YAML (JSON also accepted), that kubectl converts to JSON for the API.
- **Required fields:** `apiVersion` (which API version), `kind` (which object type), `metadata` (name, UID, optional namespace), `spec` (desired state). Spec shape differs per kind and is documented in the API reference. Kinds can embed templates for other objects (a StatefulSet spec contains a Pod template).
- **Server-side field validation** (since v1.25; always on from 1.27): detects unknown or duplicate fields. kubectl's `--validate` accepts `strict` (error), `warn` (warning only), `ignore`; default is strict (`true`).

### Labels and selectors
- Labels are key/value pairs for **identifying attributes meaningful to users**, which "do not directly imply semantics to the core system". They organize and select subsets of objects and can change at any time. Keys are unique per object.
- Motivation: map your own organizational structures (release, environment, tier, partition, track) onto objects loosely, without rigid infrastructure-defined hierarchies; cross-cutting operations break strict hierarchies.
- Syntax: optional DNS-subdomain prefix + `/` + name (≤63 chars). Unprefixed keys are private to the user. **Automated components that add labels must use a prefix.** `kubernetes.io/` and `k8s.io/` are reserved for core.
- Selectors are "the core grouping primitive". Two kinds: equality-based (`=`, `==`, `!=`) and set-based (`in`, `notin`, `exists`). Comma means AND; there is no OR. Labels do not provide uniqueness (names/UIDs do). Some kinds must not have overlapping selectors in a namespace (ReplicaSet) or controllers get conflicting instructions.

### Annotations
- Arbitrary **non-identifying** metadata for tools and libraries; not used for selection. Can be large, structured or unstructured; values have no character restrictions; keys and values must be strings; total size per object ≤256 KiB.
- Examples of intended use: fields managed by a declarative configuration layer, build/release info (git branch, PR number, image hash), pointers to logging/monitoring/audit systems, tool name/version, provenance URLs, rollout checkpoints, owner contact info, and directives to implementations to enable non-standard features.
- Same prefix rules as labels (automation must prefix; `kubernetes.io/`, `k8s.io/` reserved).
- The page argues annotations beat an external database because shared client tools can rely on them.

### Kubernetes Object Management
- Warning: manage each object with **only one technique**; mixing them gives undefined behavior.
- Three techniques compared:

| Technique | Operates on | Recommended for | Writers |
|---|---|---|---|
| Imperative commands (`kubectl create deployment ...`) | Live objects | Development | 1+ |
| Imperative object configuration (`kubectl create/replace/delete -f`) | Individual files | Production | 1 |
| Declarative object configuration (`kubectl apply -f dir/`) | Directories of files | Production | 1+ |

- Imperative commands: easy, but no change review, no audit trail, no source of record beyond the live state, no template for new objects.
- Imperative config: files can live in Git and go through review; but `replace` drops changes made by others (e.g. fields set by the cluster), and works best on single files.
- Declarative config: kubectl detects create/patch/delete per object, works on directories, and **retains changes made by other writers** because it patches only observed differences instead of replacing. Workflow: `kubectl diff -R -f configs/` then `kubectl apply -R -f configs/`. Downsides: harder to debug unexpected results; partial updates via diffs create complex merge/patch operations.

### Illustrative snippet (CC BY 4.0, from the Labels page)
```yaml
apiVersion: v1
kind: Pod
metadata:
  name: label-demo
  labels:
    environment: production
    app: nginx
spec:
  containers:
  - name: nginx
    image: nginx:1.14.2
```

## Key quotes
1. "A Kubernetes object is a \"record of intent\"--once you create the object, the Kubernetes system will constantly work to ensure that the object exists." (Objects in Kubernetes)
2. "The label selector is the core grouping primitive in Kubernetes." (Labels and Selectors)
3. "Non-identifying information should be recorded using annotations." (Labels and Selectors, overview)
4. "A Kubernetes object should be managed using only one technique. Mixing and matching techniques for the same object results in undefined behavior." (Object Management, warning)
5. "Commands do not integrate with change review processes." (Object Management, imperative commands trade-offs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Warp's factory definition is a "versioned tree of YAML and Markdown files" with schema-versioned kinds [S-044] | Same pattern as Kubernetes manifests: typed objects with apiVersion/kind, kept in files under version control and applied declaratively | ✅ consistent (Warp follows the Kubernetes envelope pattern) |
| F-003: gates must be enforced, and changes reviewed | Kubernetes recommends declarative files precisely because imperative commands bypass change review and audit trails | ✅ supports |

## Relevance to our framework
**Control plane (factory-as-code), Q24.** Concrete patterns to adopt:
- **One envelope for every manifest.** Every factory file (`Factory`, `Agent`, `Skill`, `Tool`, `Policy`/`Gate`, `Lane`) uses `apiVersion`, `kind`, `metadata` (`name`, `labels`, `annotations`), `spec`. `status` exists only in the service's API view, never in Git. This lets one generic loader, validator and differ handle all kinds.
- **Labels for selection, annotations for tools.** Use labels for anything a policy or lane must select on (`risk: high`, `lane: maintenance`, `team: payments`), and selectors in policies (`appliesTo: {matchLabels: {risk: high}}`). Use annotations for provenance (source PR, generated-by, skill-pack origin). Reserve our own prefix (e.g. `factory.<ourdomain>/`) and require automation to prefix what it writes.
- **Declarative only, one writer technique.** The factory service applies a directory of manifests (`factory diff` / `factory apply`), never mixes in imperative edits to the same object. Ad-hoc changes from chat or MCP doors (ADR-0003) should produce a PR to the manifests, not mutate live state, or they will be silently overwritten.
- **Strict validation by default** with `strict | warn | ignore` levels, like kubectl's `--validate`.

```yaml
# illustrative, our proposal
apiVersion: factory.example.dev/v1alpha1
kind: Agent
metadata:
  name: reviewer
  labels: {lane: development, risk-tier: "2"}
  annotations: {factory.example.dev/source: "skills-pack@1.4.0"}
spec:
  role: reviewer
  skills: [code-review, security-review]
```
