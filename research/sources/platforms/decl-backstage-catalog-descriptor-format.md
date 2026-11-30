# Backstage Software Catalog: descriptor format of catalog entities (`catalog-info.yaml`), entity references, and extending the model

> **Source record**
> - **ID:** S-208
> - **Author / org:** Backstage project (CNCF; originally Spotify)
> - **Type:** platform/repository (official documentation, read as Markdown from the `backstage/backstage` repository, `master` branch)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://backstage.io/docs/features/software-catalog/descriptor-format (+ https://backstage.io/docs/features/software-catalog/references, https://backstage.io/docs/features/software-catalog/extending-the-model; sources under https://github.com/backstage/backstage/tree/master/docs/features/software-catalog)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: descriptor format read for the overall shape, substitutions, envelope, `annotations`, relations, status and the Location kind (other kinds' field lists skimmed via headings); references read through string references; extending-the-model read for new apiVersion, new kind, validation rules (start), metadata/spec fields and annotations. Well-known annotations, relations and the alpha "catalog model layers" page were not read.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes plus short quotes and snippets. The backstage repository (including docs) is Apache-2.0 licensed.

## Summary
Backstage applies the Kubernetes object model to a non-Kubernetes domain: every catalog entity (Component, API, Resource, System, Domain, Group, User, Template, Location) is a YAML file, conventionally `catalog-info.yaml`, with the envelope `apiVersion` + `kind` + `metadata` + `spec`, and the same structure is used in the catalog's JSON API. Entities reference each other with compact string refs (`[kind:][namespace/]name`), and the catalog derives read-only **relations** and **status** that authors never write. Descriptors can pull content from other files with `$text`, `$json` and `$yaml` substitutions (relative paths or allow-listed URLs), and **Location** entities point at more descriptor files, so a catalog is assembled from many repositories. The extension guide is candid about trade-offs: the backend accepts new kinds easily, but every new kind or apiVersion breaks consumers that hard-code kinds, so it steers organizations toward types, labels and annotations first. Notably, core kinds are still `backstage.io/v1alpha1`.

## Detailed notes

### Shape and envelope
- Same structure and semantics in YAML descriptor files and in JSON from the API.
- Envelope: `apiVersion` and `kind` (required), `metadata` (required), `spec` (varies by kind). The `apiVersion` + `kind` tuple must be enough to interpret the rest. Backstage kinds use the `backstage.io/` prefix to avoid collisions when co-hosted with Kubernetes manifests or custom kinds. The doc says early versions use alpha/beta (`backstage.io/v1alpha1`) and later `backstage.io/v1`; the examples and the Location kind table in the current doc still specify `backstage.io/v1alpha1`.
- Metadata: `name` (required), `namespace`, `uid` (output only), `title`, `description`, `labels`, `annotations`, `tags`, `links`. Annotations follow Kubernetes semantics (keys with optional domain prefix, string values; `backstage.io/` reserved) and mainly reference external systems (CI project slug, PagerDuty, source location); the catalog adds some automatically (e.g. `backstage.io/managed-by-location`).
- Component `spec`: `type` (e.g. `website`, `service`), `lifecycle`, `owner` (required), `system`, `subcomponentOf`, `providesApis`, `consumesApis`, `dependsOn`, `dependencyOf`.

Snippet (Apache-2.0, from the descriptor format page):
```yaml
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: artist-web
  annotations:
    circleci.com/project-slug: github/example-org/artist-website
spec:
  type: website
  lifecycle: production
  owner: artist-relations-team
  system: public-websites
```

### Substitutions (references to external files)
- `$text` (embed file as string), `$json`, `$yaml` (embed parsed structure). Targets can be relative to the descriptor's folder or absolute URLs via configured integrations; other hosts must be allow-listed in `backend.reading.allow` (optionally restricted by path). Example: an API entity's `spec.definition` loaded with `$text:` from an OpenAPI URL.

### Relations and status (derived, read-only)
- `relations` is computed by catalog processors from descriptor data and surroundings (e.g. ownership from a CODEOWNERS file) and is authoritative; descriptor files must not contain it. Plugins should read relations rather than `spec.owner`, which is a shorthand with defaults.
- `status.items` holds per-system status entries; today mainly ingestion errors and warnings fed back to users.

### Location kind
- `kind: Location` with `spec.type`, `spec.target` or `spec.targets`, and `spec.presence` (`required` default, or `optional`). Relative targets resolve against the Location file, so a directory hierarchy of descriptors works both from local disk and from a VCS URL.

### Entity references
- Entities are uniquely identified by kind + namespace + name. String form `[<kind>:][<namespace>/]<name>`; kind and namespace may be omitted where context defines defaults; refs passed between systems should be complete and lowercased, receivers should compare case-insensitively. A compound object form also exists.

### Extending the model
- Built-in versioned kinds, a `type` per kind for finer classification, labels, annotations, relations.
- **New apiVersion of a core kind** = effectively a new kind; the `backstage.io` space is reserved for maintainers; plugins may not understand it.
- **New kind:** the backend storage and API don't care, it is mostly a matter of letting it pass validation; but the consuming side has hard-coded `kind === 'X'` checks, so impact is very large. Custom kinds must use an organization-namespaced apiVersion (e.g. `my-company.net/v1`) and a non-colliding kind name. Maintainers invite discussion first.
- **New type of an existing kind** is the lighter option.
- **Validation rules** for envelope and metadata can be replaced via an extension point (e.g. to relax `metadata.name` characters).
- **Extra metadata or spec fields** are stored verbatim (validation typically doesn't forbid unknown spec fields), but the docs caution against it: collision risk with future model changes; usually better as labels, annotations or a new type.
- **New annotations** carry no risk if prefixed properly: `backstage.io/` reserved; third-party systems use their domain; unprefixed annotations are local to your instance and must be prefixed before open-sourcing a plugin that uses them.
- A tip mentions an alpha, schema-based way to declare kinds, relations and metadata without code ("catalog model layers"), not read.

## Key quotes
1. "the tuple of `apiVersion` and `kind` should be enough for a parser to know how to interpret the contents of the rest of the data." (Descriptor format, apiVersion and kind)
2. "Entity descriptor YAML files are not supposed to contain this field." (Descriptor format, Relations)
3. "The `backstage.io` `apiVersion` space is reserved for use by the Backstage maintainers." (Extending the model)
4. "Adding a kind has a very large impact." (Extending the model, Adding a New Kind)
5. "However we want to caution against extending the metadata excessively." (Extending the model, Adding New Fields to the Metadata Object)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Copilot custom agents and Warp workers are Markdown files with YAML frontmatter or YAML trees [S-041, S-044] | Backstage shows the alternative for registries of many owned things: pure YAML descriptors with the Kubernetes envelope, external content pulled in by `$text`/`$yaml` references | ✅ consistent (different but compatible approach) |

## Relevance to our framework
**Catalog of factory assets and references to external files, Q24.** Concrete patterns to adopt:
- **Reference, don't inline, long content.** Prompts, skill bodies (`SKILL.md`), policies in prose and API specs stay in their own files; manifests point to them with a typed reference, e.g. `instructions: {$text: ./prompts/reviewer.md}` or `skillRef: {path: ./skills/code-review}`; remote targets only from an allow-list. The prompt file stays readable and diffable on its own.
- **Typed string refs between manifests:** `skill:default/code-review`, `policy:security/merge-gate`, `agent:reviewer`, with documented defaults for omitted kind/namespace, complete refs in APIs and logs.
- **Ownership as a required field** (`spec.owner`), echoing F-003's accountable human: every agent, skill and policy names an owning person or group.
- **Derived data is never authored:** relations (which lanes use which skills, who approves what) and status (validation errors, last run) are computed by the service and shown in the API, never written in Git.
- **`Location`-style index files** let a client's factory be assembled from several repos (platform team's policies + product repo's agents), with `presence: optional` for soft dependencies.
- **Extension ladder for clients:** prefer `type` values, labels and annotations; custom kinds only under the client's own apiVersion domain; our `factory.<ourdomain>/` group stays reserved.
- **Lesson on versioning:** do not leave core kinds at `v1alpha1` while the ecosystem builds on them (cf. Kubernetes' beta clock, S-201).
