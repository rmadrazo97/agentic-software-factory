# Codex enterprise docs: Roles and workspace permissions, @ChatGPT in Slack and Teams, Usage limits and spend controls, Admin rollout guide

> **Source record**
> - **ID:** S-121
> - **Author / org:** OpenAI (Codex / ChatGPT Enterprise admin documentation)
> - **Type:** article (official docs pages, read as one set)
> - **Date:** unknown (living docs; no date shown on the pages)
> - **URL:** https://learn.chatgpt.com/codex/enterprise/roles-and-workspace-permissions
>   - https://learn.chatgpt.com/codex/enterprise/chatgpt-slack-and-teams
>   - https://learn.chatgpt.com/codex/enterprise/usage-limits
>   - https://learn.chatgpt.com/docs/enterprise/admin-setup (the old developers.openai.com/codex/enterprise/admin-setup URL redirects here)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial (the four pages were read in full as extracted text; linked pages on groups/SCIM, analytics, the Compliance API, managed configuration and the Help Center spend articles were not read)
> - **Cited in:** —
> - **Agenda:** Q10
> - **Content policy:** notes only (copyrighted)

## Summary
OpenAI's admin docs for rolling Codex out across a company are the clearest vendor statement we found of how a multi-user agent system layers permissions. A request must pass **every** applicable boundary: workspace seat and role, local runtime policy, cloud entitlement, plugin controls, and the connected system's own permissions (repository access always comes from the source system, never from the agent product). For chat, the @ChatGPT Slack/Teams surface uses a **shared company service account** for tools and data, but a Codex cloud task started from Slack **runs as the requesting user**, and the service account does not need GitHub access. Roles are additive custom roles assignable through (SCIM-synced) groups, and spend controls exist at both workspace and per-user level. This is a reference model for our identity and governance layer, and a warning about the complexity a mature vendor ends up with.

## Detailed notes

### Control boundaries (Roles and workspace permissions)
- Six boundaries: ChatGPT workspace, local clients, Codex cloud, Platform API, plugins, connected systems. A request must pass each one that applies; e.g. workspace access can make a plugin available, but the connected service still decides what the signed-in account can read; a local permission profile can restrict a run but cannot grant a feature or model.
- **Seats** decide which product surfaces a member can reach; **built-in roles** (Owner, Admin, Member, Analytics Viewer) decide administrative authority; **custom roles** decide which features a member can use. Custom roles do not grant permissions in connected systems.
- Custom-role permissions have Default / On / Off states and combine **additively** (On in one role wins over Off in another), so admins are told to review both direct and group-based assignments. Groups can be manual or SCIM-synced; a member can hold several roles.
- Codex-specific permissions: use Codex locally; use Codex in the cloud (cloud is off by default for Enterprise workspaces); "Manage workspace environments" (create/edit shared environments) is separate, requires cloud access and is off by default. Members can still manage their own personal environments.
- Local runtime policy (managed configuration, permission profiles) constrains commands, filesystem, network and approvals on the device but does not change seats, roles or model entitlements. Cloud environments do not inherit local device policy.
- Repository access: users still need the right access in the connected repositories and services; Codex permissions do not grant it.

### Chat surfaces (@ChatGPT in Slack and Microsoft Teams)
- Responsibilities are split: ChatGPT workspace admin (connect platform, create the "surface", choose plugins), Slack/Teams admin (approve and install, Teams audience assignment), connection owner (prepares approved company accounts), pilot owner (defines audience, including people who should *not* have access).
- One surface per Slack workspace (each workspace in Enterprise Grid needs its own).
- **Shared company access:** surface plugins use the configured company account's permissions, which may differ from participants' personal access; members do not each authenticate it. The bot does not inherit a person's file, app or private-channel access. Personal plugin access needs separate authorization. Replies are visible to everyone in the conversation.
- "Selected channels only" scoping does not block direct messages; the validation checklist explicitly tests an approved channel, an excluded channel and DMs.
- **Codex Cloud from Slack:** grant RBAC access to the surface's service account *and* the requesting users; publish a shared cloud environment; verify each requesting user's access to the environment and to repositories. The service account finds environments; the coding task runs as the requesting user.
- After any permission or connection change, repeat validation before widening access; coordinate surfaces and connections at offboarding.
- The page does not say how a Slack/Teams identity is matched to a ChatGPT identity, and does not describe audit logging for the surfaces.

### Spend (Usage limits and spend controls)
- Workspace usage limits and spend controls apply to eligible activity on workspace credits, which can include some (not all) Codex activity; they do not govern API Platform billing.
- Per-user spend limits exist alongside workspace-level controls (the page mentions them for a faster, more expensive model tier and recommends reviewing per-user limits before enabling it). Exhausted limits can pause access. Group-level limits, alerts and reset behaviour are deferred to Help Center articles we did not read.

### Admin rollout guide
- Keep built-in admin roles to people who actually administer the workspace; workspace access does not grant repository, file or action access in a connected service.
- Audit and investigation records come from a Compliance API; aggregated usage from an Analytics API and dashboards.

## Key quotes
1. Roles page: "A request must pass every boundary that applies to it."
2. Roles page: "Ordinary role permissions combine additively."
3. Slack/Teams page: "It does not inherit a person’s file, app, or private-channel access."
4. Slack/Teams page: "The service account finds environments; the coding task runs as the requesting user."
5. Usage limits page: "Existing per-user spend limits apply to eligible Ultrafast usage."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 7: an author identity separate from the reviewer identity | Not addressed directly; the source separates the shared bot account (discovery, tools) from the requesting user's identity (task execution), and leaves repository rights to the source system | ⚠️ related, not the same claim |

## Relevance to our framework
- **Company size.** The full model (seats, additive custom roles, SCIM groups, compliance API) is sized for enterprises and is too heavy for **solo** and most **startup** clients. For **SMB (50–150)** a reduced version is right: 3–4 fixed roles, groups synced from the client's IdP, per-user and workspace budgets.
- **Build vs reuse.** Reuse: the client's IdP (SSO/SCIM) for groups, the VCS for repository permissions (never duplicate repo ACLs in our layer), the chat platform's install/admin approval. Build (thin): a role check per factory action, the bot-vs-requester identity split, and per-user plus per-workspace budget counters in the Core (already planned per ADR-0001).
- **License and neutrality.** Notes only; proprietary product. The *pattern* is vendor-neutral and maps onto any harness behind our seam.
- **Integration pattern.** Adopt three rules: (1) layered checks, where our layer can only narrow, never widen, what the VCS and chat platform allow; (2) the chat bot is a shared service identity used for discovery and posting, but work runs as (or is attributed to) the linked requesting user, so PR authorship and audit point at a person; (3) channel scoping is not an access control (DMs bypass it), so authorization must be per user, not per channel. Avoid additive-role semantics; deny-wins is easier for small clients to reason about.
