# AI SDK: Policy-Based Tool Approvals (`@ai-sdk/policy-opa`, Open Policy Agent) + OPA project facts

> **Source record**
> - **ID:** S-304
> - **Author / org:** Vercel (AI SDK docs, ai-sdk.dev); Open Policy Agent project (CNCF)
> - **Type:** platform/repository (official framework documentation + open-source repository metadata)
> - **Date:** unknown (living docs; package version 1.0.184 in `vercel/ai` main on retrieval)
> - **URL:** https://ai-sdk.dev/docs/agents/policy-tool-approvals (read as `.md`; + https://github.com/vercel/ai `LICENSE` and `packages/policy-opa/package.json`; OPA: https://github.com/open-policy-agent/opa `LICENSE`, `ADOPTERS.md`, git tags; CNCF landscape `landscape.yml`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the doc page (Rego examples and API reference skimmed); OPA repository metadata read; OPA's own documentation not read
> - **Cited in:** —
> - **Agenda:** Q26
> - **Content policy:** notes only (docs; AI SDK and OPA code are Apache-2.0)

## Summary
The AI SDK (Vercel's open-source TypeScript agent framework) ships an official package that moves **tool-call authorization out of agent code into OPA (Rego) policies**. The policy is consulted before every tool dispatch and returns **allow**, **deny** (the model gets a reason) or **requires-approval** (the run pauses for a human). Policies see the call's arguments *and* the conversation history, so they can enforce counts, sequences and budgets; they are testable in CI with `opa test`, can roll out in **shadow mode**, **fail closed** on backend errors, can hide tools from the model entirely (capability scoping), and can make an MCP-discovered tool set **default-deny**. It is concrete evidence that a mainstream agent framework integrates with the CNCF-graduated general-purpose policy engine, and it documents pitfalls (parallel tool calls, dispatcher tools like `bash`) that any factory policy layer must handle.

## Detailed notes

### OPA project facts (adoption evidence)
- **License:** Apache-2.0. **Foundation:** CNCF **Graduated** (accepted 2018-03-29, incubating 2019-04-02, graduated 2021-01-29, per the CNCF landscape file).
- **Production users:** `ADOPTERS.md` has ~50 entries including Atlassian, BNY Mellon, Capital One, Cloudflare, Goldman Sachs, Google Cloud, Intuit, Mercari and Elastic (mostly Kubernetes admission, infrastructure and API authorization).
- **Release cadence (git tags):** v1.21.1 (2026-09-29) through v1.23.0 (2026-11-26): ten tagged releases in two months, minors roughly monthly with frequent patches.
- **AI SDK package:** `@ai-sdk/policy-opa`, Apache-2.0, in the `vercel/ai` monorepo; backends `@open-policy-agent/opa-wasm` (in-process WASM) or `@open-policy-agent/opa` (HTTP to an OPA server).

### What it enforces
- Security (scopes, roles, tenant isolation, allowlists of tools/hosts/paths), business rules (e.g. payments above a threshold need approval), cost (budgets, token ceilings, quotas), compliance (destructive actions need the right approver, environment, time window).
- History-aware: `input.messages` include earlier tool calls and results, e.g. require approval after N writes, deny a second irreversible action, cap cumulative spend. Caveat: only what is sent to the model counts; if history is trimmed, keep conversation-wide limits in your own store.
- Best fit is deterministic checks on structured fields; content/semantic filtering ("no toxic content") is a weak fit and belongs to a separate moderation step.

### Semantics
- Decisions map to the SDK's existing approval statuses; no matching rule = `not-applicable` = **allow** unless the policy sets `default decision := deny`.
- Several tool calls in one model response: later calls are evaluated twice (with and without the earlier calls of the same response); the most restrictive decision wins. Prerequisites must be checked via a prior tool's **result**, not the presence of its call.
- A human-approved call is evaluated once more before it runs; a `deny` still blocks it.
- **Errors fail closed:** backend outage or unknown decision → denied, never aborting the run.

### Operations
- Policy data (role mappings, IdP groups, entitlements) can come from OPA bundles or external lookups, updated without redeploying the app.
- **Shadow mode** (`shadow(..., enforce:false)`) logs what would have been denied; recommended rollout: `opa test` → shadow → inspect → enforce. `onDecision` sends every decision to observability; OPA's HTTP mode can also emit native decision logs.
- **Capability scoping** (`opaCapabilityMiddleware`): tools not allowed are dropped before the model is told they exist; fails closed to "no tools".
- **`wrapMcpTools`**: for MCP-discovered tools, route unmatched tools to a default; `'denied'` makes it a hard allowlist.
- **Composite tools:** a dispatcher (`bash`, HTTP, MCP proxy) can bypass per-action rules; parse the dispatcher input to a logical action and evaluate the same rule.

## Key quotes
1. "`@ai-sdk/policy-opa` moves those rules out of code and into Open Policy Agent (OPA) policies written in `.rego`." (intro)
2. "A backend outage blocks the affected call rather than silently allowing it." (Errors fail closed)
3. "A tool call does not prove that the tool ran or succeeded." (Several tool calls in one response)
4. "Do not ship a new policy straight to enforce." (Roll out safely with shadow mode)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/factory-as-code: guardrails in Policy, reviewed on the protected branch | Rego policies are a "separate, reviewable artifact", testable in CI, loadable as bundles | ✅ consistent; OPA is a ready engine for our Policy file |
| "Beyond per-tool auto-approval" (Q26 sub-problem 2) | Rules can use arguments, history, budgets and external IdP data, and can require human approval | ✅ provides it, inside one framework |

## Relevance to our framework
**Maturity:** OPA is the most mature OSS policy engine (CNCF graduated, broad enterprise use, frequent releases); the AI SDK integration is an official package but young and TypeScript-only. Other frameworks (LangGraph, OpenAI Agents SDK, Google ADK) were not checked for an equivalent here.
- **(a) Agent identity and attribution:** pass user, agent, run and permission level into the policy `input`; log every decision (`onDecision` or OPA decision logs) as the authorization audit trail.
- **(b) Short-lived, scoped credentials:** the policy decides *whether* a tool call may use a credential; credentials are fetched only after `allow`. Default-deny for MCP-discovered tools.
- **(c) OBO and consent:** `requires-approval` is the hook for risk-tiered human approval (F-003): low tiers allow, high tiers pause for the accountable human; approvals are re-checked before execution.
- **(d) Agent-to-agent trust:** treat delegation tools and MCP proxies as **composite tools** and evaluate the inner action; otherwise a sub-agent or `bash` call bypasses the rule.
- **(e) Secrets out of model context:** capability scoping hides disallowed tools from the model; combine with a history rule that denies egress after private data was read (lethal trifecta, S-305). Fail closed on policy errors.
