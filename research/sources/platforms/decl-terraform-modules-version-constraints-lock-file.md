# Terraform: modules, module sources and registry, version constraints, and the dependency lock file (`.terraform.lock.hcl`)

> **Source record**
> - **ID:** S-207
> - **Author / org:** HashiCorp (an IBM company), Terraform documentation
> - **Type:** platform/repository (official documentation)
> - **Date:** unknown (living docs, read 2026-11-29); the lock file exists since Terraform 0.14
> - **URL:** https://developer.hashicorp.com/terraform/language/modules (+ https://developer.hashicorp.com/terraform/language/modules/sources, https://developer.hashicorp.com/terraform/language/block/module, https://developer.hashicorp.com/terraform/language/expressions/version-constraints, https://developer.hashicorp.com/terraform/language/files/dependency-lock, https://developer.hashicorp.com/terraform/language/modules/develop, https://developer.hashicorp.com/terraform/language/modules/develop/structure, https://developer.hashicorp.com/terraform/language/modules/develop/composition, https://developer.hashicorp.com/terraform/language/modules/develop/publish)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the modules overview, version constraints, publishing, "Creating Modules" and standard module structure pages were read in full; the dependency lock file page was read through checksum verification and the first change type; module sources/module-block pages were read for the version, `ref` and source sections; module composition was read through the start of "Dependency Inversion". Registry protocol and private registry pages were not read.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only, with a few short quotes (HashiCorp's documentation source repository is under the Business Source License, not a permissive license).

## Summary
Terraform packages reusable configuration as **modules**: a directory of `.tf` files with declared input variables and outputs, called from a root module with a `module` block giving `source` and, for registry modules, a `version` constraint. Modules come from local paths, the public or private **registry** (first-class versioning, generated docs), Git (pinned by `?ref=` tag or SHA), or archives. Version constraints (`=`, `!=`, comparisons, pessimistic `~>`) apply to modules, providers and Terraform itself, and all constraints in the tree must be met. The **dependency lock file** `.terraform.lock.hcl`, committed to version control and reviewed like code, records the exact selected **provider** versions and checksums (trust on first use), but notably **does not lock module versions**. HashiCorp's guidance also stresses restraint: keep module trees flat, compose modules in the root, and avoid modules that are thin wrappers around one resource.

## Detailed notes

### Modules
- A module is a collection of resources managed together. The working directory's files are the **root module**; modules it calls are **child modules**, which may call further modules and be instantiated several times (`count`, `for_each`).
- Workflow: develop (standard structure, docs) → distribute (registry or other sources) → provision (consumers add a `module` block).
- **When to write one:** a good module raises the level of abstraction by describing a new architectural concept built from provider resources. Do not write thin wrappers around a single resource type; if you can't name the module differently from its main resource, it adds complexity without abstraction. Over-using modules makes configuration harder to understand; "moderation".
- **Flat composition:** keep the module tree flat (one level of child modules) and connect modules in the root by passing outputs to inputs; modules receive dependencies rather than creating their own (dependency inversion), so the same modules can be wired differently.
- **Refactoring blocks** (`moved` etc.) record how resource addresses changed between module versions so existing objects are reinterpreted instead of replaced.

### Standard module structure
- Only the root module is required; recommended: `README` (with examples; inputs/outputs are documented automatically by tooling), `LICENSE`, `main.tf`, `variables.tf`, `outputs.tf`, descriptions on all variables and outputs, nested modules under `modules/` (those with a README are considered public, those without internal, advisory only), and `examples/`. Tooling and the registry rely on this layout to generate docs and index modules. Use commit-specific absolute URLs for links in READMEs.

### Sources and pinning
- `source` can be local, registry (`hashicorp/consul/aws`), Git/Mercurial, HTTP archives, S3, GCS; subdirectories via `//`.
- The `version` argument is only valid for **registry** sources; Terraform uses the newest installed version meeting the constraint, otherwise downloads the newest matching. The docs recommend explicit constraints.
- Git sources default to the default branch; pin with `?ref=v1.2.0` or a full SHA-1 (`?ref=51d4629...`); `depth=1` for shallow clones.
- Variables used in `source` or `version` must be declared `const = true`, because modules are installed at init, before normal variable evaluation.
- Publishing guidance: publish reusable modules to the public or a private registry for versioning and docs; other sources lack first-class versioning, but should still follow the standard structure.

### Version constraints
- Comma-separated conditions: `=`/none (exact), `!=`, `>`, `>=`, `<`, `<=`, `~>` (only the right-most component may increase: `~> 1.0.4` allows 1.0.x, `~> 1.1` allows 1.x).
- All constraints from root and child modules for Terraform core, providers and modules are treated as equal and must all be met, otherwise plan/apply/state operations do not proceed.
- Pre-releases match only exact versions.
- Best practices: pin **specific** versions for third-party modules; ranges for your own modules if you use SemVer and a disciplined release process; **reusable modules constrain only minimum** Terraform/provider versions; **root modules use `~>`** to bound providers above and below.

### Dependency lock file
- Belongs to the whole configuration, lives in the root working directory, always named `.terraform.lock.hcl` (HCL syntax but not a Terraform language file). Created/updated by `terraform init`; **commit it** so dependency changes go through code review.
- **Tracks only providers.** Remote module selections are not remembered; Terraform always picks the newest module version meeting the constraint, so use exact module constraints for repeatability.
- Behavior: if a provider has a recorded selection, Terraform reuses it even when newer versions exist; `terraform init -upgrade` re-selects. Init prints a message asking you to review and commit lock-file changes.
- **Checksums:** installs must match a recorded checksum ("trust on first use"); signed registry checksums cover all platforms; mirrors only record the current platform unless `terraform providers lock` pre-populates hashes.
- Lock entries record `version`, the `constraints` that led to it, and `hashes`.

## Key quotes
1. "At present, the dependency lock file tracks only provider dependencies." (Dependency Lock File)
2. "We do not recommend writing modules that are just thin wrappers around single other resource types." (Creating Modules, When to write a module)
3. "in most cases we strongly recommend keeping the module tree flat, with only one level of child modules" (Module Composition)
4. "Reusable modules should constrain only their minimum allowed versions of Terraform and providers" (Version constraints, Best practices)
5. "You should include this file in your version control repository so that you can discuss potential changes to your external dependencies via code review" (Dependency Lock File, Lock File Location)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q24 brief: Terraform pins modules with a lock file | The lock file pins providers only; modules are pinned by exact `version` constraints (registry) or `?ref=` SHA/tag (Git) | ⚠️ differs: modules are not in `.terraform.lock.hcl` |

## Relevance to our framework
**Packaging, version constraints and lock file, Q24.** Concrete patterns to adopt:
- **Two layers of pinning:** constraints in the manifest (`version: "~> 1.4"`) and a generated, committed **`factory.lock`** recording the exact resolved version plus content hash (and source identity) for **every** external pack, skill, prompt and tool, including transitive ones. Avoid Terraform's gap (modules unlocked); GitHub's Actions lockfile (S-209) shows the complete version.
- **Lock changes are code-reviewed** and the CLI says so ("review and commit"); upgrades happen only through an explicit `factory update` / `-upgrade` step, ideally opened as a PR by a bot with a cool-down (cf. Renovate S-126).
- **Checksums verified on every load** (trust on first use, or signatures where the pack registry signs), so a moved tag or tampered skill fails closed.
- **Constraint policy:** packs declare only minimum versions of the factory API/runtime they need; client root configs bound ranges (`~>`); third-party packs pinned exactly.
- **Standard pack layout drives tooling:** `README`, `LICENSE`, documented inputs/outputs, `examples/`; docs generated from schema descriptions; nested sub-packs under `packs/`.
- **Restraint rules for authors:** no "thin wrapper" packs or skills that only rename one tool; keep composition flat in the client's root `factory.yaml`, passing references between packs rather than nesting packs inside packs.
- **`moved`-style refactoring records** when an agent or skill is renamed, so run history, metrics and approvals stay attached.
