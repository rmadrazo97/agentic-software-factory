# The MCP Registry and `server.json` (metadata, versions, packages, ownership verification)

> **Source record**
> - **ID:** S-212
> - **Author / org:** Model Context Protocol project (`modelcontextprotocol/registry`)
> - **Type:** platform/repository (spec docs, schema, publishing guides)
> - **Date:** current schema `2025-12-11` plus an unreleased draft; repository HEAD 2026-11-28; registry marked "in preview"
> - **URL:** https://github.com/modelcontextprotocol/registry (docs/reference/server-json/generic-server-json.md, official-registry-requirements.md, CHANGELOG.md; docs/modelcontextprotocol-io/versioning.mdx, package-types.mdx, authentication.mdx, registry-aggregators.mdx, github-actions.mdx); published at https://registry.modelcontextprotocol.io
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for versioning, package types, official-registry requirements and aggregators; 🟡 generic-server-json.md skimmed (field list), the full JSON Schema file not read line by line
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only. Repository is mid-relicensing (MIT -> Apache-2.0 for code/spec, CC-BY-4.0 for docs); short JSON excerpts reproduced with attribution.

## Summary
`server.json` is a declarative descriptor of one MCP server version: a reverse-DNS `name`, `version`, and either `packages` (npm, PyPI, NuGet, Cargo, OCI image, or MCPB bundle, each with its own `version`/identifier and `transport`) or `remotes` (hosted URLs). It is validated against a **dated, versioned JSON Schema** referenced by `$schema`. The official registry is a metaregistry: it stores metadata only, points to packages in trusted public registries, enforces **namespace ownership** (GitHub or DNS) and **package ownership** (back-reference from the package to the server name), forbids version ranges, and makes each published version immutable. Downstream "aggregators"/"subregistries" mirror it and add their own `_meta` (ratings, scans).

## Detailed notes

### Shape of `server.json`
- Top level: `$schema` (e.g. `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`), `name` (`io.github.user/x` or `com.example/x`), `title`, `description`, `websiteUrl`, `repository {url, source}`, `version`, `packages[]`, `remotes[]`, `_meta`.
- Package fields: `registryType` (`npm|pypi|nuget|cargo|oci|mcpb`), `registryBaseUrl`, `identifier`, `version`, `runtimeHint` (e.g. npx/uvx/dnx), `transport {type: stdio|streamable-http|sse}`, `runtimeArguments`, `packageArguments`, `environmentVariables` (each with `isRequired`, `isSecret`, `default`, `choices`, `format`), `fileSha256` (MCPB). Remotes take `url`, `headers`, and (draft) template `variables` such as `{baseUrl}`.
- Schema evolution: each schema release is a dated URL with a changelog entry and migration note (2025-07-09 -> 09-16 -> 09-29 -> 10-11 -> 10-17 -> 12-11, plus a Draft section). `mcp-publisher publish` rejects empty, non-existent or non-current schema versions.

### Versioning rules
- `version` is **required**, must be **unique per publication**, and once published the version and metadata **cannot be changed** (only `status` can move to deprecated/deleted).
- SemVer recommended but any string allowed; non-semver versions are always marked "latest".
- **Version ranges are prohibited** (`^1.2.3`, `~1.2.3`, `>=`, `1.x`, `1.2.*`, `1 - 2`, `||`), as an error-prevention mechanism.
- Best practice: align server version with the package version; with several packages, server version = overall release; for metadata-only re-publishes use prerelease suffixes (`1.2.3-1`), noting they sort before `1.2.3`.

### Ownership and trust
- **Namespace auth:** GitHub login grants `io.github.<user>/*`; org namespaces require org **Owner** role; DNS/HTTP auth grants `com.example.*/*` via a TXT record holding an Ed25519 or ECDSA P-384 public key (`v=MCPv1; k=ed25519; p=...`), keys can live in cloud KMS.
- **Package ownership back-references:** npm `package.json` field `mcpName`; PyPI/NuGet/Cargo README token `mcp-name: <server name>`; OCI image label/annotation `io.modelcontextprotocol.server.name`; MCPB URL must contain "mcp" and entry must carry `fileSha256` ("The MCP Registry does not validate this hash; however, MCP clients do validate the hash before installation").
- **Restricted base URLs:** only public registries (registry.npmjs.org, pypi.org, api.nuget.org, crates.io, Docker Hub/GHCR/Quay/`*.pkg.dev`/`*.azurecr.io`/MCR, GitHub/GitLab releases). Private registries and mirrors are not allowed in the official registry.
- `_meta` in `server.json`: only `io.modelcontextprotocol.registry/publisher-provided` is kept (max 4 KB); reverse-DNS subkeys recommended. Registry-managed metadata (`status`, `publishedAt`, `updatedAt`, `isLatest`) comes back at response level, separate from the publisher's file. Size limit 128 KiB per version, 4,096 bytes per string in packages/remotes.

### Distribution topology
- Official registry exposes an unauthenticated read-only REST API (`GET /v0.1/servers`); no uptime/durability guarantees; aggregators should scrape about hourly and keep `status` fresh, and may drop `deleted` servers.
- A **subregistry** implements the same OpenAPI and may inject its own `_meta` (e.g. `com.example.subregistry/custom` with ratings, download counts, security-scan results). This is how enterprises run curated internal catalogues.

### CI publishing example (github-actions.mdx)
- Recommended flow uses GitHub **OIDC** (`id-token: write`, `mcp-publisher login github-oidc`), so no stored secret. The example pins `sigstore/cosign-installer` by full commit SHA with a `# v4.1.2` comment and verifies the downloaded `mcp-publisher` archive with `cosign verify-blob --bundle ... --certificate-identity <release workflow @ tag> --certificate-oidc-issuer https://token.actions.githubusercontent.com` before running it.

## Key quotes
- "The version string **MUST** be unique for each publication of the server. Once published, the version string (and other metadata) cannot be changed." (versioning.mdx)
- "As an error prevention mechanism, the MCP Registry prohibits version strings that appear to refer to ranges of versions." (versioning.mdx)
- "Private registries and alternative mirrors are not allowed." (official-registry-requirements.md)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| ADR-0003: the factory exposes a remote MCP server | The registry supports `remotes` entries with streamable-http and headers, so our MCP door can be listed with a versioned `server.json` | ✅ confirmed (registry in preview) |

## Relevance to our framework
- **Registry entry = immutable, exact-versioned descriptor.** Our package index should store one record per published version, reject ranges at publish time, and allow only a `status` change (active/deprecated/deleted) afterwards.
- **Dated schema URL in every manifest:** follow `$schema: .../schemas/<date>/server.schema.json` (or `apiVersion`) with a changelog + migration notes per schema release; the publisher CLI rejects non-current schemas while a separate `validate` warns.
- **Separate "what the server is" from "how to run it":** our `Tool`/`McpServer` kind should mirror `packages[]` (registryType, identifier, exact version, runtimeHint, transport, declared env vars with `isSecret`) and `remotes[]`, so manifests reference MCP servers by registry name + version instead of pasting launch commands:
  ```yaml
  mcpServers:
    - ref: io.github.acme/jira-mcp@1.4.2   # resolved via registry, pinned in lock
      env: { JIRA_URL: https://acme.atlassian.net }
  ```
- **Ownership back-references** are a cheap anti-impersonation rule for our own registry: a package must name its registry entry (like `mcpName`) and the namespace must be proven (GitHub org owner or DNS key).
- **Curated subregistry for clients:** run our own subregistry (same OpenAPI) that mirrors only approved servers and adds `_meta` for risk tier and scan results; managed clients point at it.
- **Extension metadata** goes under a reverse-DNS key (`dev.ourfactory/...`), never new top-level fields.
