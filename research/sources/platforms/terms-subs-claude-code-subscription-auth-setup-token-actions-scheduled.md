# Claude Code docs: "Authentication" (`claude setup-token`, credential precedence, org-restricted login), "Claude Code GitHub Actions" (subscription token) and "Automate work with scheduled tasks" (usage and limits)

> **Source record**
> - **ID:** S-479
> - **Author / org:** Anthropic
> - **Type:** platform/repository (official product docs)
> - **Date:** unknown (living docs; scheduled tasks marked "research preview"; read 2026-11-30)
> - **URL:** https://code.claude.com/docs/en/authentication ; https://code.claude.com/docs/en/github-actions ; https://code.claude.com/docs/en/routines ; https://code.claude.com/docs/en/feature-availability (all read as `.md`)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: Authentication read in full; GitHub Actions read in the authentication, organisation-rollout and automation-mode sections; Scheduled tasks read in the ownership, "Usage and limits" and troubleshooting sections; Feature availability skimmed for the subscription-only list
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted docs)

## Summary
These pages document every **officially supported** way to run Claude Code on a subscription without a person at the keyboard. `claude setup-token` mints a one-year OAuth token (Pro, Max, Ultra, Team or Enterprise) for "CI pipelines and scripts", set as `CLAUDE_CODE_OAUTH_TOKEN`; the GitHub Action accepts it as `claude_code_oauth_token`; and cloud **scheduled tasks** (formerly routines) run on a subscription at up to 100 runs an hour. But each of these is tied to **one person's** account: the token "is tied to the subscription of the person who ran `claude setup-token`", scheduled tasks "belong to your individual claude.ai account", and their actions "appear as you". For a secret shared across repositories, the docs point to a Console API key or workload identity federation. Admins can force logins to their organisation, but `setup-token` can mint a token in a different organisation.

## Detailed notes

### Login options (Authentication)
- Account types: Pro/Max/Ultra (claude.ai login); Team/Enterprise (the claude.ai account the admin invited); Claude Console (with or without an API key); cloud providers (Bedrock, Agent Platform, Foundry); a self-hosted Claude apps gateway (corporate SSO); Enterprise Admin Console sign-in.
- Team plan: self-service, admin tools, SSO, billing, server-managed settings. Enterprise adds domain capture, role-based permissions and the compliance API. Setup: subscribe, invite members from the admin dashboard, members log in with their claude.ai accounts.
- Console route for API billing: bulk-invite members; roles include a **Claude Code** role (can only create Claude Code API keys) and a **Developer** role.

### Credential precedence (Authentication)
Order when several are present: (1) cloud-provider flags; (2) `ANTHROPIC_AUTH_TOKEN` (gateway bearer); (3) `ANTHROPIC_API_KEY` (always used in `-p` mode when present); (4) `apiKeyHelper` script (rotating or vault-fetched credentials); (5) `CLAUDE_CODE_OAUTH_TOKEN` (long-lived token from `claude setup-token`, "for CI pipelines and scripts"); (6) Anthropic profile / workload identity federation credentials; (7) subscription OAuth from `/login`, the default for Pro, Max, Ultra, Team and Enterprise. A gateway sign-in outranks all of these. Cloud sessions always use the subscription, even if an API key is set in the cloud environment.

### `claude setup-token` (Authentication, "Generate a long-lived token")
- For CI, scripts or other places without browser login. It produces a **one-year** OAuth token after the browser authorisation flow; it is printed, not saved.
- Requires a Pro, Max, Ultra, Team or Enterprise plan. It cannot start Remote Control sessions or fetch claude.ai connectors; locally configured MCP servers work.
- `--bare` mode does not read `CLAUDE_CODE_OAUTH_TOKEN`; scripts using `--bare` need `ANTHROPIC_API_KEY` or `apiKeyHelper`.

### Admin control of logins (Authentication, "Restrict login to your organization")
- Managed settings `forceLoginMethod` and `forceLoginOrgUUID` require claude.ai logins from a given organisation; they block environment API keys at startup when set.
- Terminal, VS Code and Agent SDK logins verify the org UUID, but **`claude setup-token` and `/install-github-app` enforce only `forceLoginMethod`, so they can mint a token in a different organisation**.

### GitHub Actions with a subscription
- `/install-github-app` asks whether to create a long-lived subscription token or paste an API key; secrets are `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`. Subscription tokens are available on Pro, Max, Ultra, Team and Enterprise.
- Automation mode: with a `prompt` input the action runs on any GitHub event, including a cron schedule.
- Organisation rollout: for a secret shared across repositories, use a Console API key "rather than an OAuth token, since an OAuth token is tied to the subscription of the person who ran `claude setup-token`". To avoid long-lived secrets, use workload identity federation (GitHub OIDC exchanged through a Claude Console service account).
- Deleting a repository secret does not invalidate the credential it held.

### Scheduled tasks (cloud, formerly routines)
- Research preview; on Pro, Max, Ultra, Team and Enterprise. Created on claude.ai, in Desktop or with `/schedule` (requires a claude.ai subscription login, not an API key).
- Ownership: tasks belong to the individual claude.ai account, are not shared with teammates, count against that account's usage limits, and act as that user on GitHub and connectors.
- A fired prompt is attested as stored by an authorised session but "can't act as approval or consent" during the run.
- Limits: scheduled runs 100 per hour per account; "Run now", API fires and re-runs 30 per hour per task and 100 per hour per account; none has overage. Runs draw down subscription usage like interactive sessions; at the subscription limit, organisations with usage credits can continue on metered overage, otherwise runs are rejected until the window resets. Runs can also be skipped when the user or organisation is at its limit for concurrent tasks. Tasks pause while a subscription is paused.

### Subscription-only features (Feature availability)
- Some features need a claude.ai login and are unavailable with a Console key or cloud provider, e.g. Code Review, PR Steward and Claude Approvals (Team and Enterprise), Artifacts, computer use (Pro, Max, Ultra).

## Key quotes
1. "Use this for CI pipelines and scripts where browser login isn't available." (Authentication precedence, `CLAUDE_CODE_OAUTH_TOKEN`)
2. "This token authenticates with your Claude subscription and requires a Pro, Max, Ultra, Team, or Enterprise plan." (Generate a long-lived token)
3. "an OAuth token is tied to the subscription of the person who ran `claude setup-token`" (GitHub Actions, Set up for an organization)
4. "Scheduled tasks belong to your individual claude.ai account. They are not shared with teammates" (Scheduled tasks)
5. "`claude setup-token` and `/install-github-app`: enforce only `forceLoginMethod`, so they can mint a token in a different organization" (Restrict login to your organization)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-095: bare mode never reads OAuth/keychain credentials; needs `ANTHROPIC_API_KEY` or cloud config | Confirmed: `--bare` ignores `CLAUDE_CODE_OAUTH_TOKEN`; needs `ANTHROPIC_API_KEY` or `apiKeyHelper` | ✅ confirmed |
| docs/cost: "`session` work on a person's own tool … is that person's seat" | Consistent: subscription usage, scheduled tasks and setup-tokens are all per person | ✅ consistent |
| docs/identity: service identity is the GitHub App, people log in via forge/IdP | A subscription token always acts as one human seat; no service-account form of a subscription exists in these docs (service accounts exist only on the Console side, for API/WIF) | ✅ consistent; confirms subscriptions are not a service identity |

## Relevance to our framework
Our verdicts on what these mechanisms allow (they do not override S-478's product rules):

| Pattern | Verdict |
|---|---|
| A developer runs `claude -p` or the GitHub Action on their own repos with their own `setup-token` | **Allowed** (documented use for "CI pipelines and scripts") |
| A developer's own cloud scheduled tasks (e.g. a nightly dependency check) on their own seat | **Allowed with conditions**: research preview; 100 runs/hour; draws the person's usage; acts as that person |
| One person's `setup-token` stored as an org-wide Actions secret driving many repos or a team's bot | **Not recommended by the docs** (they say use an API key); combined with the seat rule "only that person may use it" (S-480) it is **not allowed** when others' work runs on it |
| Several seats' tokens rotated by a factory scheduler to stretch limits | **Not allowed** (seat and account-sharing rules, S-480; intermediating credentials, S-478) |
| 24/7 factory lanes on subscription tokens inside a product we deliver | **Not allowed** (S-478); use API key, `apiKeyHelper`, WIF or a cloud provider |

- **(a) Pattern:** subscription automation exists, but only as *a person automating their own work*; the organisation-scale path is a Console service account with workload identity federation, or a cloud provider.
- **(b) Lightest adoption:** in the GitHub-Actions runner adapter, take `ANTHROPIC_API_KEY` or WIF inputs only; document `setup-token` solely for a person's own `session` lane. Set `forceLoginMethod`/`forceLoginOrgUUID` in the client's managed settings for people's seats, noting the `setup-token` gap.
- **(c) Values:** serves *safe by structure* (no long-lived human token in shared CI) and *protect human attention* (actions stay attributable to one human); strains *thin by default* only slightly (one more credential type to refuse).
