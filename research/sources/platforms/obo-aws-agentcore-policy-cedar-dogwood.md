# Policy in Amazon Bedrock AgentCore (Cedar and Dogwood policies on agent tool calls: overview, core concepts, policy scope, temporal policies, policy sessions and identity propagation) + Cedar project facts

> **Source record**
> - **ID:** S-303
> - **Author / org:** Amazon Web Services (AgentCore developer guide); Cedar project (cedar-policy, CNCF)
> - **Type:** platform/repository (official product documentation + open-source repository metadata)
> - **Date:** Policy GA announced 2026-03-03; docs are living pages retrieved 2026-11-29
> - **URL:** https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy.html (+ `policy-core-concepts`, `policy-scope`, `policy-temporal`, `policy-session-based-temporal`, `example-policies-action-resource` pages, read as `.md`; https://aws.amazon.com/about-aws/whats-new/2026/03/policy-amazon-bedrock-agentcore-generally-available/; Cedar: https://github.com/cedar-policy/cedar `README.md`, `LICENSE`, git tags; CNCF landscape `landscape.yml`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: overview, core concepts, scope, temporal policies and session/identity-propagation pages read in full; the example-policies page only grepped for condition syntax; the guardrails, natural-language authoring and AWS security blog ("why Cedar") pages were not read; Dogwood's own site and license were not checked
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (copyrighted docs; Cedar is Apache-2.0)

## Summary
AgentCore Policy is AWS's managed product for putting a **deterministic policy check outside the agent's code** on every tool call that passes through an AgentCore Gateway (an MCP gateway). Policies are written in **Cedar** (AWS's open-source authorization language) or **Dogwood** (a Cedar-compatible superset that adds **session-aware temporal conditions** and computed signals such as guardrail scores). The engine is **default-deny, forbid-wins**, keys decisions on the user identity from the JWT and on the **tool's input arguments**, hides tools that would always be denied from `tools/list`, and logs every decision. Temporal policies can express "approval must precede this action", call quotas, running spend totals and — directly relevant to prompt-injection exfiltration — "deny external API calls after sensitive data was accessed in this session". Across multi-hop agent chains, a short-lived signed **Workload Access Token** carries the session and the original caller's identity. The engine product is proprietary, but the policy language is open source, so the pattern is portable.

## Detailed notes

### Cedar project facts (adoption evidence)
- **License:** Apache-2.0 (Rust crates; `cedar-policy` on crates.io). README: expressive (RBAC and ABAC), performant (indexed, bounded latency), **analyzable with automated reasoning**.
- **Foundation:** CNCF **Sandbox** (accepted 2025-10-08, per the CNCF landscape file). Separate repo `cedar-access-control-for-k8s` is listed with it.
- **Release cadence (git tags):** v4.14.0 (2026-10-16), v4.14.1 (2026-10-30), v4.15.0 (2026-11-13), plus CLI and `symcc` (symbolic compiler) releases on the same days: roughly biweekly.
- **Production use evidenced in this record:** AgentCore Policy (this product) builds on Cedar. (No ADOPTERS file was found in the Cedar repository.)

### What Policy does (overview, GA note)
- Policy engines store policies; engines attach to Gateways; the Gateway **intercepts all agent traffic** and evaluates each tool call before allowing it. Purpose: agents may "misinterpret business rules, or act outside their intended authority".
- Authoring in Cedar, Dogwood, or natural language translated to Cedar and checked with **automated reasoning** for overly permissive, overly restrictive or unsatisfiable policies.
- Decisions logged to CloudWatch for audit. Moving controls outside agent code reduces "the risk of policy bypass through agent manipulation".
- GA 2026-03-03 in thirteen AWS Regions.

### Core concepts and scope
- Principals: `AgentCore::OAuthUser` (from the JWT `sub`; JWT claims such as username, scope, role available as tags) or `AgentCore::IamEntity` (IAM ARN).
- Actions: one per tool, named `<TargetName>___<ToolName>`; resource: the Gateway.
- Conditions on `context.input` (the tool arguments), e.g. claim type in an allowed set; for inference targets only scalar request fields are reachable, not message text.
- Engine enforces **default-deny and forbid-wins**; Cedar schema auto-generated from the Gateway's MCP tool manifest; tools always denied are omitted from tool listings (partial evaluation).

### Temporal policies (Dogwood)
- Decisions can depend on earlier events in the same **policy session**: `formerly within` (an event happened in the window), `since within`, and `count` / `sum` aggregations.
- Example: permit `disburse_payment` only if `approve_claim` for the same claim ID returned `approved: true` within the last hour.
- Session-page examples: at most 5 tool invocations per session; Tool B only after Tool A; **"Deny external API calls after sensitive data was accessed in this session"**.
- Session ID is supplied by the caller in a header and bound to the authenticated principal; changing temporal policies invalidates open sessions (HTTP 409). A `LOG_ONLY` mode exists for trial runs. Denied actions are recorded as errors, so a temporal permit can only depend on prior actions that were themselves permitted.

### Identity propagation across hops
- In `User → Gateway → Runtime (agent) → Gateway → Target`, the origin Gateway mints a **Workload Access Token (WAT)** with the session ID and the original caller principal; the Runtime **exchanges** it for an extended WAT on its outbound tool call; the receiving Gateway evaluates against the same session.
- The WAT is AWS-signed, opaque, **15-minute TTL**, carries the **workload chain** (ordered list of services traversed), and cannot be read or forged by agent code; agent code must not set or strip the header.
- Limits: same AWS account and Region only; non-AgentCore hops must forward the header with custom logic.

## Key quotes
1. "agents may inadvertently misinterpret business rules, or act outside their intended authority." (Policy overview)
2. "The engine enforces default-deny and forbid-wins semantics automatically." (Core concepts → Policy engine)
3. "Deny external API calls after sensitive data was accessed in this session" (Policy sessions and identity propagation, example constraint)
4. "The WAT is short-lived (15-minute TTL), cryptographically signed by the AgentCore Identity service, and opaque to all participants." (About the Workload Access Token)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/factory-as-code: guardrails live in Policy read from the protected branch | AgentCore likewise keeps policy outside agent code, in a separately managed engine, with schema validation and automated reasoning before enforcement | ✅ same principle; adds static analysis of policies |
| F-003 / I-011: risk-tiered approvals | Temporal rules can require an approval event before a high-risk action and cap counts/spend per session | ✅ supports, at tool-call granularity |

## Relevance to our framework
**Maturity:** Cedar is open source and stable (v4.x, CNCF sandbox); AgentCore Policy is a GA proprietary AWS service; Dogwood/temporal policies are newer and not available in all Regions. Use the *pattern* and the open language, not the AWS service, for a portable factory.
- **(a) Agent identity and attribution:** carry the original caller and the chain of services in a short-lived, signed internal token across every hop (like the WAT), so each policy decision and log line names user + agent + path.
- **(b) Short-lived, scoped credentials:** pair token scopes with a **tool-call PDP**: default-deny, forbid-wins, conditions on tool arguments (repo, branch, environment, amount). Run new policies in log-only mode first.
- **(c) OBO and consent:** encode "a human approved X" as a recorded event and let policy require it (temporal precondition), instead of trusting the agent to have asked. This is how our Ship/Build/Propose levels and risk tiers become enforceable at tool level.
- **(d) Agent-to-agent trust:** downstream gateways evaluate against the propagated original principal and session, not the immediate caller alone; cap chain scope to one tenant (AWS caps it to one account/Region).
- **(e) Secrets out of model context:** the policy layer sits in the gateway, outside the model and agent code; combine with a session rule that **blocks egress-capable tools once private data was read** — a deterministic answer to the lethal trifecta (S-305).
