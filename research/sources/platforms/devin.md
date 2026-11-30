# Devin (Cognition)

> **Source record**
> - **ID:** S-039
> - **Author / org:** Cognition AI, Inc.
> - **Type:** product page (product docs)
> - **Date:** unknown (docs undated; current as retrieved)
> - **URL:** https://docs.devin.ai/ (index https://docs.devin.ai/llms.txt; Cloud index https://docs.devin.ai/_llms/en/cloud.txt). Pages read: /enterprise/deployment/overview, /work-with-devin/advanced-capabilities, /admin/billing/self-serve, /onboard-devin/environment/blueprints, /federal/introduction, /enterprise/security-access/security/enterprise-security (grep only)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: pages above read; Knowledge, Playbooks, Skills, Devin Review, DeepWiki, Automations, Session Insights, Enterprise billing/ACU pages known from index descriptions only.
> - **Cited in:** landscape/03 (row "Devin (Cognition)")
> - **Content policy:** notes only (copyrighted product docs)

## Summary
Devin is Cognition's managed autonomous software-engineering agent. Each session runs in its own isolated VM ("Devbox") with shell, browser and editor, controlled by a stateless "brain" that always runs in Cognition's cloud. Around the agent, Devin now offers a full platform: environment **blueprints** (generated from the repo, built into snapshots), **Knowledge**, **Playbooks** and **Skills** (`SKILL.md`), **Automations** (Slack, Teams, GitHub, Linear, PagerDuty, schedules, webhooks), **Devin Review** (PR review), **DeepWiki** (repo wikis), **Devin Security**, a coordinator pattern of **managed Devins** working in parallel, plus Devin CLI/Desktop (from the Windsurf lineage). Deployment is Cognition-hosted multi-tenant SaaS or a customer-dedicated single-tenant VPC (brain still in Cognition's cloud); a federal offering claims FedRAMP, ITAR, IL4/5 and on-prem. Usage is metered in ACUs (Agent Compute Units).

## Detailed notes

### Architecture
- **Brain**: stateless, cloud-based, "always residing in Cognition's Cloud" (docs compare this to GitHub Copilot's architecture).
- **Devbox**: secure VM per session where Devin runs code and reaches systems (shell, browser, code editor).
- Initiation via web, Slack, API (also Teams, Linear, Jira on Enterprise, CLI handoff, Desktop).

### Deployment options
| Model | Brain | Devbox | Network |
|---|---|---|---|
| Enterprise Cloud | Cognition cloud (multi-tenant) | Cognition cloud; isolated machine per session | Public / IP allowlist; MFA VPNs not supported |
| Customer Dedicated Deployment | Cognition cloud | Customer-dedicated single-tenant VPC (Cognition-hosted, auto-scaling) | AWS PrivateLink or IPSec; OpenVPN supported |
- **Devin Connect**: gateway in the customer network acting as a policy proxy via outbound-only tunnel or PrivateLink. **Enterprise Assured** deployment supports customer-managed AWS KMS keys.
- **Federal**: Cognition Platform on AWS GovCloud; claims workloads "across every security level, including FedRAMP, ITAR, IL4/5, and on-prem"; some features unavailable in federal.

### Agent, knowledge and process model
- **Environment blueprints**: describe tools, dependencies and commands; Devin can generate them from the repo; reviewed before builds create snapshots; enterprise blueprint hierarchy and rollout health pages.
- **Knowledge**: organization instructions/advice referenced in all sessions ("onboarding a new employee").
- **Playbooks**: reusable detailed prompts shared at organization/enterprise/system level.
- **Skills**: `SKILL.md` procedures in repos or the Customize page.
- **Advanced capabilities** (available in any session): orchestrate **managed Devins** in parallel (coordinator launches child sessions with prompts, skills, tags and ACU limits; messages them; gets woken on completion; sleeps/terminates them); analyze session outcomes; **create and improve skills from successful sessions**; manage and deduplicate knowledge; manage schedules. Dynamic workflows for structured fan-out/combine.
- **Session Insights**: analysis of completed sessions with improved prompts.
- **Devin Review** (PR review with auto-review, instructions, cost controls), **Stacked PRs**, browser previews with visual editing, **DeepWiki** (configured via `.devin/wiki.json`; public DeepWiki MCP), **Devin MCP** (manage sessions/playbooks/knowledge from other tools), **Devin Security** (scan repos, assign findings to Devin).
- CLI extensibility: rules/AGENTS.md, skills, plugins and team marketplaces, subagents, MCP, lifecycle hooks; OS-level sandbox with network filtering; enterprise MDM policy.

### Models
- CLI: model selection, **Adaptive** (Cognition's model router), **Fusion** (frontier lead model + cheaper sidekick). Users can link a ChatGPT plan so GPT usage bills to it. Enterprise/team settings include model allowlists. Customer-supplied inference endpoints for the cloud agent were not found in pages read.

### Pricing
- Self-serve: Free; Pro $20/month; Max $200/month; Teams $80/month (prepaid on-demand credits, SSO). Jira and Microsoft Teams integrations are Enterprise-only. Enterprise: contract billing, ACU budgets as a limit tree, per-user ACU limits and usage tiers.

### Security
- SOC 2 Type II since September 2024 (per security page); does not train on customer data by default; customers may not use outputs to build competing models.

## Key quotes
1. "Devin's **workspace** operates under the control of its **brain**, which always resides within **Cognition's Cloud**." (Enterprise Deployment)
2. "Each Devin session runs on its own isolated machine, keeping customer data segregated by default." (Enterprise Cloud Architecture)
3. "Turn successful sessions into reusable skills, or refine existing ones based on feedback" (Advanced Capabilities)
4. "offering our platform in workloads compliant for USG across every security level, including FedRAMP, ITAR, IL4/5, and on-prem" (Federal Introduction)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Managed autonomous development agent platform | Cognition-hosted brain; isolated VM per session; broad platform features | ✅ confirmed |
| Turnkey deployment | Enterprise Cloud "can be completed within minutes"; Devin can auto-generate environment blueprints | ✅ confirmed |
| Runs complex tests | Full VM with shell, browser, editor; Android emulator, Windows VMs, macOS for iOS; browser previews | ✅ confirmed (in substance) |
| Maintains its own skills | Devin can create and improve skills from successful sessions and curate knowledge | ✅ confirmed |
| Vendor lock-in through Cognition's quotas and ecosystem | ACU-metered quotas/budgets; brain always in Cognition cloud; proprietary Knowledge/Playbooks (though Skills use the `SKILL.md` format and CLI reads AGENTS.md) | ⚠️ plausible interpretation; partly mitigated by open formats |

## Relevance to our framework
- **Brain/hands split** as an explicit architectural statement: even single-tenant "dedicated" deployment keeps the control/LLM plane with the vendor (compare Cursor self-hosted machines, Factory Private, Warp self-hosted workers). Only the federal offering claims on-prem.
- **Coordinator + managed child sessions with ACU caps** is a concrete fan-out pattern with per-child budgets.
- **Learning loop**: session insights -> skill creation/improvement -> knowledge dedup is a vendor-managed version of factory self-improvement; contrast with Warp's PR-reviewed definition changes.
- **Environment-as-code**: blueprints (generated, reviewed, snapshotted, hierarchical at enterprise level).
