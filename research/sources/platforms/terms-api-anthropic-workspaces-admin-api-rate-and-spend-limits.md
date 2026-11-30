# Claude Platform docs: "Workspaces", "Admin API", "Rate limits" (usage tiers, spend caps, ramp limits) and "Data residency"

> **Source record**
> - **ID:** S-465
> - **Author / org:** Anthropic (Claude Platform docs)
> - **Type:** platform/repository (official documentation)
> - **Date:** living documents, undated; content as read on 2026-11-30 (pages refer to API version 2026-10-21 and to workspaces created after 2026-09-18)
> - **URL:** https://platform.claude.com/docs/en/build-with-claude/workspaces · https://platform.claude.com/docs/en/build-with-claude/administration-api · https://platform.claude.com/docs/en/api/rate-limits · https://platform.claude.com/docs/en/manage-claude/data-residency
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (pages fetched as HTML and read as plain text; code samples skipped)
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
These pages describe the tools a per-token Claude API organisation has for separating workloads and bounding spend. An organisation can hold up to 1,000 workspaces; each has its own API keys, members, files, batches, skills and prompt cache, plus optional monthly spend limits and rate limits that can only be lower than the organisation's. Rate and spend limits, though, are set per **organisation** by usage tier (Start $500, Build $1,000, Scale $200,000 monthly spend cap; Custom by arrangement), new organisations may begin in a lower "Evaluation" tier, and a "ramp limit" throttles sharp increases in token use. The Admin API automates organisations, workspaces, members, keys and service accounts. Workspaces can pin where inference runs (`allowed_inference_geos`), and on Claude Platform on AWS an IAM policy can restrict a principal to a single workspace, which the docs propose for "a workspace for each of your customers". For a multi-client factory the docs therefore offer two separation levels: workspace per client inside one organisation (shared tier, shared organisation admins, shared suspension) or organisation per client (own tier, own contract).

## Detailed notes

### Workspaces
- Every organisation has a Default Workspace (cannot be renamed, archived or deleted). IDs use the `wrkspc_` prefix; responses carry an `anthropic-workspace-id` header showing which workspace a request counted against.
- **Limit:** 1,000 workspaces per organisation by default (archived and Default excluded); more on request.
- **Keys:** a key can be scoped to one workspace and then reaches only that workspace's resources. Unscoped personal or service-account keys choose the workspace per request by header, if their account has access. Legacy workspace keys keep working after their creator leaves; personal keys stop when the user is removed.
- **Scoped resources:** Files, Message Batches, Skills; prompt caches are also isolated by workspace on the Claude API. Managed Agents sessions, memory stores and MCP tunnels live in a workspace (tunnels capped at 10 active per organisation).
- **Roles:** Workspace User, Limited Developer, Developer, Admin, Billing. Organisation admins automatically get Workspace Admin on **all** workspaces and cannot be removed while they hold the role; billing members get Workspace Billing everywhere.
- **Claude Code workspace:** created automatically when a member first signs in to Claude Code with a Console account; per-user keys minted at sign-in; rate-limited separately; the only workspace with per-user monthly spend limits.
- **Archiving** a workspace archives all its keys within seconds and cannot be undone; history stays for reporting.
- **Cloud platforms:** on Claude Platform on AWS, IAM policies naming a workspace's ARN grant or deny access, and the docs state that if you use a workspace per customer these policies can limit each IAM principal to one customer's workspace (with the caveat that a Console session covers the whole organisation and some Console pages bypass IAM). On Claude Models on Google Cloud (Anthropic managed), IAM roles apply to every workspace in a project, so workspaces "don't limit who can read, use, or manage" resources; for hard separation use a separate Google Cloud project, which gets its own Anthropic organisation.
- Suggested uses in the docs: environment separation, team or department isolation, project-based cost tracking. Usage and cost are reported per workspace through the Usage and Cost Analytics API.

### Admin API
- Available to Claude Console and Claude Enterprise organisations, not to claude.ai Team plans or individual Console accounts.
- Credentials: an Admin API key (`sk-ant-admin...`, only admins can create one), an `org:admin` OAuth token (from interactive login or Workload Identity Federation for CI), or an unscoped personal/service-account key. Service accounts, federation issuers and federation rules need an `org:admin` OAuth token.
- Manages organisation members and roles, invites, workspaces and workspace members, API keys (list, rename, deactivate; each shows `expires_at`, `principal` and `scope`) and service accounts. Organisation roles: user, claude_code_user, developer, billing, admin.
- An `org:admin` token reaches the whole organisation regardless of the workspace its profile is bound to.

### Rate limits and spend limits
- Two kinds of limit: **spend limits** (maximum monthly cost) and **rate limits** (RPM, input tokens per minute, output tokens per minute, per model class). Service limits are enforced at the organisation level; workspaces can only be given lower limits.
- **Tiers:** placed automatically by usage history and account standing. New or low-history organisations "may start in the Evaluation tier" below standard limits, as a fraud and abuse control.
- **Monthly spend caps:** Start $500; Build $1,000; Scale $200,000; Custom has no cap (arranged with the account team). At the cap, requests return HTTP 429 `rate_limit_error` with `error_code: enforced_spend_limit_reached` and **no `retry-after`** until 00:00 UTC on the 1st of next month, unless a higher tier is granted. A self-set spend limit below the cap returns HTTP 400 `invalid_request_error`.
- **Example standard rate limits** (Opus 5.5): Start 4,000 RPM, 2M input TPM, 400k output TPM; Build 10,000 RPM, 5M, 1M; Scale 13,000 RPM, 10M, 2M. Cached input tokens do not count toward input-token limits.
- **Ramp limits:** usage on a model may grow by at most a step above the organisation's recent per-minute peak each minute; a burst within seconds counts as a sharp increase (429 `ramp_limit_exceeded`). Advice: start scheduled or bulk jobs at a low rate and spread requests. The Batch API is not subject to ramp limits.
- Rate limits are shared across all `inference_geo` values. Workspace limits are per limiter type; organisation limits always apply even if workspace limits add up to more.
- Caveat: a spend limit on the Default Workspace may not count Console, Managed Agents or Console-login Claude Code usage. Workspace spend email alerts are available where Anthropic bills directly.
- Higher limits: "Request tier increase" in the Console; Claude Platform on AWS starts new organisations on Start and moves up with paid AWS Marketplace invoices.
- Managed Agents endpoints have separate limits (300 create, 1,200 read requests per minute per organisation).

### Data residency
- Two settings: **inference geo** (per request, `"global"` default or `"us"`; or a workspace default) and **workspace geo** (where data is stored at rest and endpoint processing happens; set at workspace creation, cannot change; `"us"` is currently the only value).
- Workspaces can restrict `allowed_inference_geos` (a request outside the list gets 400) and set `default_inference_geo`, via Console or Admin API.
- US-only inference costs 1.1× standard rates for Claude 4.6 and later; same multiplier on Claude Platform on AWS, Anthropic-managed Google Cloud and Foundry's US Data Zone; Bedrock and Google-managed Vertex set their own regional pricing.

## Key quotes
1. "Maximum 1,000 workspaces for each organization by default" (Workspaces, How workspaces work)
2. "If you use a workspace for each of your customers, these policies can limit each IAM principal to one customer's workspace." (Workspaces, Access on cloud platforms, Claude Platform on AWS)
3. "Workspaces in that project keep resources apart, but they don't limit who can read, use, or manage those resources." (Workspaces, Claude Models on Google Cloud)
4. "Organization-wide limits always apply, even if workspace limits add up to more." (Rate limits, Setting lower limits for workspaces)
5. "Start scheduled or bulk jobs at a low rate and spread requests evenly, rather than sending everything at once." (Rate limits, Ramp limits)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Cost: "The factory's key and provider workspace are dedicated ... A shared key undercounts and lets the provider cap cut steps mid-run" | Spend caps stop all requests with a 429 that has no retry-after until next month; workspace spend limits return 400; usage is reported per workspace | ✅ confirmed; adds that the organisation tier cap can cut runs even when the workspace limit is not reached |
| Security: "Model key: one key per client; a spend cap set at the provider" | Per-workspace spend and rate limits exist, but only below the organisation's tier; organisation admins see every workspace | ✅ a per-client cap is possible at workspace level; ⚠️ isolation from other clients is not complete inside one organisation |
| Security: "One factory per client, no shared key" | A workspace-scoped key reaches only its workspace; prompt caches are workspace-isolated | ✅ a workspace-scoped key per client meets "no shared key" even inside one organisation |
| Cost: "Unpriced models fail closed" / caps checked at the proxy | Provider limits are a second, coarser wall: monthly, organisation-wide, plus ramp limits on bursts | ✅ complementary, not a replacement |

## Relevance to our framework
- **(a) Pattern:** two separation levels. **Workspace per client** gives a scoped key, separate cache, files and usage report, and a per-client spend and rate ceiling, but shares the organisation's tier, admins and suspension fate. **Organisation per client** gives its own contract, tier, admins and residency defaults, at the cost of starting at a low tier (Evaluation or Start, $500 monthly cap) and asking for increases.
- **(b) Lightest adoption:** default to the client's own organisation (S-464) with one dedicated workspace for the factory, a workspace-scoped service-account key held only at the run proxy, a workspace spend limit equal to our `monthlyBudgetUsd`, and `allowed_inference_geos` set where the client needs residency. Onboarding asks the client for a tier increase before the first heavy week, because Start's $500 cap and the ramp limit will throttle a 24/7 factory; the scheduler already spreads work, and lane runs should start slowly after idle periods. Read the `anthropic-workspace-id` response header into the run log as proof of which workspace paid. Where we hold the account (exception), use one workspace per client in a dedicated organisation per client where possible; never one organisation for all clients.
- **(c) Values:** serves **5 Safe by structure** (scoped key, provider-side cap as an outer wall that holds even if our proxy count is wrong) and **9 The client owns it** (client organisation, client admins). Serves **6 Autonomy inside bounds**: the provider cap is a fixed bound outside the agent. Strains **1 Thin by default** only slightly: the Admin API could automate workspace and key setup, but at one client per onboarding a manual Console step is thinner; we borrow the Admin API only if we reach many clients (**4 Borrow proven parts**).
