# Gitsign (Sigstore): keyless Git commit signing with OIDC/workload identity (README, committer verification, keyring cache) + GitHub "About commit signature verification" (bot signatures)

> **Source record**
> - **ID:** S-312
> - **Author / org:** Sigstore project (`sigstore/gitsign`); GitHub Docs
> - **Type:** platform/repository (open-source repo + vendor docs)
> - **Date:** gitsign `v0.18.0` tagged 2026-10-20; repository last commit 2026-11-24; GitHub page undated (current as retrieved)
> - **URL:** https://github.com/sigstore/gitsign (`README.md`, `LICENSE`, `docs/committer-verification.md`, `docs/keyring-cache.md`, tags); https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: gitsign README and committer-verification read in full, keyring-cache in part; `docs/verification.md`, `timestamp.md`, `bundle-cms.md` not read. The GitHub page was read only through a WebFetch extraction of selected sentences
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (gitsign is Apache-2.0; GitHub docs licence not checked)

## Summary
Gitsign signs Git commits and tags **without long-lived keys**: at signing time it gets an OIDC identity token, Sigstore's Fulcio CA issues a ~10-minute X.509 certificate bound to that identity, the commit is signed with an ephemeral key, and the signature is recorded in the **Rekor transparency log** so it stays verifiable after the certificate expires. For automation it accepts **workload identity token providers** (GitHub Actions, SPIFFE, Google workload identity, Buildkite, filesystem), and "committer verification" binds the certificate's URI SAN (e.g. a workflow path) to the commit's `user.name`. Verification must use `gitsign verify` with the expected identity and issuer. The catch for our factory: **GitHub does not show gitsign signatures as "Verified"**, because Sigstore's root is not in GitHub's trust store. GitHub's own route for bots is different: commits made through the API by an authenticated GitHub App, with no custom author/committer/signature, are signed by GitHub and shown as verified.

## Detailed notes

### Gitsign mechanics (README)
- Configure Git with `gpg.format x509` and `gpg.x509.program gitsign`; optionally `commit.gpgsign true` (makes commits depend on network access).
- Token providers (`GITSIGN_TOKEN_PROVIDER`): `interactive`, `device` (OAuth device flow for headless/SSH), `spiffe`, `google-workload-identity`, `google-impersonation`, `github-actions`, `filesystem`, `buildkite-agent`.
- Public-good defaults: Fulcio `https://fulcio.sigstore.dev`, Rekor `https://rekor.sigstore.dev`, issuer `https://oauth2.sigstore.dev/auth`; all overridable for a **private Sigstore** instance. Optional RFC 3161 timestamp authority. Rekor v2 (rekor-tiles) support is experimental.
- Credential caching: system keyring or an in-memory cache daemon, for the certificate lifetime (~10 minutes on the public instance); gitsign aims not to store refresh tokens or key material on disk.
- **Verification:** `gitsign verify --certificate-identity=... --certificate-oidc-issuer=... <rev>` checks signature, Rekor entry and certificate claims; plain `git verify-commit` checks integrity and Rekor presence but **not who signed**, and prints a warning.
- **Privacy:** the commit carries the signing certificate, and Rekor stores a hash plus the certificate on the **public** log by default. Certificates can contain user emails or repo identifiers, so private deployments may want their own Rekor.

### Committer verification for automated users (`docs/committer-verification.md`)
- `gitsign.matchCommitter true` requires the certificate SAN to match the committer: email SAN ↔ `user.email` for humans; **URI SAN ↔ `user.name`** for automation.
- GitHub Actions example: set `user.name` to the workflow identity URI and `user.email` to the `github-actions` noreply address.

### GitHub verification (GitHub Docs, via extraction)
- GitHub signs commits made in its web interface with its own GPG key.
- "Organizations and GitHub Apps that require commit signing can use bots to sign commits." Bot signature verification works only if the request is authenticated as the GitHub App or bot and contains no custom author, committer or signature information (e.g. the Commits API).
- Supports GPG, SSH (Git ≥2.34) and S/MIME (X.509 from an organisation CA, Git ≥2.19). Verification is **persistent**: a verification record is stored at push time and stays valid in the repository network. Optional "vigilant mode" flags unsigned commits.
- Gitsign README: GitHub does not mark gitsign signatures verified because the Sigstore CA root is not in GitHub's trust root and ephemeral certs need Rekor-based validation.

### Adoption evidence (open-source criteria)
- **License:** Apache-2.0. **Foundation:** part of the Sigstore project, whose community meetings run on the OpenSSF calendar (sigstore/community README); the formal foundation status of Sigstore was not checked in the pages read. Sigstore's cosign and npm provenance are covered in S-216.
- **Release cadence:** 35 tags in total; 8 releases dated 2026 (v0.14.0 Jan → v0.18.0 Oct). Still 0.x.
- **Production users:** no adopters list in the repository; none named in the pages read.
- **Agent frameworks:** none found that use gitsign; nothing agent-specific in the docs. The `spiffe` and `github-actions` token providers are what would let an agent runner sign as its workload identity.

## Key quotes
1. "Keyless Git signing with Sigstore!" (README)
2. "The git commands do not pass through any expected identity information to the signing tools, so they only verify cryptographic integrity and that the data exists on Rekor, but not **who** put the data there." (README, Verifying commits)
3. "GitHub doesn't recognize Gitsign signatures as verified at the moment" (README, FAQ)
4. "Organizations and GitHub Apps that require commit signing can use bots to sign commits." (GitHub Docs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001: "an author identity separate from the reviewer identity" | Signing can bind each commit to a workload identity (gitsign URI SAN) or to a GitHub App (GitHub-signed API commits), so the agent author is cryptographically distinct from the human reviewer | ✅ supports; two different mechanisms |
| S-109: Cursor uses a service account with per-sender attribution | GitHub App API commits give platform-verified bot authorship; per-requester attribution still needs trailers or metadata (not covered by either source) | ➕ complements |

## Relevance to our framework
- **(a) Identity and attribution:** two options. (1) **GitHub-native:** the factory commits through a GitHub App via the API (no custom author), so GitHub signs and shows "Verified" for the bot, and we add a `Co-authored-by`/trailer for the requesting human (F-004). (2) **Platform-neutral:** gitsign with a `spiffe` or CI token provider, so each commit carries the run's workload identity and lands in a transparency log; verify in CI with `gitsign verify --certificate-identity`. Recommended: (1) for GitHub clients' UI trust, plus (2) where clients use other forges or need tamper-evident audit.
- **(b) Short-lived credentials:** signing keys live ~10 minutes and are never stored; no signing key to steal from the sandbox.
- **(c) OBO and consent:** signatures prove *which workload* committed, not *who asked*; record the requester separately.
- **(d) Agent-to-agent trust:** a reviewing agent or merge gate can require valid signatures from an allow-listed identity (e.g. the implementer run's SPIFFE ID) before accepting another agent's commits; Policy on the protected branch can enforce this.
- **(e) Secrets out of context:** keyless signing removes a long-lived signing secret from agent sandboxes entirely.
- **Maturity:** gitsign is stable in use but 0.x and has a UX gap on GitHub (shown as "Unverified"); public Rekor leaks identities, so client deployments should use a private Sigstore or accept the trade-off.
