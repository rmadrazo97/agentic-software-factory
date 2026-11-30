# Kubernetes API versioning (alpha/beta/stable, API groups) and the Kubernetes Deprecation Policy

> **Source record**
> - **ID:** S-201
> - **Author / org:** Kubernetes project (SIG Architecture / SIG Docs), kubernetes.io documentation
> - **Type:** platform/repository (official documentation)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://kubernetes.io/docs/reference/using-api/deprecation-policy/ (+ https://kubernetes.io/docs/reference/using-api/ "API Overview", source `content/en/docs/reference/using-api/_index.md` in `kubernetes/website`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the API-versioning part of the Deprecation Policy (rules 1 to 4b, the release table, REST resources, fields, enums, component config) and for the API Overview page. The policy's later sections on CLI flags, feature gates and metrics were skimmed, not read in detail. The deprecation-policy Markdown source could not be found at the expected raw path, so the rendered HTML page was read.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes plus short quotes. Kubernetes documentation is licensed CC BY 4.0.

## Summary
Kubernetes versions its API **per API group**, and every version sits on one of three stability tracks: **alpha** (`v1alpha1`: off by default, may vanish without notice), **beta** (`v2beta3`: bounded lifetime) and **stable/GA** (`v1`: never removed within a major version). The Deprecation Policy turns this into numbered, enforceable rules: elements are removed only by bumping the group version; objects must round-trip between versions without information loss; a version can only be replaced by an equally or more stable one; beta has a fixed clock; and storage versions advance only after a release supports both old and new. Deprecated API calls return a `Warning` header, are tagged in audit logs and are exposed as a metric with the release in which they will be removed. This is the most explicit public model of how a declarative schema evolves without breaking users.

## Detailed notes

### API versioning (API Overview page)
- API versioning and software versioning are related only indirectly.
- **Alpha:** names contain `alpha` (`v1alpha1`); built-in alpha APIs are disabled by default and must be enabled explicitly; may be buggy; support can be dropped at any time without notice; incompatible changes without notice; for short-lived test clusters only.
- **Beta:** names contain `beta` (`v2beta3`); since 1.22 built-in betas are also off by default (older betas stayed on); maximum lifetime of 9 months or 3 minor releases (whichever is longer) from introduction to deprecation, and the same from deprecation to removal; well tested; the feature won't be dropped but details may change, with migration instructions; not recommended for production. The page asks users to try betas and give feedback, because after beta changes may no longer be practical.
- **Stable:** `vX`; available for all future releases within the major version; no current plans for a major version that removes stable APIs.
- **API groups:** the group appears in the REST path and in `apiVersion` (`batch/v1`); the legacy core group is just `v1`. Groups and versions can be enabled or disabled on the API server with `--runtime-config`.

### Deprecation Policy: API rules
Applies to REST resources, their fields, annotations (beta, not alpha), enum/constant values and component-config structures. Rules are enforced between official releases.
- **Rule #1:** API elements may only be removed by incrementing the API group's version. Once added at a version, an element cannot be removed from, or significantly change behavior in, that version, on any track.
- **Rule #2:** objects must round-trip between API versions in a release without information loss (except whole resources that don't exist in some versions). New v2 fields must round-trip through v1, even if v1 has to hold them in an equivalent field or an annotation.
- **Rule #3:** a version may not be deprecated in favor of a *less* stable one (GA replaces beta/alpha; beta can't replace GA; alpha can't replace beta or GA).
- **Rule #4a:** lifetime by stability. GA may be deprecated but not removed within a major version; beta is deprecated no more than 9 months / 3 minor releases after introduction and stops being served 9 months / 3 releases after deprecation; alpha can be removed in any release without notice. Rationale given: cover the 2-release version skew and stop APIs from stagnating in beta while accumulating production use.
- **Rule #4b:** the "preferred" and "storage" versions may not advance until a release supports both the new and previous version, so users can upgrade and roll back without converting anything.
- A worked table walks a hypothetical group from `v1alpha1` (release X) through `v1beta1`, `v1beta2`, `v1` and on to `v2`, showing which versions are served, deprecated, preferred/stored, and removed in each release. In it, `v1` is deprecated in favor of `v2` but never removed.
- **Fields:** a deprecated field must keep working until its API version is removed; newer versions may rename it (e.g. `magnitude` to `deprecatedMagnitude`) as long as round-trip holds. Enum values follow the same rule. Component configs are versioned like REST resources.
- **Signals (since 1.19):** calls to deprecated endpoints return an RFC 7234 `Warning` header, add a `k8s.io/deprecated: "true"` audit annotation, and set the `apiserver_requested_deprecated_apis` metric with a `removed_release` label, so operators can query who still calls APIs that will disappear.

## Key quotes
1. "API elements may only be removed by incrementing the version of the API group." (Rule #1)
2. "API objects must be able to round-trip between API versions in a given release without information loss, with the exception of whole REST resources that do not exist in some versions." (Rule #2)
3. "An API version in a given track may not be deprecated in favor of a less stable API version." (Rule #3)
4. "Support for an alpha API may be dropped at any time without notice." (API Overview, Alpha)
5. "Users must be able to upgrade to a new release of Kubernetes and then roll back to a previous release, without converting anything to the new API version" (Rule #4b)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Warp publishes its factory schema as JSON Schema at `v1alpha1` [S-044] | Under Kubernetes conventions (which Warp's naming mirrors), `alpha` signals the format may change incompatibly without notice | ⚠️ context: a client adopting a `v1alpha1` format accepts breakage risk; not a contradiction of S-044 |

## Relevance to our framework
**Control plane, Q24: versioning of the factory manifests.** Concrete patterns to adopt:
- **`apiVersion: <group>/<version>` on every manifest**, with groups per domain so they can evolve independently, e.g. `agents.factory.example.dev/v1beta1`, `policy.factory.example.dev/v1`. Gates and policies (security-relevant) should reach `v1` first; experimental kinds (self-improvement, routers) stay `v1alpha1`.
- **Adopt a written deprecation policy modelled on rules 1 to 4b**, scaled to our cadence: never change a field's meaning within a version; remove only by bumping the version; deprecated versions keep being served for at least N factory releases; a client can roll back the factory service without rewriting manifests.
- **Round-trip conversion in the service**: store one canonical version, convert on read/write, so client repos can upgrade their manifests at their own pace (a `factory convert` / `edit fix` command, cf. Kustomize S-204).
- **Deprecation signals that reach people**: the validator and service emit warnings naming the release in which a field or version will be removed, and the factory reports which client repos still use deprecated versions (our equivalent of `apiserver_requested_deprecated_apis`).
- **Beta clock**: do not let kinds sit in beta indefinitely while clients depend on them.
