# Kustomize: bases, overlays, components, versioning policy, and "Eschewed Features" (why no templating)

> **Source record**
> - **ID:** S-204
> - **Author / org:** Kustomize maintainers (Kubernetes SIG CLI), kubectl.docs.kubernetes.io / kustomize documentation
> - **Type:** platform/repository (official documentation, read as Markdown from the `kubernetes-sigs/kustomize` repository, `site/content/en`, `master` branch)
> - **Date:** unknown (living docs, read 2026-11-29); components since Kustomize v3.7.0
> - **URL:** https://kubectl.docs.kubernetes.io/ (Kustomize docs site; pages read: "Eschewed Features" `contribute/features/eschewedfeatures.md`, "Components" `docs/Reference/API/Kustomization File/components.md`, "Glossary" `docs/Reference/glossary.md`, "Versioning Policy" `docs/Reference/versioningPolicy.md`; repository https://github.com/kubernetes-sigs/kustomize/tree/master/site/content/en)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: Eschewed Features read in full; Components reference read through the use case, base, one component and the overlays (the remaining walkthrough output skimmed); glossary entries for base, bespoke, CRD, declarative application management, off-the-shelf, overlay and variant read; Versioning Policy read for CLI and kustomization-file versioning. The Components concept page is an empty stub. The linked Components KEP was not read.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes plus short quotes and snippets. The kustomize repository is Apache-2.0 licensed.

## Summary
Kustomize customizes plain Kubernetes YAML **without templates**: a `kustomization.yaml` lists resources and **bases**, and **overlays** apply structured edits (patches, label/annotation transformers, generators, replacements) to produce **variants** (dev, staging, prod). **Components** (`kind: Component`) package optional features as reusable mixins that several overlays can opt into. The maintainers publish an explicit list of **eschewed features** to keep the tool small: no removal directives, no unstructured edits or `${VAR}` parameterization, no build-time behavior from CLI flags or environment variables, no globs. The reasoning is the clearest public statement of why templating hurts at scale: templated sources are no longer valid data, errors are disconnected from their cause, and stacked substitutions become untraceable. The kustomization file itself is versioned like a Kubernetes object with a strict field-change policy and an `edit fix` migration command.

## Detailed notes

### Bases, overlays, variants (glossary)
- **Base:** a kustomization referred to by another; it has no knowledge of the overlays that use it. A base (or overlay) can be the sole content of a Git repo for simple GitOps.
- **Overlay:** a kustomization that depends on other kustomizations (its bases) by path or URI; unusable without them; can itself be a base. Overlays make sense when there are several, producing variants that differ in simple ways (replicas, CPU, ConfigMap data). Usage: `kustomize build someapp/overlays/staging | kubectl apply -f -`.
- **Variant:** the outcome in a cluster of applying an overlay to a base.
- **Bespoke vs off-the-shelf (OTS):** bespoke configs are internal; OTS configs are published for others, consumed by forking/cloning and layering your own overlays, periodically capturing upstream changes.
- **Declarative application management (DAM) goals:** work with any config; support common customizations and variants; **expose and teach native Kubernetes APIs rather than hide them**; no friction with version control (reviews, audit trails); compose with other tools Unix-style; stay out of templating and DSLs. (Links to the Kubernetes DAM design doc, see S-205.)
- Kustomize needs the CRD to customize a custom resource correctly, so it knows the structure.

### Components
- Since v3.7.0, a **Component** (`apiVersion: kustomize.config.k8s.io/v1alpha1`, `kind: Component`) is a reusable piece of configuration logic that multiple overlays can include, for applications with optional features where each variant enables a subset.
- Worked example: one base web app; components `external_db`, `ldap`, `recaptcha`; overlays `community` (external DB + reCAPTCHA), `enterprise` (external DB + LDAP), `dev` (any). Each component can add generators (secrets), strategic-merge patches and JSON 6902 patches against the base.

Snippet (Apache-2.0, from the Components reference):
```yaml
# overlays/community/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - ../../base
components:
  - ../../components/external_db
  - ../../components/recaptcha
```

### Eschewed features (non-goals, changeable only by consensus on the risks)
1. **Removal directives.** Kustomize offers only additions (labels, annotations, patches, resources, bases), reasoned about as compositions or mixins. Removal would create inconsistencies needing detection code and would encourage complex layouts. Alternative: remove from the base, split multi-resource files, then add back; for bases you don't control, fork (OTS workflow) and rebase on upstream.
2. **Unstructured edits.** Structured edits (JSON patch, strategic-merge patch, label/annotation transformers, replacements) produce valid output from valid input and give informed errors. Template/parameter substitution (`${VAR}`) is eschewed because the source can no longer be applied as is, is no longer structured data usable by YAML tools, errors become disconnected from the edit that caused them, and input becomes unintelligible as resources, clusters and environments scale. The page links to a Helm chart template as an example of the unintelligible end state and points users who want configuration-as-a-language to CUE; tools like sed, jinja, envsubst and helm can be piped with kustomize.
3. **Build-time side effects from CLI args or env vars.** Output must depend only on what is in version control; instead, `kustomize edit set image nginx:$MY_NGINX_VERSION` writes the value into the file before `build`.
4. **Globs in kustomization files.** Globbing at build time would pull in files not explicitly declared (same problems as Java wildcard imports or Makefile globs); instead, edit commands expand globs at edit time into explicit names.

### Versioning policy
- Three things are versioned separately: the CLI (SemVer on commands/flags), the Go API module, and the kustomization file.
- The kustomization file evolves as a Kubernetes-style object with its own `apiVersion`. **Field change policy:** a field's meaning cannot change; a field may be deprecated (minor version bump of the Go API plus a non-fatal error describing the migration) and then removed (major bump; unknown field becomes fatal). Same for an `apiVersion` change.
- `kustomize edit fix` rewrites a file from deprecated fields to the latest format within a major revision; there is no downgrade.

## Key quotes
1. "Corresponding _removal_ directives are not offered." (Eschewed Features, Removal directives)
2. "It's no longer _data_, it's now logic that must be compiled." (Eschewed Features, Unstructured edits)
3. "We've used such systems, and never want to again." (Eschewed Features, Unstructured edits)
4. "kustomize is going to stick to YAML in / YAML out." (Eschewed Features, Unstructured edits)
5. "A base has no knowledge of the overlays that refer to it." (Glossary, base)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q24 brief: Kustomize offers "templating-free customization" | Confirmed and explained: an explicit non-goal list rejecting parameterization, build-time env/flags, globs and removal directives | ✅ confirmed |
| Q24 brief: templates "can be inherited or copied" | Kustomize supports inheritance only as additive overlays on bases plus opt-in components; copying is the endorsed path (fork + rebase) when you need removal | ⚠️ nuance: inheritance must be additive |

## Relevance to our framework
**Templating, inheritance and overlays, Q24.** Concrete patterns to adopt:
- **Layout:** `factory/base/` (the pack or our defaults), `factory/components/<feature>/` (opt-in features such as `ams-lane`, `browser-qa`, `strict-security`), `factory/overlays/<client-or-env>/`. Each directory has a `kustomization`-like index (`factory.yaml`) that lists resources, bases and components explicitly.
- **Additive overlays only.** Overlays add or patch fields; to drop something, the client forks the base. This keeps the effective config predictable and auditable, which matters more for gates and policies than for app config. (Compose chose the opposite with `!reset`, S-206; for safety policies Kustomize's rule is the better fit.)
- **Structured patches, no `${VAR}` in manifests.** Strategic-merge-style patches keyed by `metadata.name`; a small set of transformers for common cross-cutting edits (common labels, name prefix, model override).
- **No build-time inputs outside Git.** The effective factory definition must be a pure function of the repository at a commit; secrets and environment are referenced by name, never interpolated at build time. Provide `factory edit set ...` commands instead.
- **No globs**: every prompt, skill and policy file a manifest uses is listed explicitly, so reviews see exactly what changed.
- **Publish our own eschewed-features list** to keep the framework thin (ADR-0003): it is a cheap, durable way to refuse scope creep.
- **Field change policy + `factory fix`** for migrating client manifests across versions.
