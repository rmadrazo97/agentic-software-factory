# SaaS Tenant Isolation Strategies: Isolating Resources in a Multi-Tenant Environment (AWS whitepaper) + Amazon Bedrock AgentCore "Use isolated sessions for agents"

> **Source record**
> - **ID:** S-348
> - **Author / org:** Amazon Web Services
> - **Type:** paper (whitepaper) + platform docs (folder: `papers/`)
> - **Date:** 2020-08-01 (whitepaper; now marked "for historical reference only"); AgentCore docs living, read 2026-11-29
> - **URL:** https://docs.aws.amazon.com/pdfs/whitepapers/latest/saas-tenant-isolation-strategies/saas-tenant-isolation-strategies.pdf (the HTML version now redirects to the SaaS Lens) ; https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-sessions.html
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: whitepaper PDF (47 pages) read for the introduction, isolation tenets, silo/pool pros and cons and tier-based isolation; the implementation chapters (account/VPC silo, IAM policy-based pool isolation, storage) were skimmed via the table of contents only. AgentCore sessions page read in full; its "Security best practices" page not read
> - **Cited in:** —
> - **Agenda:** Q5, Q28
> - **Content policy:** notes only (copyrighted)

## Summary
AWS's tenant isolation whitepaper is still the standard vocabulary for Q5. It names three models: **silo** (each tenant gets a full stack, e.g. its own account or VPC), **pool** (tenants share infrastructure and isolation is enforced by run-time policy), and **bridge** (silo some layers, pool others), plus **tier-based isolation** (sell a dedicated silo as a premium tier). Its tenets: isolation is not optional; authentication and authorisation are not isolation; isolation enforcement must not be left to individual developers but applied by a shared mechanism. Silo gives the smallest blast radius, simple compliance and cost tracking, at the cost of scaling, onboarding automation and management overhead. The AgentCore page shows what the same idea looks like for agents in 2026: each agent session runs in its own microVM, which is destroyed and its memory sanitised when the session ends, and sessions can be pinned to the user who created them.

## Detailed notes

### Whitepaper: the isolation mindset (tenets)
- **Isolation is not optional** for anything delivered multi-tenant.
- **Authentication and authorisation are not equal to isolation:** getting past a login or an API check does not mean tenants are isolated.
- **Isolation enforcement should not be left to service developers:** developers will eventually cross a tenant boundary by mistake, so scoping must come from a shared mechanism outside their view.
- If no off-the-shelf solution exists, build it rather than lower the bar.
- **Isolation is not a resource-level construct:** shared resources can still be isolated through run-time policies; isolation is not the same as separate resources.
- Domains may impose specific isolation (e.g. regulated industries requiring a database per tenant).
- Isolation serves both security and noisy-neighbour concerns; the paper emphasises security.

### Silo model
- Each tenant runs a fully siloed stack; still "SaaS" if wrapped in shared identity, onboarding, metering, metrics, deployment, analytics and operations. Isolation is end to end and generally much simpler to enforce.
- **Pros:** supports strict compliance; no noisy neighbours; easy per-tenant cost tracking; **limited blast radius** (a failure or event in one tenant's environment likely stays there).
- **Cons:** scaling limits (account limits; 20 siloed tenants manageable, a thousand hurts agility); cost (idle resources per tenant); agility (decentralised updates); heavier onboarding automation; decentralised management and monitoring.

### Pool model
- Shared infrastructure, isolation by run-time policy (IAM-scoped credentials per tenant, application-enforced filters).
- **Pros:** agility, cost efficiency (scales with aggregate load), one place to manage and deploy, faster innovation.
- **Cons:** noisy neighbours; harder cost attribution; **blast radius** (an outage in a pooled environment will likely impact all tenants, requiring deeper investment in resilience); compliance pushback from customers unwilling to share infrastructure, which may force some parts into silos.

### Bridge and tier-based isolation
- Bridge: apply silo or pool per layer or per service where it fits.
- Tiering: e.g. "silver" tenants pooled, a premium tenant fully siloed at a higher price; many SaaS companies keep the silo option unpublished ("private pricing") so too many tenants do not drift into it.
- Implementation chapters (not read in detail): account-per-tenant, VPC-per-tenant and subnet silos; silo compute; IAM run-time policy for pooled resources; pooled storage strategies; hiding isolation details behind shared libraries; "isolation transparency" to customers.

### Amazon Bedrock AgentCore Runtime: isolated sessions
- Each session gets a **dedicated microVM** with isolated compute, memory and filesystem; on completion the microVM is terminated and memory sanitised, removing cross-session contamination risk.
- Rationale given for agents: stateful reasoning, **privileged tool operations on users' behalf** (isolation prevents credential sharing or permission escalation between sessions), and "deterministic security for non-deterministic processes".
- Lifecycle: active → idle → stopped on inactivity (default 15 minutes) or max lifetime (default 8 hours on microVMs; up to 14 days on the "Instances" compute type). The next invocation provisions a fresh microVM; optional session storage persists a directory across stop/resume.
- **Session pinning** (platform V2 on microVMs, on by default): a session is bound to the user identity that created it (JWT `sub` within issuer, or a SigV4 user-id header); other users get `AccessDeniedException`.
- **Session context keys:** each session's credentials carry `aws:AgentCoreRuntimeSourceSid` and `aws:AgentCoreRuntimeSourceArn`, so one IAM policy can scope each session to its own S3 prefix or table rows. AWS warns these prove where credentials came from, not that a call ran inside the microVM.
- Sessions start by restoring the microVM from a snapshot taken before any session existed; SDK clients created at import time carry pre-snapshot credentials without the session keys.

## Key quotes
1. "Isolation is not optional" (whitepaper, The isolation mindset)
2. "Authentication and authorization are not equal to isolation" (whitepaper, The isolation mindset)
3. "Isolation enforcement should not be left to service developers" (whitepaper, The isolation mindset)
4. "The silo model generally reduces your exposure when there may be some outage or event that surfaces in your SaaS solution." (whitepaper, Silo model pros and cons)
5. "After session completion, the entire microVM is terminated and memory is sanitized to remove all session data, eliminating cross-session contamination risks." (AgentCore, Use isolated sessions for agents)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q5 (STATUS): per-client deployment (client's own VCS, model keys, cloud) may remove the tenancy problem | Silo removes most cross-tenant isolation work and gives the smallest blast radius, but moves the cost to onboarding automation, per-tenant operations and monitoring | ✅ consistent; the silo trade-off is operational, not security |
| Runtime README §2: one factory image, Compose for solo/startup, Helm on the client's cluster for SMB | That is a silo deployment with shared tooling (one image, one chart), the pattern AWS still calls valid SaaS if onboarding, metering and operations are shared | ✅ confirmed as a recognised model |
| Identity README: the service resolves a run from the proxy it started, never from a claim a caller sends | AgentCore pins sessions to the creating identity and scopes credentials with session context keys, but warns those keys do not prove where a call ran | ✅ same caution; our proxy-bound resolution is the stronger form |

## Relevance to our framework
- **(a) Preventing or containing compromise.** "Isolation enforcement should not be left to developers" applies to agents too: tenant and run scoping must come from the service and proxy (as F-013 already does), not from prompts, skills or agent-written code.
- **(b) Limiting blast radius.** Answer to Q5: **silo per client** (one factory deployment, one database, one cloud account or project, one sandbox account per client) is the default, because one compromised agent then reaches at most one client. Inside a client, use AgentCore's pattern: one microVM per run or session, destroyed at the end with memory wiped, and any persistent memory stored outside the sandbox where it can be reviewed. If we ever host several small clients on shared infrastructure (Line A), that is a pool and needs per-client sandbox accounts and per-client egress proxies at minimum.
- **(c) Keeping it light.** AWS's main cost of silo is onboarding and operations at scale. With a single image, one Compose file or Helm chart, and only Postgres as state (runtime README), a new client silo is one deploy, so silo is affordable at our expected client counts (tens, not thousands). Offer pooled hosting only as a cheaper tier with stated limits, as AWS's tier-based model suggests.
