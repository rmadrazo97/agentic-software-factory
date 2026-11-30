# OpenFGA: Authorization for Agents (AI Agent Authorization use case, Modeling Agents as Principals, Task-Based Authorization for Agents) + adoption evidence

> **Source record**
> - **ID:** S-302
> - **Author / org:** OpenFGA project (CNCF; openfga.dev)
> - **Type:** platform/repository (official documentation + repository metadata)
> - **Date:** pages last modified 2026-09-28; repository state 2026-11-29
> - **URL:** https://openfga.dev/docs/use-cases/ai-agent-authorization (+ https://openfga.dev/docs/modeling/agents/agents-as-principals, https://openfga.dev/docs/modeling/agents/task-based-authorization, https://github.com/openfga/openfga `LICENSE` and git tags, https://github.com/openfga/community `ADOPTERS.md`, CNCF landscape `landscape.yml`; integration evidence from https://auth0.com/ai/docs/sdks/langchain-sdk and https://github.com/auth0/auth0-ai-python)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the three agent pages and ADOPTERS read in full; the RAG and MCP-authorization modeling pages were fetched but only skimmed; the model DSL code blocks did not render in the fetched text (tuples did)
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (docs; code Apache-2.0)

## Summary
OpenFGA is the open-source, Zanzibar-style relationship-based authorization engine (ReBAC) behind Okta's Auth0 FGA. Its agent guidance argues that agents act *on behalf of* users but not *as* them: an agent should be a **first-class principal** with its own identity, receive **delegated, explicit and revocable** permissions (e.g. a `can_act_on_behalf_of` relation), and be bounded in scope. The task-based pattern goes further: an agent's **task starts with no permissions**, gets tuples for just what the task needs (per tool or per tool resource), optionally limited by **expiry or call-count conditions**, scoped to a **session** ("allow for this session") or an **agent** ("always allow"), bound to the calling agent with contextual tuples, narrowed again for **sub-agents**, and **deleted when the task ends**. Every request then needs two checks: the user's access and the task's permission. It is the best-documented OSS model for "permissioning beyond per-tool auto-approval".

## Detailed notes

### Project facts (adoption evidence)
- **License:** Apache-2.0. **Foundation:** CNCF **Incubating** (sandbox accepted 2022-09-14, incubating 2025-10-28, per the CNCF landscape file).
- **Production users (ADOPTERS.md, ~45 companies):** Auth0 FGA (Okta's hosted product runs on OpenFGA), Grafana Labs (migrating RBAC to OpenFGA), Docker, Canonical, Supabase (Management API authorization), Sourcegraph, Headspace, Wolt, Read AI, the Linux Foundation (LFX platform **and LFX MCP server**), Distyl ("fine-grained access control in their agentic platform"), CAIPE.io (authorization "for users, agents, tools"), Incus, SigNoz, Apache Syncope.
- **Release cadence (git tags):** v1.18.0 (2026-06-16) through v1.23.0 (2026-11-20): six minor releases in about five months.
- **Agent-framework integration evidence:** Auth0's open-source `auth0-ai-python` (Apache-2.0) has an `FGAAuthorizer` built on the `openfga_sdk` whose `api_url` is configurable (default the Auth0 FGA SaaS endpoint), plus `auth0-ai-langchain` (LangChain/LangGraph: OpenFGA RAG retriever and "OpenFGA-based tool authorizers"), `auth0-ai-llamaindex` and `auth0-ai-ms-agent` (Microsoft Agent Framework; FGA listed as "coming soon"). TypeScript equivalents exist in `auth0-ai-js`.

### AI Agent Authorization (use-case page)
- Agents are first-class principals (left side of tuples), so `check`, `list-objects` and `list-users` work for agents.
- "Permissions are delegated, not copied": relations such as `can_act_on_behalf_of` make delegation explicit and revocable. Scope is bounded to a workspace, document set or tool.
- ReBAC fits because agent workflows are graph-shaped; reverse queries let an agent ask "what can I see?" without scanning everything.

### Modeling Agents as Principals
- Add an `agent` type and allow it wherever `user` is allowed for the relations agents should hold (organization member, project member, issue reporter/assignee). No new permission types needed.
- Example: `agent:triage-bot` as member of `project:alpha` can read the project's issues but cannot edit or delete; direct assignment to one issue allows editing only that issue.
- Orthogonal to task-based authorization: this defines what an agent may do *in general*; tasks constrain it at runtime. Recommendations: least privilege (project over organization), no `agent:*` wildcards in production.

### Task-Based Authorization for Agents
- Motivation: agent credentials (user or service) usually grant broad access because underlying systems lack fine-grained permissions; "Consent prompts and service credentials are too coarse for agent use cases."
- Tool model for MCP: `tool` (e.g. `slack_send_message`) and `tool_resource` (a specific channel); `can_call` on a tool covers its resources; contextual tuples link resource to tool at query time.
- Domain models add `task` as a principal next to `user` (e.g. task gets `write` on a project).
- Scoping: `can_call` can be granted to a `task`, to `session#task` ("allow for this session") or `agent#task` ("always allow"). Each task is linked to its session and agent.
- Conditions: `expiration` (grant time + duration, e.g. 10m) and `max_call_count`; caller passes current time/count at check time.
- Binding: an intersection requires both the grant and a contextual tuple proving the calling agent is linked to the task; a different agent fails the check.
- Sub-agents start with nothing; either share the task or create a narrower task. On completion, delete the task's tuples to revoke.
- Notes that mapping user intent to permissions is an open research area (links to several 2026 talks and papers).

## Key quotes
1. "Autonomous and copilot agents act on behalf of users — but “on behalf of” is not the same as “as.”" (AI Agent Authorization)
2. "A well-modeled agent has its own identity, inherits only the permissions it actually needs, and can be revoked independently of the user it serves." (AI Agent Authorization)
3. "Consent prompts and service credentials are too coarse for agent use cases." (Task-Based Authorization)
4. "Agents start with no permissions and receive only what a given task requires." (Task-Based Authorization)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-004: "Our layer only narrows permissions"; roles are deny-wins | OpenFGA's task model is purely additive grants checked *in addition to* the user's own access (two checks), which only narrows what the agent can do | ✅ consistent (the narrowing comes from the double check) |
| F-005: permission levels Ship/Build/Propose | Can be modelled as relations on an app/repo object, with agents and tasks as principals | ✅ expressible |

## Relevance to our framework
**Maturity:** OpenFGA core is production-grade (CNCF incubating, large adopters, monthly releases); the agent modeling guides are recent (Sept 2026) patterns, not a standard. Auth0's agent-framework SDKs are open source but default to Auth0's hosted FGA.
- **(a) Agent identity and attribution:** model `user`, `agent` and `task` (= our run) as distinct principals; every tool-call check records which task and agent acted for which user, giving the agent-vs-human split in the authorization log.
- **(b) Short-lived, scoped credentials:** complement token scoping with **task tuples**: grant per run, per tool or tool resource (repo, environment), with `expiration` and `max_call_count` conditions; delete on completion. This gives revocation that OAuth tokens alone lack.
- **(c) OBO and consent:** map consent answers to tuple scope: "this run" = task, "this session" = `session#task`, "always for this agent" = `agent#task`. Long-running (weeks) work becomes a standing, revocable grant instead of a long-lived token; our Ship/Build/Propose levels bound what any grant can reach.
- **(d) Agent-to-agent trust:** sub-agents get a new, narrower task, and the agent-to-task binding (contextual tuple) stops another agent from reusing a task's grant.
- **(e) Secrets out of model context:** OpenFGA holds no secrets; the gateway calls `check` before handing a tool call a credential, so the model never needs a broad credential to be "trusted" with.
