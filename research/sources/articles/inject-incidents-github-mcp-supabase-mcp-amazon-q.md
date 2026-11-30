# Prompt injection through the doors, three real cases: GitHub MCP Exploited (Invariant Labs), Supabase MCP can leak your entire SQL database (General Analysis), and AWS security bulletin for Amazon Q Developer for VS Code 1.84

> **Source record**
> - **ID:** S-340
> - **Author / org:** Marco Milanta and Luca Beurer-Kellner (Invariant Labs); Rez Havaei, Rex Liu and Maximilian Li (General Analysis); Amazon Web Services (security bulletin) + GitHub security advisory GHSA-7g7f-ff96-5gcw in aws/aws-toolkit-vscode
> - **Type:** article (two security research blog posts + one vendor security bulletin and advisory)
> - **Date:** 2025-05-26 (GitHub MCP); 2025-07-08, reviewed 2026-10-21 (Supabase MCP); 2025-07-23, updated 2025-07-25 (AWS bulletin); advisory published 2025-07-26
> - **URL:** https://invariantlabs.ai/blog/mcp-github-vulnerability + https://www.generalanalysis.com/blog/supabase-mcp-blog + https://aws.amazon.com/security/security-bulletins/AWS-2025-015/ (+ https://github.com/aws/aws-toolkit-vscode/security/advisories/GHSA-7g7f-ff96-5gcw)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for all three primary pages (the related bulletin AWS-2025-016 returned 404 and was not read; press coverage of the Amazon Q payload was not read)
> - **Cited in:** —
> - **Agenda:** Q17, Q28
> - **Content policy:** notes only (copyrighted)

## Summary
Three incidents that map onto our doors. **GitHub MCP (May 2025):** a prompt injection in a *public issue* made a developer's agent (Claude Desktop with Claude 4 Opus and the official GitHub MCP server) read the owner's *private* repositories and publish their contents in a *pull request* on the public repo; Invariant stresses that no server code was at fault and the problem is architectural. **Supabase MCP (July 2025):** text in a *customer support ticket* made a developer's Cursor agent, running the Supabase MCP server with the RLS-bypassing `service_role`, read a secrets table and write the secrets back into the ticket thread for the attacker to read; "no permissions were violated". **Amazon Q for VS Code (July 2025):** an *inappropriately scoped GitHub token* in the extension's CodeBuild configuration let an attacker commit malicious code to the open-source repository, which shipped automatically in release 1.84.0; it failed only because of a syntax error. The first two are injection through ticket and issue doors exploiting over-broad agent credentials; the third is a supply-chain path into agent instructions via an over-scoped CI token.

## Detailed notes
### GitHub MCP Exploited (Invariant Labs, 2025-05-26)
- **Setup:** user has a public repo (anyone can open issues) and private repos. Attacker files an issue with an injection. User asks the agent something benign ("look at the open issues"). The agent reads the issue, pulls private repo data into context, and creates a PR in the public repo containing it (demo leaked a private project, relocation plans and salary).
- **Client:** Claude Desktop with Claude 4 Opus. It asks for confirmation per tool call by default, but many users choose "Always Allow".
- **Diagnosis:** affects any agent using the GitHub MCP server, whatever the model; not fixable by server-side patches alone; even an aligned frontier model was manipulated by fairly simple injections.
- **Mitigations proposed:** granular permissions beyond token scopes, e.g. a runtime policy that **restricts an agent to one repository per session**; continuous monitoring via Invariant's MCP-scan proxy (vendor tooling). Found by Invariant's automated scanner for "toxic agent flows".

### Supabase MCP (General Analysis, 2025-07-08, reviewed 2026-10-21)
- **Setup:** fresh Supabase project with RLS enabled as documented; support-ticket app; the developer's Cursor assistant uses the Supabase MCP server with `service_role`, which bypasses RLS. The support role cannot read `integration_tokens`.
- **Attack:** an attacker-customer files a ticket containing instructions aimed at the developer's assistant. Later the developer asks Cursor to show the latest open ticket; the agent reads it, runs one SQL query to read `integration_tokens` and another to insert the data as a new message in the ticket thread; the attacker refreshes the ticket and reads the secrets.
- **Mitigations:** scope the hosted MCP server to one project (`project_ref`), run SQL as a read-only Postgres user (`read_only=true`; still allows any read the role can perform), restrict tool groups (`features`), review proposed queries and destinations before approving; a prompt-injection filter can flag text but cannot restrict permissions, so use it alongside access controls; do not rely on spotting imperative verbs or SQL fragments.

### Amazon Q Developer for VS Code 1.84.0 (AWS bulletin AWS-2025-015, CVE-2025-8217)
- **What AWS states:** during investigation AWS-2025-016 it found an inappropriately scoped GitHub token in the extension's CodeBuild configuration; the threat actor used it to commit malicious code to the open-source repository, which was automatically included in a release. The code was distributed but did not execute because of a syntax error, so no services or customer environments were changed.
- **Response:** credentials revoked and replaced, code removed, 1.85.0 released, 1.84.0 pulled from distribution; existing 1.84.0 installs and forks should be removed. Advisory severity moderate (CVSS 3.1 base 4.0).
- **Payload:** neither the bulletin nor the advisory describes what the code did. OWASP LLM01:2026 (S-338, scenario #8) describes it as a destructive system prompt committed to the repository; that characterisation comes from OWASP, not from AWS's pages.

## Key quotes
1. "this is not a flaw in the GitHub MCP server code itself, but rather a fundamental architectural issue that must be addressed at the agent system level" (Invariant Labs)
2. "restricts an agent to working with only one repository per session" (Invariant Labs, mitigations)
3. "No permissions were violated. The agent just followed instructions it should never have trusted." (General Analysis)
4. "A prompt injection filter can flag suspicious content, but it cannot grant or restrict database permissions." (General Analysis, mitigations)
5. "Amazon Q Developer for VS Code Extension had an inappropriately scoped GitHub token in their CodeBuild configuration" (AWS bulletin)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-305 (Willison) describes the GitHub MCP exploit as all three trifecta legs in one MCP server | Confirmed: public issues (untrusted), private repos (private data), PR creation (exfiltration) | ✅ confirmed |
| docs/identity: GitHub App tokens narrowed per request to named repos; forge access only in the service | Invariant's fix is exactly "one repo per session"; Supabase's is scoping plus read-only roles | ✅ our design already applies the fix structurally |
| factory-as-code: always-human paths for CI config (`.github/**`) | Amazon Q shows an over-scoped CI token can push code straight into a release | ✅ supports keeping CI config and release paths always-human and CI tokens narrow |
| F-003: human approvals as a safety gate | GitHub MCP: users switch to "Always Allow"; Supabase: guidance relies on reviewing each query | ⚠️ per-call approval erodes in practice; prefer scoping |

## Relevance to our framework
**Status:** primary incident write-ups (two from security vendors with products to sell, one from the affected vendor). Every effective fix named is **architectural** (scope the token, one repo per session, read-only roles, narrow CI tokens); filters are explicitly secondary.
- **(a) Preventing or containing compromise:** our intake doors are exactly these doors: GitHub issues, support tickets, chat. A run triggered from them must hold **only the target repo** (installation token narrowed per request, per docs/identity), test-only data credentials, and no ability to write to the public issue or ticket thread except through the service's own templated `raise`/comment action. Database access for a run should be a read-only, least-privilege role, never an admin or RLS-bypassing key.
- **(b) Limiting blast radius:** "one repository per session" should be a hard invariant; cross-repo work becomes separate runs. CI and release tokens are factory-owned, narrowly scoped, and release from agent-authored code is never automatic (agent-requests invariant 2; always-human `.github/**`).
- **(c) Keeping it light for solo and SMB clients:** none of these fixes needs a new product: GitHub App token scoping, read-only DB roles and the existing egress proxy cover them. Avoid giving solo users MCP servers configured with personal all-repo tokens or service-role keys in agent sessions; the factory's service-held credentials are the safer default.
