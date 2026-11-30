# Dependency lock files: Terraform `.terraform.lock.hcl`, Go `go.sum` + checksum database, npm `package-lock.json` + `npm ci`

> **Source record**
> - **ID:** S-214
> - **Author / org:** HashiCorp (Terraform docs); Go team (Go Modules Reference); npm, Inc./GitHub (npm CLI docs)
> - **Type:** platform/repository (official reference docs)
> - **Date:** unknown (reference docs, current as retrieved)
> - **URL:** https://developer.hashicorp.com/terraform/language/files/dependency-lock (+ https://go.dev/ref/mod sections "go.sum files", "Checksum database", "Minimal version selection"; https://docs.npmjs.com/cli/v11/commands/npm-ci)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: Terraform page read in full; Go reference read only in the go.sum, checksum database, MVS and `go mod verify` passages; npm-ci page read via summary plus two verbatim sentences
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only (copyrighted docs; Go docs are CC-BY-4.0 but only paraphrased here)

## Summary
Three mature ecosystems separate **constraints** (what the author allows, written in the config) from **selections** (what was actually resolved, written by the tool into a committed lock file) and add **content hashes** so the same bits are fetched every time. Terraform records the chosen provider version, the constraints that led to it, and multi-platform hashes, under a trust-on-first-use model, and asks teams to review lock diffs in code review. Go records content hashes in `go.sum` and cross-checks them against a public transparent log, while its version selection (MVS) is deterministic without a lock. npm's `npm ci` installs exactly the lock and fails instead of rewriting it.

## Detailed notes

### Terraform dependency lock file
- File `.terraform.lock.hcl` in the root module's working directory; belongs to the whole configuration. HCL syntax but not a configuration file.
- **Only providers are locked.** Remote module versions are not remembered; Terraform always picks the newest module matching constraints, so exact constraints are needed to pin modules.
- Per provider block: `version` (selected), `constraints` (for humans; not used to decide installation), `hashes` (`zh:` = SHA-256 of the official zip; `h1:` = preferred hash over package contents, which matches zip, unpacked dir or re-compressed archive).
- `terraform init` creates/updates it; an existing selection is reused even if newer versions exist; `init -upgrade` re-selects newest matching versions; a changed lock prints a notice to review and commit.
- **Checksum verification is trust on first use**: on first add you verify the provider however you or regulation require; later runs error on a non-matching package. For registry providers with signed checksums, all platforms' hashes are recorded at once and `init` shows the signing key ID; for mirror installs only the current platform is recorded, so run `terraform providers lock -platform=...` for each target platform.
- Entries for providers no longer referenced are removed by `init` (v1.1+).
- Example (from the docs):
  ```hcl
  provider "registry.terraform.io/hashicorp/azurerm" {
    version     = "2.30.0"
    constraints = "~> 2.12"
    hashes = [ "h1:FJwsuowaG5CIdZ0WQyFZH9r6kIJeRKts9+GcRsTz1+Y=", "zh:04f0a50b..." ]
  }
  ```

### Go modules
- Each `go.sum` line: module path, version (optionally ending `/go.mod`), and a hash (`h1:` = SHA-256, base64). `/go.mod` lines hash only the go.mod; others hash the module zip contents. `go mod tidy` adds missing and removes unneeded hashes.
- **Checksum database** (`sum.golang.org`, run by Google) is a global source of go.sum lines held in a **transparent log (Merkle tree, Trillian-backed)**; it lets the go command detect misbehaving proxies or origin servers, makes untrusted proxies usable, and ensures a version's bits do not change even if the author re-tags. Private modules are excluded via `GOPRIVATE`/`GONOSUMDB`.
- `go mod verify` re-checks the module cache against hashes recorded at download time.
- **Minimal version selection** computes the build list from minimum requirements; it is deterministic and does not change when new dependency versions are released, so no lock file is needed for selection (only for integrity).

### npm `ci`
- Requires an existing `package-lock.json`/`npm-shrinkwrap.json`; errors if lock and `package.json` disagree instead of updating the lock; installs whole projects only; deletes `node_modules` first; never writes `package.json` or locks.

## Key quotes
- "You should include this file in your version control repository so that you can discuss potential changes to your external dependencies via code review, just as you would discuss potential changes to your configuration itself." (Terraform)
- "This checksum verification is intended to represent a trust on first use approach." (Terraform)
- "Unlike other dependency management systems, the build list is not saved in a “lock” file." (Go Modules Reference, MVS)
- "It will never write to `package.json` or any of the package-locks: installs are essentially frozen." (npm ci)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (No prior claim on lock files in our docs) | — | — |

## Relevance to our framework
- **Two files, two owners:** the human-edited `factory.yaml` declares *constraints* (e.g. `code-review: ^1.4`); the tool-written `factory.lock` records *selections* (exact version, resolved commit/digest, content hash) and the constraint that produced them (for reviewers, like Terraform's `constraints`).
- **Hash the content, not the archive** (Terraform `h1:` / Go `h1:` / skills `computedHash`), so a skill fetched from git, an OCI artifact or a tarball verifies identically.
- **Frozen install in CI, explicit upgrade locally:** `factory install` = `npm ci` semantics (fail on drift, never rewrite); `factory update [name]` = `init -upgrade` semantics, producing a lock diff that goes through review (lock-file changes are a review gate, which fits F-003's "review capacity" lens: diff only what changed).
- **Lock everything you reference remotely**, including templates/bases — Terraform's gap (modules not locked) is a known foot-gun to avoid.
- **Trust on first use + optional transparency:** record hashes at first add; later, a signed or logged index (Go sumdb style, or Sigstore Rekor, S-216) can detect re-tagged or tampered packages in our registry.
