# Factory (factory.ai): Droid, Missions and Factory for Enterprise

> **Source record**
> - **ID:** S-040
> - **Author / org:** Factory (The San Francisco AI Factory, Inc.; product domains factory.ai / factory.com)
> - **Type:** product page (product docs)
> - **Date:** unknown (docs undated; current as retrieved)
> - **URL:** https://docs.factory.ai/ (now served from https://docs.factory.com/; index: https://docs.factory.com/llms.txt). Pages read: /enterprise/index, /enterprise/network-and-deployment, /enterprise/airgapped-deployment, /enterprise/compliance-audit-and-monitoring, /pricing/organizations, /pricing/individuals, /model-independence/index, /harness/subagents, /missions/overview
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the pages above read in full; AutoWiki, Security Review, Agent Readiness, BYOK, Workstreams and Telemetry pages known only from their index descriptions. Marketing site (factory.ai) not read.
> - **Cited in:** landscape/03 (row "Factory (Factory.ai)")
> - **Content policy:** notes only (copyrighted product docs)

## Summary
Factory sells "Droid", an agent harness that runs in the Factory App (desktop), the Droid CLI, headless `droid exec` (CI/CD), cloud "Droid Computers"/Environments, and server-side Automations. The older marketing language of several specialized "Droids" (code, review, knowledge, etc.) now maps onto one Droid runtime plus *custom droids* (Markdown-defined subagents with their own prompt, model and tool policy), skills, hooks, plugins and MCP. Larger work is orchestrated by **Missions** (plan features/milestones collaboratively, then Mission Control runs workers with periodic validation) and **Workstreams** (an orchestrator plus agents producing PRs). Enterprise deployment is unusually well documented: Factory Managed, Factory Private (sandboxes in the customer VPC via OpenCompute; private preview), Custom Deployments and a dedicated **airgap build**; model independence via Factory Router or BYOK; governance via Enterprise Controls; observability via OpenTelemetry export.

## Detailed notes

### Product surfaces
- **Factory App** (visual Droid workspace with local machine access, reviewable sessions, built-in GitHub PR / GitLab MR code review; the settings mention a "Software Factory review workspace").
- **Droid CLI** (interactive terminal agent), **Droid Exec** (headless, for CI/CD and locked-down environments; pinned installs without public registry access), **Droid Execute API** (start a headless turn on a fresh or existing computer/session).
- **Automations**: run Droid on schedules, Slack messages, GitHub events or webhooks; recipes for lint autofix, dependency/secret scan, nightly docs/tests, automated PR/MR review, **Security Review** (STRIDE, OWASP, supply chain), **AutoWiki** (repository wikis, regenerated in CI on push).
- **Agent Readiness**: a model/score of how agent-ready a repository is (`/readiness-report`, dashboard, API).
- **Missions**: for bounded efforts of "about 1-500 features"; collaborative planning of features, milestones, skills and validation frequency; Mission Control orchestrates workers; config (MCP, skills, hooks, custom droids) carries over; headless via `droid exec --mission`.
- **Interaction modes**: Normal, Spec, Mission; plus an Autonomy Level controlling what Droid may do without approval.

### Agent model ("Droids")
- One Droid runtime; **custom droids** are Markdown-defined subagents running in a fresh context via a Task tool, with their own system prompt, model and enforced tool policy; built-ins `worker` and `explorer`. Subagents cannot ask the user or spawn subagents; they return one report.
- Extension points: skills, hooks (deterministic shell commands at lifecycle events for validation/policy), plugins (shareable packages of skills/commands/droids/hooks/MCP), MCP servers, output styles.
- Safety: permission rules (allow/ask/deny shell commands, with previews), OS-level **sandbox** (kernel-enforced filesystem/network isolation), "Droid Shield", CLI security defaults.

### Deployment options
| Option | Control plane | Execution | Notes |
|---|---|---|---|
| Factory Managed | Factory cloud | Dev machines, CI/CD, Remote Control machines, Droid Computers (Factory compute) | LLM traffic can go via customer gateways; EU deployment for residency; configurable session retention |
| Factory Private (private preview) | Factory-hosted by default | Sandboxes in customer VPC via **OpenCompute** (outbound-only) + dev machines/CI | Customer operates OpenCompute; inference and session storage follow model/data settings |
| Custom Deployment | Discussed with account team when a Factory-hosted control plane is ruled out | All of Factory inside customer network | Required for airgap |
| Airgap build | none | Local harness only | No sign-in, no Factory services, BYOK models only, policy from a system-managed settings file or customer-hosted endpoint, telemetry only to customer collector; not publicly distributed |

### Model neutrality
- "Model Independence": **Factory Router** (automatic per-task model selection) or **BYOK** custom models (own API keys, open-source models, local models); Anthropic linked billing. Free plan is bring-your-own-inference (sign in with ChatGPT, GitHub Copilot, OpenRouter, or Vercel AI Gateway, or own keys).

### Governance, audit, telemetry
- Enterprise Controls / managed settings: model access, command policies, MCP allowlists, hooks, sandbox policy, retention, feature toggles; organization hierarchy and sub-organizations; service accounts; plugin registries.
- Trust: SOC 2 Type II, ISO 27001, ISO 42001 (per docs; reports in trust.factory.com).
- Audit: Factory-side audit log for hosted features (does not record individual sign-ins); OTEL metrics exported by default to customer collectors (with org/session/user IDs), optional customer-only message-content trace spans; hosted Analytics API.
- **SIEM**: docs describe integrating "by exporting GitHub Actions logs and Factory telemetry" into the SIEM and routing OTEL into SIEM/observability tools; for audit-log export or security-system integrations, "coordinate the supported path during your enterprise engagement". No native SIEM connector is documented.
- **ZDR**: listed as a feature of the Business plan (and inherited by Enterprise).

### Pricing
- Individuals: Free (BYO inference), Pro, Plus, Max (Factory-managed inference, rolling rate limits), extra usage as prepaid credits ($10 minimum). Teams (up to 10 seats). Business (custom limits, SSO, SAML/SCIM, ZDR, audit logging, basic admin controls; contact sales). Enterprise (dedicated compute with partitioned inference pool, on-premise deployment options, sub-orgs, data residency, Agent-readiness Improvement Program; contact sales). Dollar prices for Pro/Plus/Max were not captured.

## Key quotes
1. "Droid is a local agent runtime governed by managed settings and observable through product telemetry." (Factory for Enterprise, Core model)
2. "Code execution stays in your VPC, and sandboxes reach internal repositories, package registries, and services without exposing them to the internet." (Deployment Options, Factory Private)
3. "In airgapped operation, Droid makes no requests to Factory-operated services during interactive and headless (`droid exec`) use" (Airgapped Deployment, Network contract)
4. "A custom droid is a runtime tool boundary and a separate agent. A skill is a discoverable instruction set." (Custom droids)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Fully agentic software lifecycle with specialized "Droids" | One Droid runtime with custom droids (subagents), Automations, Missions, Workstreams; "specialized Droids" is older branding | ⚠️ broadly right, terminology outdated |
| End-to-end coverage: triage, code, QA, security, AutoWiki | Automations cover code review, security review (STRIDE/OWASP/supply chain), AutoWiki, docs/tests, dependency scans; Missions do planning + validation; triage via Slack/GitHub-triggered automations | ✅ confirmed (triage less explicit) |
| On-premise and air-gapped options | Enterprise plan lists on-premise deployment options; Factory Private (VPC sandboxes, private preview); Custom Deployment; airgap build (enterprise only) | ✅ confirmed |
| Direct SIEM integration not publicly documented | Docs describe SIEM integration only via OTEL export and GitHub Actions logs; audit-log export "coordinated during enterprise engagement" | ✅ confirmed (no native SIEM connector) |
| ZDR certifications not publicly documented | ZDR is listed as a Business-plan feature; Trust page lists SOC 2 Type II, ISO 27001, ISO 42001. "ZDR certification" is not a standard certification | ⚠️ differs: ZDR is publicly offered; claim should be reworded |

## Relevance to our framework
- **Deployment plane**: clean three-tier pattern (vendor control plane + customer laptops/CI; vendor control plane + customer VPC sandbox runner; fully in-network airgap build with BYOK models and file-based managed policy). Good template for our on-prem tiers.
- **Governance plane**: hierarchical managed settings (model access, command policies, MCP allowlists, hooks, sandbox policy, retention) are effectively "policy-as-code" for agents; OTEL as the audit backbone.
- **Agent/spec plane**: Spec mode and Missions (plan -> milestones -> validation cadence) are a spec-driven orchestration pattern; Agent Readiness scoring is an input we have not modeled (repo readiness as a precondition for factory onboarding).
- Less "factory-as-code" than Warp: no single declarative factory definition found; configuration is distributed across settings files, droid/skill Markdown files, plugins and automations.
