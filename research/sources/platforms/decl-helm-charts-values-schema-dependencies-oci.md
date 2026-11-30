# Helm: Charts (Chart.yaml, values.yaml, values.schema.json, templates, dependencies, library charts) and OCI-based registries

> **Source record**
> - **ID:** S-203
> - **Author / org:** Helm project (CNCF), helm.sh documentation
> - **Type:** platform/repository (official documentation, read as Markdown from the `helm/helm-www` repository, `main` branch)
> - **Date:** unknown (living docs, read 2026-11-29). Several pages carry a banner that they have "not yet been updated for Helm 4".
> - **URL:** https://helm.sh/docs/topics/charts/ (+ https://helm.sh/docs/topics/library_charts/, https://helm.sh/docs/topics/registries/, https://helm.sh/docs/chart_best_practices/values/, https://helm.sh/docs/chart_best_practices/dependencies/; sources under https://github.com/helm/helm-www/tree/main/docs)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: Charts page read except the template-file example details, global values and CRD install sections (skimmed); library charts read to the start of the tutorial; registries read for hosted registries, push and digests, dependencies; best-practices pages for values and dependencies read in their opening sections. Chart repository, provenance and Helm 4 overview pages not read.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes plus short quotes and snippets. The `helm/helm-www` repository is MIT-licensed.

## Summary
Helm is the package manager model for declarative config: a **chart** is a directory with a strict layout (`Chart.yaml`, `values.yaml`, optional `values.schema.json`, `templates/`, `charts/`, `crds/`), packaged as a SemVer-versioned archive and distributed through HTTP repositories or, now recommended, **OCI registries** where charts can be installed by immutable digest. Users customize a chart by overriding **values**, which are merged over defaults and rendered through **Go templates** with Sprig functions. A JSON Schema on values gives validation at install, upgrade, lint and template time and is enforced across all subcharts. **Library charts** share template helpers without being installable. The docs themselves show the cost of templating: naming rules to avoid clashing with template syntax, advice to prefer flat values because nested ones need existence checks at every level, and special caution around CRDs, which Helm installs once and never upgrades or deletes.

## Detailed notes

### Chart layout and Chart.yaml
- Directory name = chart name. Reserved: `charts/`, `crds/`, `templates/` and the listed file names (`Chart.yaml`, `LICENSE`, `README.md`, `values.yaml`, `values.schema.json`, `templates/NOTES.txt`); other files are left alone.
- `Chart.yaml` fields: `apiVersion` (required; `v2` for Helm 3+, `v1` still installable), `name`, `version` (required), `kubeVersion` (SemVer range of supported clusters, checked at install), `description`, `type` (`application` | `library`), `keywords`, `home`, `sources`, `dependencies`, `maintainers`, `icon`, `appVersion` (informational, quote it), `deprecated`, `annotations`.
- **Since v3.3.2 additional fields are not allowed**; custom metadata goes in `annotations`.
- `v1` to `v2` changes: dependencies moved from a separate `requirements.yaml` into `Chart.yaml`; `type` field added.

### Versioning
- Every chart must have a SemVer 2 version (not strictly enforced; `x` / `x.y` and leading `v` are coerced). Packages are identified by name plus version (`nginx-1.2.3.tgz`); the archive name must match `Chart.yaml`.
- Helm v2+ deliberately does not use Git SHAs for versioning and does not require Git or GitHub.
- `kubeVersion` and dependency versions accept constraint syntax (`>= 1.13.0 < 1.15.0`, `||`, hyphen ranges, `x` wildcards, `~` patch ranges, `^` minor ranges; via Masterminds/semver).
- **Deprecation:** set `deprecated: true`, bump the version, publish, then remove from source; if the latest version is deprecated the chart counts as deprecated; the name can be reused later.

### Dependencies
- Declared in `Chart.yaml` `dependencies` with `name`, `version`, `repository` (URL, `@alias` of a configured repo, or `oci://`), plus `condition` (a values path that enables/disables it), `tags` (enable groups), `import-values`, `alias` (use the same chart twice).
- `helm dependency update` downloads archives into `charts/`; `helm dependency build` rebuilds `charts/` from the `Chart.lock` file. Dependencies can also be vendored manually in `charts/`.
- At install, objects from the chart and all dependencies are aggregated into **one release**, sorted by kind then name, and applied in that order.
- Best practice: use version **ranges**, by default patch-level (`~1.2.3`); prerelease needs `~1.2.3-0`; prefer `https://` repos; `file://` is a special case for fixed pipelines.
- A reproducibility note in the tips page: with `SOURCE_DATE_EPOCH`, packaging stamps the `Chart.lock` timestamp so charts with dependencies produce byte-identical archives.

### Values, templates, schema
- Templates are Go `text/template` plus about 50 Sprig functions; every file in `templates/` is rendered.
- Values come from the chart's `values.yaml` (defaults, must be named so) and user files (`--values`) or `--set` flags; user values are merged over defaults (only overridden keys change). A values file can also set values for subcharts by their name, and a special `global` key reaches all subcharts.
- `values.schema.json` (JSON Schema) is checked on `install`, `upgrade`, `lint`, `template`, against the **final merged** values (including `--set`), and against **all subchart schemas**, so a parent cannot circumvent a subchart's restrictions. It can be skipped with `--skip-schema-validation` (e.g. air-gapped, remote `$ref`s).
- Values best practices: camelCase keys starting lowercase (built-ins like `.Release.Name` are uppercase); dashes break template dot-notation (`index` workaround); **prefer flat over nested** values because each nested level needs an existence check in templates.

### Library charts and starters
- `type: library` charts define named templates/helpers shared across charts, introduced in Helm 3 to formalize "common" helper charts: not installable, templates not rendered, dependents use the importer's context.
- Starter packs (`helm create --starter`) are regular charts copied as scaffolding with `<CHARTNAME>` substitution.

### Repositories and OCI
- Classic repository: any HTTP server with an `index.yaml`; Helm deliberately provides no upload tooling, to keep server requirements low.
- Docs now **recommend OCI registries** for storing and sharing charts (ECR, ACR, Docker Hub, GAR, Harbor, Artifactory, etc.). `helm push chart-0.1.0.tgz oci://host/repo` returns a digest; installing **by digest** (`oci://.../mychart@sha256:...`) is described as more secure than by tag because digests are immutable. Charts can be signed with Sigstore via the `helm-sigstore` plugin as an alternative to GPG provenance.

### CRDs
- CRDs in `crds/` are installed only on first install; never reinstalled, never upgraded, never deleted (deleting a CRD deletes all its objects cluster-wide). Operators should handle CRD upgrades manually.

## Key quotes
1. "As of v3.3.2, additional fields are not allowed." (Charts, The Chart.yaml File)
2. "the final `.Values` object is checked against *all* subchart schemas. This means that restrictions on a subchart can't be circumvented by a parent chart." (Charts, Schema Files)
3. "Installing a chart with a digest is more secure than a tag because digests are immutable." (Use OCI-based registries)
4. "Where possible, use version ranges instead of pinning to an exact version." (Best practices, Dependencies)
5. "For every layer of nesting, an existence check must be done." (Best practices, Values)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q24 brief: "Helm templating pain" is a known regret | The Helm docs do not call templating a regret, but their own best practices work around it (flat values to avoid nil checks, dash-key workarounds). The explicit critique comes from Kubernetes' DAM doc [S-205] and Kustomize [S-204] | ⚠️ the regret is documented by others, not by Helm |

## Relevance to our framework
**Packaging, pinning and validation, Q24.** Concrete patterns to adopt:
- **Package = directory with a fixed layout + one metadata file.** A "factory pack" (skills, agents, policies for a stack, e.g. "nextjs-saas") is a directory with `Pack.yaml` (`apiVersion`, `name`, `version` SemVer, `type: application|library`, `dependencies`, `annotations`), a `values.yaml` of documented knobs, a `values.schema.json`, and `manifests/`. Reject unknown fields in `Pack.yaml` (Helm needed 3.3.2 to get there).
- **Library packs** for shared building blocks (common policies, prompt fragments) that cannot be installed alone.
- **Distribute packs as OCI artifacts** and let clients pin by **digest**, with SemVer tags for humans; record resolved digests in a lock file (`factory.lock`). Follow Helm's default of patch-level ranges in the manifest plus a lock for reproducibility.
- **Schema enforced on the merged result and through dependencies**, so a client overlay cannot switch off a pack's safety constraint (e.g. a gate's minimum approvers).
- **Avoid Helm-style text templating of our manifests.** Keep the values surface small and flat; use values only for documented knobs, and use overlays/patches (S-204) for everything else. A templated manifest is no longer valid YAML data that our validator, diff and agents can read.
- **Treat kind definitions like Helm treats CRDs**: schema changes to the core are a service release, not something a pack can upgrade or delete.
