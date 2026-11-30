# GitHub keyless access: Actions OIDC workload identity federation and GitHub App installation tokens

> **Source record**
> - **ID:** S-293
> - **Author / org:** GitHub (GitHub Docs); `actions/create-github-app-token` repository
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** docs current at retrieval (2026-11-29); mentions changes dated 2026-04-27 and 2026-07-15
> - **URL:** https://docs.github.com/en/actions/concepts/security/openid-connect (+ https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws, https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app, https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user, https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens, https://github.com/actions/create-github-app-token)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (pages downloaded; quotes checked against page text; AWS how-to page read via fetch summary)
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (GitHub Docs are CC BY 4.0; create-github-app-token is MIT; we keep notes and short quotes)

## Summary
GitHub offers the two patterns that matter most for a code factory. (1) **OIDC federation:** every Actions job can get a GitHub-signed JWT describing exactly which repo, ref, environment and workflow is running; a cloud provider's trust policy matches those claims and returns a short-lived cloud credential valid for that job, so no cloud secret is stored in GitHub. (2) **GitHub App installation tokens:** an app (identified by a private key) mints 1-hour tokens that can be narrowed per request to specific repositories (up to 500) and permissions, never beyond what the installation was granted; actions appear as `<app>[bot]`. A user-to-server variant (8-hour user tokens) acts on behalf of a user, limited to the intersection of user and app rights, and is attributed to the user with the app's badge. Together they are the reference model for "keyless, scoped, short-lived" credentials.

## Detailed notes

### Actions OIDC (concepts page)
- Flow: admin configures OIDC trust between cloud and GitHub naming which workflows may assume which role → per job, GitHub's OIDC provider issues a JWT → workflow presents it → cloud validates claims and returns a short-lived access token.
- Claims: `sub` (e.g. `repo:octo-org/octo-repo:environment:prod`), `aud`, `iss` (`https://token.actions.githubusercontent.com`), `repository`, `repository_owner`, IDs, `environment`, `ref`, `sha`, `event_name`, `actor`, `workflow`, `job_workflow_ref`, `runner_environment`, `run_id`, `run_attempt`, timing claims. Custom repository properties can be added as `repo_property_*` claims for attribute-based policies.
- Repos created after 2026-07-15 use an immutable default `sub` format including owner and repository IDs (not on GHES).
- Benefits stated: no duplicated cloud secrets in GitHub, authorization in the cloud provider's own tools, automatic rotation since each token is per-job.
- Dependabot can also use OIDC for private registries (AWS CodeArtifact, Azure DevOps Artifacts, JFrog Artifactory).

### OIDC to AWS (how-to)
- Add IAM OIDC provider `token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.
- Trust policy conditions on `aud` and `sub`; warns that a `StringLike` wildcard such as `repo:org/repo:*` lets any branch, PR merge ref or environment assume the role.
- Workflow needs `permissions: id-token: write` (lets the job request the token; grants no resource write access); `aws-actions/configure-aws-credentials` performs the exchange.

### GitHub App installation tokens
- Generate a JWT signed with the app's private key → `POST /app/installations/{id}/access_tokens`.
- Token expires after 1 hour; response states expiry, permissions and repositories.
- Optional `repositories`/`repository_ids` (up to 500) and `permissions` narrow the token; omitted = everything the installation has; can never exceed the app's grant.
- From 2026-04-27 GitHub is rolling out a stateless token format `ghs_APPID_JWT`; code assuming 40-char tokens may break.
- `actions/create-github-app-token`: inputs `owner`, `repositories`, `permission-<name>` (README recommends listing permissions explicitly); revokes the token at job end unless `skip-token-revoke`; README notes the 1-hour expiry and points long-running processes to alternatives; shows a committer string `<app-slug>[bot] <id+app-slug[bot]@users.noreply.github.com>` for attributing commits to the bot.

### Acting on behalf of a user (user access tokens)
- Requests made by an app on behalf of a user are attributed to the user; the UI shows the user's avatar with the app's identicon badge.
- Access is the intersection: resources the user can access, the app has permission for, and in accounts where the app is installed.
- User access tokens expire after 8 hours (`expires_in` 28800); refresh tokens after 6 months.

## Key quotes
- "OpenID Connect allows your workflows to exchange short-lived tokens directly from your cloud provider." (OIDC concepts)
- "only valid for a single job, and then automatically expires." (OIDC concepts)
- "The installation access token will expire after 1 hour." (installation token page)
- "The installation access token cannot be granted permissions that the app was not granted." (installation token page)
- "If you want to attribute app activity to the app instead of to a user, you should authenticate as an app installation instead." (on-behalf-of-a-user page)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-109: Cursor uses a service account with per-sender attribution | GitHub offers two native attribution modes: installation token = `app[bot]`; user token = user avatar + app badge | ✅ consistent (GitHub gives a native alternative) |
| Q26 brief: GitHub App installation tokens are short-lived and repo-scoped | 1 hour; per-request repository and permission down-scoping, capped by installation grant | ✅ confirmed |

## Relevance to our framework
- **(a) Identity and attribution:** use one factory GitHub App per client; commits/PRs by autonomous lanes as `factory[bot]`; for runs acting for a requester, use user-to-server tokens so GitHub shows requester + app badge (this resolves F-004's "runs act as the requester" with a visible agent marker).
- **(b) Short-lived credentials:** mint a per-run installation token scoped to the one repo and the minimal permissions the Ship/Build/Propose level allows (e.g. Propose = `contents:write` on a branch + `pull_requests:write`, never admin); 1-hour expiry means a broker must refresh for long runs. For test-environment deploys, use OIDC federation from CI (or from our own OIDC issuer) to the client's cloud with `sub` pinned to repo + environment.
- **(c) OBO and consent:** GitHub's intersection rule (user ∩ app ∩ installation) is the model for our permission levels: the agent can never exceed the requester.
- **(d) Agent-to-agent:** not covered.
- **(e) Secrets out of context:** the only long-lived secret is the app private key; keep it in a broker (Vault/KMS) outside sandboxes and hand only 1-hour tokens to a credential-injecting proxy, never to the model.
- **Maturity:** GA, widely used; note the 2026 token-format and `sub`-format changes.
