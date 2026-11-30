# ORAS and OCI artifacts: distributing non-container packages (policies, charts, configs) through OCI registries

> **Source record**
> - **ID:** S-217
> - **Author / org:** ORAS project (CNCF), docs in `oras-project/oras-www`; Conftest (OPA) docs for a policy-bundle example
> - **Type:** platform/repository (project documentation)
> - **Date:** unknown (ORAS docs version 1.4, current as retrieved)
> - **URL:** https://oras.land/docs/ (source: https://github.com/oras-project/oras-www, versioned_docs/version-1.4/concepts/artifact.mdx, how_to_guides/pushing_and_pulling.mdx, how_to_guides/supply_chain_artifacts.mdx) (+ https://github.com/open-policy-agent/conftest/blob/master/docs/sharing.md)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: artifact concept page, push/pull guide and the opening of the supply-chain (attach/referrers) guide read from a shallow clone; reftypes concept page, manifest-annotations and OCI-layout guides not read. Conftest sharing page read in full.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only (ORAS docs repo is Apache-2.0; Conftest is Apache-2.0); short command examples reproduced

## Summary
OCI registries are no longer only for container images: an **OCI artifact** is any content (signatures, SBOMs, Helm charts, OPA policy bundles, config files) stored with an OCI image manifest whose `artifactType` (OCI image spec v1.1) or, failing that, `config.mediaType` says what it is. ORAS is the CLI/library for pushing and pulling such artifacts with custom media types, and for **attaching** related artifacts (SBOMs, scan reports, signatures, provenance) as **referrers** whose `subject` points at the original, without changing its digest. Tools such as Conftest already use this to distribute policy bundles (`conftest push/pull oci://...`), and Helm uses it for charts (covered in S-203). This lets an organisation reuse its existing container registry, auth, replication and digest pinning for any kind of package.

## Detailed notes

### Artifact model (concepts/artifact)
- An artifact is an Image Manifest (or Index) pointing at blobs; stored in content-addressable storage (registry) or an on-disk OCI layout.
- Referenced by **tag** (mutable) or **digest** (hash of the manifest; assume immutable). A tag resolves to a descriptor containing the digest.
- **Annotations** on manifest, index or layers carry key-value metadata (the doc's example shows a creation timestamp and a vendor key `com.example.information`).
- **Type determination:** use `manifest.artifactType` if defined (image-spec v1.1), else `config.mediaType`. Artifacts without config use the empty descriptor (`application/vnd.oci.empty.v1+json`) for the required `config`.

### Push/pull (how_to_guides/pushing_and_pulling)
- `oras push localhost:5000/hello-artifact:v1 --artifact-type application/vnd.acme.rocket.config ./artifact.txt`; per-file media types via `file:type`; optional config object with its own versioned media type (`--config config.json:application/vnd.acme.rocket.config.v1+json`); multiple layers, directories tarred automatically; `oras pull` restores files.
- Authors are encouraged to define their own media types so custom clients can recognise them.

### Attaching supply-chain artifacts (how_to_guides/supply_chain_artifacts)
- `oras attach` stores SBOMs, vulnerability reports, signatures or build provenance in the same repository, linked to the image via the `subject` field, **without changing the image or its digest**; `oras discover --artifact-type` lists referrers; `oras cp` can copy an image with its referrers.
- `--artifact-type` is required; use standard media types where they exist (`application/spdx+json`, `application/vnd.cyclonedx+json`, `application/sarif+json`, `application/vnd.in-toto+json`), otherwise `application/vnd.<vendor>.<type>`.
- Uses the registry **referrers API** when supported, else the referrers tag-schema fallback.

### Conftest policy bundles over OCI (docs/sharing.md)
- Policies are shared as OPA bundles; `conftest pull` accepts HTTPS URLs, `git::` sources (with `//sub/folder`) and `oci://` registries; `conftest push <registry>/<repo>` pushes a bundle using ORAS; `conftest test --update <url>` pulls latest policies then tests.

## Key quotes
- "The digest is a hash of the OCI artifact manifest or index and should be assumed to be immutable where as the tag may be mutable." (concepts/artifact)
- "With `oras attach`, you can store these files in the same repository as the image and link them to it, without changing the image or its digest." (supply_chain_artifacts)
- "For your own content, define a type in the `application/vnd.<vendor>.<type>` form" (supply_chain_artifacts)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-203 (Helm): distribute packs as OCI artifacts pinned by digest | ORAS confirms the general mechanism for any content type, plus referrers for evidence | ✅ confirmed |

## Relevance to our framework
- **Package format = a directory (skills/prompts/agents/policies + a `pack.yaml`) published as an OCI artifact** with our own media types, e.g. `artifactType: application/vnd.ourfactory.pack.v1+json`, one layer per kind or a single tar layer. Clients reuse the registry they already run (GHCR, ECR, ACR, Harbor), including private/on-prem, which the public MCP Registry does not allow (S-212).
- **Pin by digest in the lock, show tags to humans:** `ref: oci://ghcr.io/acme/packs/review@sha256:...` in `factory.lock`; `:1.4.0` in `factory.yaml`.
- **Evidence as referrers:** attach Sigstore bundle, SBOM, eval scores and security-scan SARIF to the pack digest with `oras attach`; our installer checks required referrers (e.g. "signed by release workflow" + "eval report present") per risk tier, and the pack digest never changes.
- **Version the media type** (`...pack.v1`) the same way we version `apiVersion`, so old clients can refuse unknown formats.
- **Policies ship the same way:** org rule bundles (S-219) can be distributed via `conftest push/pull oci://` from the same registry.
- **Git remains a valid source** for small teams (S-211/S-213); OCI is the scalable/enterprise option. Support both behind one typed `source` field.
