# Signatures and provenance for packages: Sigstore `cosign verify` / `verify-blob`, and npm provenance + trusted publishing

> **Source record**
> - **ID:** S-216
> - **Author / org:** Sigstore project (OpenSSF); npm (GitHub)
> - **Type:** platform/repository (official docs)
> - **Date:** unknown (docs current as retrieved)
> - **URL:** https://docs.sigstore.dev/cosign/verifying/verify/ (+ https://docs.npmjs.com/generating-provenance-statements; worked CI example in https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/github-actions.mdx)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: both doc pages read via WebFetch summaries with verbatim sentences extracted; the cosign signing pages, `verify-attestation` policy options and npm trusted-publishing page were not read. The MCP Registry CI example was read in full from the repository.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only (docs licences not checked; treated as copyrighted); command lines reproduced as short examples

## Summary
Sigstore's `cosign` signs and verifies container images (`verify`) and arbitrary files (`verify-blob`, typically with a `.sigstore.json` bundle). In **keyless** mode there is no long-lived key: the signer's OIDC identity (e.g. a specific GitHub Actions workflow at a specific tag) is bound into a short-lived certificate and recorded in a transparency log, so the verifier must state **which identity and which issuer** it trusts. npm builds on the same Sigstore infrastructure: publishing from GitHub Actions or GitLab CI with `--provenance` (or automatically under trusted publishing) attaches a signed attestation linking the tarball to its source repo and build, and consumers check it with `npm audit signatures`. Both sources stress that provenance proves origin, not safety.

## Detailed notes

### cosign verification
- Images: `cosign verify <image> --certificate-identity=<id> --certificate-oidc-issuer=<issuer>`; signatures and certificates are attached to the image in the registry; the signed payload contains the image digest, which cosign checks against the image by default.
- Files: `cosign verify-blob <file> --bundle artifact.sigstore.json --certificate-identity=... --certificate-oidc-issuer=...`; either a bundle or separate signature + certificate must be given.
- Attestations (e.g. provenance, SBOM) on images: `cosign verify-attestation`, also checkable against the transparency log.
- The page lists OIDC issuer URLs for Google, Microsoft, GitHub and GitLab; the newer protobuf bundle format supports offline verification.
- Warning noted: `--check-claims=false` verifies the signature but not the payload claims.

### Worked example: verify-before-run in CI (MCP Registry docs)
- The registry's publishing workflow installs cosign via `sigstore/cosign-installer@<full SHA> # v4.1.2`, downloads the `mcp-publisher` release archive and its `.sigstore.json` bundle, and runs `cosign verify-blob --bundle ... --certificate-identity "https://github.com/modelcontextprotocol/registry/.github/workflows/release.yml@refs/tags/${VERSION}" --certificate-oidc-issuer "https://token.actions.githubusercontent.com"` before extracting and executing it. Identity is pinned to *the release workflow file at the release tag*, not just "someone at GitHub".

### npm provenance
- Two attestations: a **provenance attestation** (links package to source and build instructions) and a **publish attestation** (created by the registry when an authorised user publishes). Signed by Sigstore public-good servers and recorded in a public transparency ledger.
- Publishing: GitHub Actions with `permissions: id-token: write`, GitHub-hosted runner, `npm publish --provenance` (plus `--access public` on first publish); or `NPM_CONFIG_PROVENANCE=true`, `publishConfig.provenance`, `.npmrc provenance=true`; GitLab CI with a `SIGSTORE_ID_TOKEN` (audience `sigstore`). npm >= 9.5.0; `repository` in `package.json` must match the publishing source.
- **Trusted publishing:** provenance generated automatically and no access tokens needed in CI.
- Consumers: `npm audit signatures` reports packages with verified registry signatures and verified attestations.
- Limitations: needs a supported cloud CI and cloud-hosted runner; provenance is a verifiable link to source/build, **not** a safety certificate.

## Key quotes
- "Either the bundle must be specified, or the individual signature and certificate must be specified." (cosign verify)
- "By default, `cosign` validates that this digest matches the container during `cosign verify`." (cosign verify)
- "When a package in the npm registry has established provenance, it does not guarantee the package has no malicious code." (npm provenance)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (No prior claim on package signing in our docs) | — | — |

## Relevance to our framework
- **Publish packs from CI only, keyless:** our skill/prompt/agent packs are built and published by a release workflow with OIDC (`id-token: write`); each artifact gets a Sigstore bundle and a provenance attestation. No long-lived publish tokens (matches the MCP Registry's OIDC login, S-212).
- **Verification policy names the identity**, not just "signed": the lock or org policy records the expected signer, e.g.
  ```yaml
  trust:
    - match: "oci://ghcr.io/acme/factory-packs/*"
      identity: "https://github.com/acme/factory-packs/.github/workflows/release.yml@refs/tags/*"
      issuer: "https://token.actions.githubusercontent.com"
  ```
  `factory install` runs the equivalent of `cosign verify-blob` / `verify` before unpacking, and fails closed.
- **Provenance is evidence, not approval:** keep human/agent review of pack contents (risk-tiered, F-003); signatures only guarantee the reviewed thing is what runs.
- **Attach, don't embed:** SBOM/provenance/scan results travel as attestations or OCI referrers (S-217), so adding evidence never changes the pack's digest pinned in the lock.
