# Microsoft Entra Agent ID: agent identities, blueprints, agent tokens and agent audit logs

> **Source record**
> - **ID:** S-296
> - **Author / org:** Microsoft (Microsoft Learn, Entra Agent ID documentation)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** pages dated 2026-10-23 to 2026-11-06, updated 2026-11-17
> - **URL:** https://learn.microsoft.com/en-us/entra/agent-id/agent-identities (+ https://learn.microsoft.com/en-us/entra/agent-id/agent-tokens, https://learn.microsoft.com/en-us/entra/agent-id/sign-in-audit-logs-agents, https://learn.microsoft.com/en-us/entra/agent-id/whats-new-agent-id)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (four pages read as source markdown)
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (Microsoft Learn content; we keep notes and short quotes)

## Summary
Entra Agent ID (now generally available) makes agents a distinct identity type in the enterprise directory. Every **agent identity** is a special service principal created from an **agent identity blueprint** (the "kind" of agent); credentials live only on the blueprint (preferably a managed identity as federated credential), so individual agent instances hold no secrets. Agents get app-only tokens for autonomous work, or delegated tokens where the **user is the subject and the agent identity is the actor**; an optional 1:1 "agent's user account" covers systems that require a user. Each agent can have a human **sponsor** accountable for it. Tokens carry agent-specific claims (`xms_act_fct`, `xms_sub_fct`, `idtyp`), and audit/sign-in logs mark every event with an `agentType`, so agent actions are distinguishable from human ones. Blueprints let admins apply Conditional Access, disable, or revoke grants for a whole class of agents at once.

## Detailed notes

### Agent identities (concepts)
- Agent identity = special service principal; `id` (object ID) unique in the tenant; display name shown across Entra, Azure, Teams, Outlook.
- **Credentials on the blueprint, not the agent.** Multi-instance mode: blueprint authenticates and issues an impersonation token the agent uses as client assertion. Single-instance mode: blueprint and agent share a client ID. Blueprint credential types: federated identity credentials, certificates, client secrets. Public clients (local agents) use auth code + PKCE with no credential.
- **Sponsor:** human user or group accountable for the agent (e.g. contact during security incidents).
- **Agent's user account (optional):** a user object decorated as an agent, 1:1 with the agent identity, for systems requiring a user account; cannot authenticate independently.
- Agent identities are single-tenant (tokens only in their home tenant); blueprints can be multitenant and create tenant-local identities.
- Blueprint as unit of governance: e.g. apply Conditional Access to all "Sales Assistant" agents, disable all of them, revoke a permission grant for all.

### Tokens
- Claims: `xms_act_fct` (actor facet: who performs), `xms_sub_fct` (subject facet: for whom), `idtyp` (user vs app), `xms_idrel` (tenant relationship).
- **User delegation:** downstream token keeps the user as subject and identifies the agent identity as actor; delegated permissions assigned to the agent identity (directly or inherited from the blueprint).
- **App-only:** agent is both actor and subject; application permissions granted by admin.
- **Agent's user account:** blueprint impersonates agent identity which impersonates the agent user; access capped by delegated permissions assigned to the agent identity.
- Clients treat tokens as opaque; resource servers validate `aud`/`exp`/`iss`, agent facets, permission type, tenant.
- Audit guidance: `azp` = requesting agent identity, `oid` = subject, facets for flow analysis, `tid` for tenant.

### Logs
- Audit logs: blueprint events appear as application events, agent identities as service principal events, agent user accounts as user events; `agentType` on `initiatedBy`, `performedBy`, `targetResources` (`notAgentic`, `agenticApp`, `agenticAppInstance`, `agentIdentityBlueprintPrincipal`, `agentIDuser`); `blueprintId` correlates instances to blueprints.
- Sign-in logs: `agentSignIn` event type; filters "Agent type" and "Is Agent"; Graph `/beta` endpoint.

### What's new (GA)
- "Microsoft Entra Agent ID is now generally available." Preview items: local agent auth (public client + PKCE), blueprint instance modes, **Client ID Metadata Document** support so MCP clients can reach Entra-protected MCP servers without pre-registration.
- Auth SDK **sidecar** for token acquisition; guides for securing Amazon Bedrock and n8n agents with Agent ID.
- Governance: access packages for OBO and autonomous scenarios; sponsor lifecycle workflows to prevent orphaned agents; Conditional Access templates for high-risk agents, autonomous agents and OBO agents. Agent registry converging into Microsoft Agent 365.

## Key quotes
- "Credentials are configured on the blueprint, not the agent identity." (agent identities)
- "The subject of the token is a user, while the actor is the agent identity." (agent identities)
- "Disable all Sales Assistant agents." (agent identities, blueprint governance example)
- "A value other than `notAgentic` indicates agent involvement." (agent logs)
- "Microsoft Entra Agent ID is now generally available." (what's new)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: every work item has an accountable human and an executing agent | Entra encodes exactly this: agent identity + human sponsor; delegated tokens carry user as subject and agent as actor | ✅ confirmed (in a shipping product) |
| F-004: runs act as the requester | Entra distinguishes "act on behalf of" (user subject, agent actor) from "agent's user account" (agent as a user); logs mark both as agentic | ⚠️ differs (requester identity preserved, but agent never disappears from the token/log) |

## Relevance to our framework
- **(a) Identity and attribution:** copy the three-level model: *blueprint* (factory agent role, e.g. "implementer") → *agent identity* (per client/run) → *sponsor* (accountable human). Log `agentType`-style markers on every event.
- **(b) Short-lived credentials:** credentials only on the blueprint/broker, never on the instance; instances get tokens via impersonation. For Microsoft-centric clients, register the factory as a multitenant blueprint and let each client tenant hold its own agent identities.
- **(c) OBO and consent:** user-subject/agent-actor tokens plus Conditional Access OBO policies are the enterprise answer to "distinguish agent from human"; sponsors + lifecycle workflows answer "consent for weeks-long work" (an accountable human remains, reassigned when they leave).
- **(d) Agent-to-agent:** CIMD support for MCP clients; agents can receive tokens with themselves as audience.
- **(e) Secrets out of context:** auth sidecar pattern; clients treat tokens as opaque.
- **Maturity:** GA (2026) for core; several pieces still preview; proprietary and Entra-only (an integration target for Microsoft clients, not our base).
