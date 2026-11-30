# OpenAI API: "Managing projects in the API platform" (help article), "Rate limits" guide (usage tiers, spend limits) and the Admin API Projects reference

> **Source record**
> - **ID:** S-467
> - **Author / org:** OpenAI (Help Center; API docs)
> - **Type:** platform/repository (official documentation)
> - **Date:** help article "Updated: 4 days ago" at retrieval (about 2026-11-26); rate-limit guide and API reference undated, content as read on 2026-11-30
> - **URL:** https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform · https://developers.openai.com/api/docs/guides/rate-limits · https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/projects (redirected from platform.openai.com/docs/api-reference/projects)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the help article and the rate-limit guide's tier, limit and spend sections; 🟡 the Projects API reference was only searched for project fields (residency, data retention, external key), not read end to end
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (copyrighted)

## Summary
OpenAI's unit of separation inside an API organisation is the **project**: up to 2,000 per organisation by default, each with its own members, service accounts, API keys, model permissions, rate limits, monthly spend limit (optionally enforced as a hard stop), usage view, files, storage and data residency. Resources cannot be moved between projects and projects cannot be deleted, only archived. Rate limits are set at organisation and project level, and the organisation's usage tier (Build, Launch, Grow, reached by cumulative credit purchases of $5, $100 and $500) sets an approved monthly usage limit of $500, $5,000 or $200,000. The Admin API exposes a per-project data-retention setting (including zero data retention modes) and a per-project residency choice. For a factory serving several clients, a project per client gives clean keys, caps and residency, but tier, organisation owners and the contract are still shared across the organisation.

## Detailed notes

### Projects (help article)
- Projects organise access, model and rate limits, service accounts, usage, billing and spend limits for a set of resources (models, threads, assistants, fine-tuning, storage). Organisation owners create them; default limit 2,000 per organisation. Sub-organisations under consolidated billing cannot create projects.
- **Default project:** cannot be deleted; inherits organisation configuration; members and service accounts cannot be added to it directly.
- **Residency:** eligible owners can choose a regional data and inference residency at project creation (no ZDR approval needed), or a Global project with per-request residency through regional hostnames. A different region means a new project. The API reference lists residency values such as US, EU, JP, IN, AU, AE storage-and-processing and several storage-only regions.
- **Roles:** organisation Owner (all projects, users, keys; sets organisation and project spend limits; archives projects) and Reader; project Owner and Member. Non-owners see only their projects; only project members and organisation owners see a project's files, threads and fine-tuned models.
- **Resource boundaries:** files, assistants, storage and threads are project-scoped and cannot be moved between projects. Exception: fine-tuned models in the Default project are reachable from other projects.
- **Service accounts:** system identities scoped to one project, created with a key shown once; by default read/write on all resources in the project, narrowable later. User keys can be All, Restricted (per-endpoint scopes) or Read Only.
- **Model access and rate limits:** per project, choose allowed models and set per-model rate limits.
- **Spend limits:** monthly limits at organisation and project level. Without "Enforce a hard limit" a limit only monitors; with it, requests fail after tracked spend reaches the limit, but enforcement "isn't instantaneous", so spend can slightly exceed it. Alerts at thresholds (100% by default) go to organisation and project owners.
- Usage can be broken down by project. File storage quota 100 GB.
- **Archiving** is permanent; projects cannot be deleted; history is kept for usage and billing.

### Rate limits guide
- Limits measured in RPM, RPD, TPM, TPD and others; "defined at the organization level and at the project level, not user level"; vary by model; some model families share a limit.
- OpenAI sets an approved monthly usage limit per organisation, separate from the spend limits a customer configures.
- **Usage tiers:** Free (allowed geography; $100 per month); Build ($5 total credit purchases; $500 per month); Launch ($100; $5,000 per month); Grow ($500; $200,000 per month). Tiers upgrade automatically as purchases reach thresholds. Example standard limits at Build: 5,000 RPM and 1,000,000 TPM for the main model group; at Grow: 15,000 RPM and 40,000,000 TPM.
- **Spend controls:** a spend alert notifies and traffic continues; a hard spend limit makes affected requests return 429. Rapid traffic increases now return 429 `slow_down`; overload returns 503.
- Advice for applications: be careful providing programmatic access or bulk processing; set per-user usage limits (daily, weekly or monthly) with hard caps or review against high-volume misuse. Retry with backoff honouring `Retry-After`, bound retry attempts and total time, and do not retry quota or billing errors.
- Batch and background requests with 2 h or 8 h windows have their own queued-token limit.

### Admin API Projects reference (searched)
- Project object fields include `residency` and `external_key_id` ("The external key associated with the project").
- `GET/POST /organization/projects/{project_id}/data_retention` reads and sets a project's retention type: organisation default, none, zero data retention, modified abuse monitoring, and "enhanced" variants of the last two. Eligibility rules for each type were not read.
- Endpoints exist to create projects, project users, service accounts, spend alerts, groups and admin API keys.

## Key quotes
1. "Organizations can create up to 2,000 projects by default." (Help article, Before you begin)
2. "Files, assistants, storage, and threads are scoped to their project." (Help article, Resource boundaries)
3. "Enforcement isn't instantaneous, so recorded spending can slightly exceed the configured amount." (Help article, Set spend limits and alerts)
4. "Rate limits are defined at the organization level and at the project level, not user level." (Rate limits guide)
5. "Don't retry quota, billing, or other errors that require you to take action." (Rate limits guide, Retrying with exponential backoff)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Cost: provider cap as a backstop; our proxy cap is the real stop | OpenAI's hard project spend limit is not instantaneous and is monthly | ✅ confirmed: the provider cap is a coarse outer wall, not a per-run stop |
| Security: "one key per client; a spend cap set at the provider" | A project per client gives its own service-account key, model allow-list, rate limit and enforced monthly cap | ✅ possible in one organisation; tier and owners stay shared |
| Compliance: retention per client | Retention type and residency are per project | ✅ per-client retention is configurable without a separate organisation (eligibility not read) |

## Relevance to our framework
- **(a) Pattern:** project-per-workload: a scoped service-account key, allowed models, rate limit, enforced monthly cap, residency and retention type per project, with usage broken down by project. It mirrors Anthropic workspaces (S-465), so the factory's provider seam can rely on "one isolated sub-account per factory" at either provider.
- **(b) Lightest adoption:** in the client's organisation, one project named for the factory; a service-account key (not a personal key, so it survives staff changes) held only by the run proxy; the model allow-list set to the model map's IDs; "Enforce a hard limit" on, set to `monthlyBudgetUsd`; residency and retention chosen at creation and written on the compliance sheet. Retry code treats quota and spend errors as stop conditions, matching the cost design's `limit` reason. New client organisations start at the Build tier with a $500 monthly ceiling, so onboarding includes a prepayment that reaches the tier the expected volume needs.
- **(c) Values:** serves **5 Safe by structure** (scoped key and an outer cap that holds whatever the agent does), **6 Autonomy inside bounds** (fixed provider caps) and **9 The client owns it** (project in the client's organisation; since projects cannot be moved or deleted, a project in *our* organisation can never be handed over, which argues against us holding it). Fits **3 Seams, not vendors**: "isolated sub-account with key, allow-list, cap, residency" is the capability; workspace or project is the adapter detail.
