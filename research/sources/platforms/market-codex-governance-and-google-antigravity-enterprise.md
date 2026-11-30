# OpenAI Codex docs ("Code review", "Auto-review", "Scheduled tasks", "Governance", "Pricing") + Google Cloud blog "Expanding Google Antigravity for enterprise customers" (with a cross-vendor competitor table)

> **Source record**
> - **ID:** S-532
> - **Author / org:** OpenAI (Codex docs, now served from learn.chatgpt.com); Google Cloud (Scott Densmore, Senior Director of Engineering, and Damith Karunaratne, Group Product Manager)
> - **Type:** platform/repository (product docs + vendor blog)
> - **Date:** Codex docs living, undated (changelog read through CLI 0.170.0, mid-November 2026); Google blog 2026-08-21
> - **URL:** https://developers.openai.com/codex/code-review · https://developers.openai.com/codex/sandboxing/auto-review · https://developers.openai.com/codex/automations · https://developers.openai.com/codex/enterprise/governance · https://developers.openai.com/codex/pricing · https://developers.openai.com/codex/changelog · https://cloud.google.com/blog/products/ai-machine-learning/expanding-google-antigravity-for-enterprise-customers
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial. Codex pages downloaded as Markdown and read: Code review (full), Auto-review (first half), Scheduled tasks (intro and event-trigger section), Governance (full), Pricing (plan cards). The Codex changelog was searched by keyword only. The Google blog was read through a fetch-tool summary (quotes verbatim from it); no Google pricing figures are published in it. Jules is already covered by S-283 and was not re-read.
> - **Cited in:** —
> - **Agenda:** Q11, Q12
> - **Content policy:** notes only (copyrighted)

## Summary
OpenAI's Codex covers the **review and governance-reporting** parts of a factory but, unlike Anthropic (S-530) and Cursor (S-531), it publishes **no PR approval policy**: Codex reviews GitHub PRs automatically (GA; GitLab in preview), but reviewing in chat "doesn't post comments, approve it, or merge it" and a person submits the decision. Its "Auto-review" is a separate **reviewer agent for in-session permission prompts** (escalated commands, network, out-of-root edits, MCP calls), which admins can require through managed configuration. Scheduled and event-triggered tasks exist (Team Tasks run under a team service account), and governance is reporting: workspace analytics, an Analytics API and a Compliance API for audit records. Google's Antigravity, bundled into Gemini Enterprise subscriptions since August 2026, adds admin-console spend caps per project, pooled token quotas, sandboxing and MCP/browser access policies, and one-toggle audit logging of prompts and responses; the post mentions no code review, approval or merge controls.

## Detailed notes

### OpenAI Codex
- **Code review:** GitHub PR review GA; GitLab MR support in preview (`@codex review`, automatic MR reviews). With the ChatGPT Codex connector and automatic reviews enabled, Codex reviews a GitHub PR and comments on GitHub; cloud review needs no cloud environment. In the app, a personal inbox (assigned to me / my team / authored by me). Chat review does not post, approve or merge; **Submit review** (Comment / Approve / Request changes) is a human action; authors can ask Codex to address feedback.
- **Auto-review:** with `approvals_reviewer = "auto_review"` and an interactive approval policy (e.g. `on-request`), approval requests go to a separate reviewer agent that approves or denies with a rationale; on denial the main agent must find a "materially safer path" or ask the user. Applies to escalated shell calls, commands matching a `decision = "prompt"` rule, network destinations needing approval (explicit deny rules still block), edits outside writable roots, and MCP/app tool calls needing approval. With `approval_policy = "never"` there is nothing to review. Admins can require Auto-review via managed configuration. (The changelog also shows a managed "Guardian" policy and reviewer features in active development.)
- **Scheduled tasks:** recurring background tasks; on ChatGPT web/mobile also event-triggered (e.g. GitHub events), one task can have several event triggers but not mixed with a schedule; Team Tasks run in the cloud through the team's service account.
- **Governance:** workspace analytics and Codex analytics (interactive, "not raw audit logs"), an Analytics API for aggregated reporting into BI, a Compliance API for auditable records to SIEM/e-discovery; ChatGPT workspace credit controls can pause features when limits are exhausted but "don't set a universal Codex limit".
- **Pricing (plan cards):** Free $0; Go $8/month; Plus $20/month (includes automatic code review and Slack); Pro $100, $200 or $500/month; Business $20/user/month billed annually, 2+ users ($25 monthly), with "essential admin controls, SAML SSO"; Enterprise & Edu custom (SCIM, EKM and more); API-key use has no cloud features (no GitHub code review, no Slack).

### Google Antigravity for enterprise (blog, 2026-08-21)
- Antigravity (agentic coding, announced at I/O in May 2026) now included in eligible Gemini Enterprise Standard, Plus and Standard Emerging Market subscriptions; VS Code extension GA, Visual Studio/JetBrains/Zed in preview; Antigravity 2.0 desktop app and CLI.
- Identity via Workforce Identity Federation and Application Default Credentials.
- Admin console: monthly project-level budget caps (per-user and team caps "rolling out later this year"), pooled token quotas, opt-in overages at consumption rates, usage metrics (tokens, API calls, developer activity), security policies (workspace sandboxing, browser and MCP server access), audit logging of prompts, responses and metadata with a single toggle.
- No mention of code review, approval workflows or merge controls; no list prices given.

## Key quotes
1. "Reviewing a pull request in chat doesn't post comments, approve it, or merge it." (Codex, Code review)
2. "Auto-review sends eligible approval requests to a separate reviewer agent." (Codex, Auto-review)
3. "Both are interactive reporting surfaces, not raw audit logs." (Codex, Governance)
4. "Enable comprehensive audit logging with a single toggle, capturing prompts, agent responses, and metadata for compliance reporting." (Google Cloud blog)
5. "Shared token pools provide flexibility to high-demand teams, preventing purchased quota from sitting idle across the organization." (Google Cloud blog)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision §4: Factory Core includes "budgets/kill switch" and "telemetry export" as our build | Codex and Antigravity ship org spend controls, analytics APIs and audit/compliance export natively for their own agent | ⚠️ differs: per-vendor budgets and audit exist; a cross-vendor, per-run budget and client-owned run log do not |
| Q11 premise: vendors will ship Factory Core parts "within 12 months" | For Codex, review + automations + governance reporting are already GA; PR approval policy is not published | ✅ mostly confirmed (already shipping), with approval policy the exception for OpenAI |

## Relevance to our framework

### Competitor table (Q11/Q12): who ships what natively, price point, gap left for us
Feature columns map to our planned parts. ● native and documented · ◐ partial/preview · ○ not found in docs read.

| Who | Governed lanes (triggers, queues) | Merge tiers / approval policy | QA gates (review, fix, evidence) | Factory-as-code (policy in repo) | Doors (CLI, MCP, chat, tracker) | Audit / telemetry / budgets | Entry price point | Gap left for us |
|---|---|---|---|---|---|---|---|---|
| **Anthropic Claude Code** (S-530; S-088, S-192, S-366) | ● scheduled tasks, GitHub events, cloud sessions | ◐ Claude Approvals `.claude/approvals.yml` (public beta, GitHub only) | ● Code Review GA, PR Steward (never merges) | ● approvals policy, plugins, managed settings | ● CLI, desktop, web, Slack (Claude Tag), MCP | ● analytics, OTel, per-service spend limits | Team $20–$100/seat/mo + usage credits; Enterprise $20/seat + API rates (20-seat min) | Claude-only; GitHub-only; excluded under ZDR/HIPAA/CMEK; no review-budget WIP limit or cross-vendor run log |
| **Cursor** (S-531; S-038, S-279, S-109) | ● Automations (cron, PR, Slack, Linear, Sentry, PagerDuty, webhooks), Projects coordinator | ● PR Routing & Approval (risk score, `APPROVAL_POLICY.md`), Origin rulesets (beta) | ● Bugbot + Autofix, Security Review, artifacts | ◐ policy files, hooks, rulesets via Terraform | ● desktop, web, iOS, Slack, Teams, Linear, API | ● audit-log stream, usage by surface, spend limits | Premium $30/mo; Teams $30–$200/seat | Cursor-only and pulling the forge in (Origin); approval is model-judged; nobody writes the policies for the client |
| **GitHub Copilot** (S-041, S-129, S-163, S-475) | ● cloud agent, Copilot automations, `gh aw` (GA Oct 2026) | ● rulesets, path-scoped required reviewers, Copilot approvals counted on opt-in paths, +1 approval for unattributed Copilot PRs, merge queue | ● Copilot code review (effort levels), Agent Merge (watch and fix CI) | ● `gh aw` Markdown workflows, custom agents, rulesets | ● web, IDE, CLI, mobile, Teams, Agent HQ third-party agents | ● enterprise AI controls, usage metrics, billing | Pro $10, Pro+ $39, Business $19/user, Enterprise $39/user (+ usage) | GitHub-only; deterministic levers exist but the tiering method, defaults and review budget are left to the client |
| **OpenAI Codex** (this record; S-096, S-108, S-121, S-481) | ● scheduled/event tasks, Team Tasks | ○ no published PR approval policy; human submits approvals | ● code review GA (GitLab preview); Auto-review for in-session actions | ◐ managed configuration, rules, AGENTS.md | ● app, CLI, IDE, web, Slack/Teams, SDK | ● analytics + Compliance API; credit controls | Business $20/user/mo (annual); Plus $20; Pro $100–$500 | No merge tiers; governance is reporting, not gating |
| **Google Antigravity / Jules** (this record; S-283) | ◐ Jules scheduled and suggested tasks | ○ none described | ◐ Jules PRs with reasoning; no review product described | ○ not described | ● IDE extensions, desktop, CLI | ● project spend caps, pooled quota, audit toggle | Bundled in Gemini Enterprise subscriptions (no list price in post) | Governance is spend/audit only; no PR gating |
| **Devin (Cognition)** (S-039, S-143, S-171, S-411) | ● Automations (Slack, Linear, PagerDuty, schedules), managed Devins | ◐ Devin Review + Autoapprover | ● Devin Review, testing videos | ◐ Playbooks, Skills, blueprints | ● web, Slack, Teams, Linear, API, CLI | ● ACU budgets, session insights | Pro $20, Max $200, Teams $80/mo | Closed, cloud brain; one vendor's agent |
| **Factory (factory.ai)** (S-040, S-170, S-220, S-110) | ● Automations, Missions, Workstreams | ◐ review automations; no published approval policy found in records | ● review, Security Review, Agent Readiness | ● custom droids, hooks, plugins in repo | ● app, CLI, `droid exec`, Slack/Teams, Linear | ● OTel export, enterprise controls, airgap | Individual tiers to Business/Enterprise (custom) | Enterprise focus; client still runs and configures it |
| **8090 Software Factory** (S-035) | ◐ work orders dispatched to client's agents | ○ not documented | ◐ blueprints signed off, drift bot | ● requirements→blueprint→work order graph | ● MCP to Cursor/Claude Code, Slack, API | ◐ traceability for auditors | $200/seat/mo + usage (+20% fee); engagements unpriced | Control plane SaaS + enterprise engagements; not aimed at solo founders/SMBs |

### Pattern and adoption
- **(a) Pattern:** every major vendor now sells the factory *parts* for its own agent; none sells a cross-vendor, client-owned, review-budgeted *operation*. The commodity layer is review bots, approval policies, triggers, spend caps and audit export; the scarce layer is the method (which tiers, which defaults), the review-capacity sizing (F-003) and someone accountable for outcomes.
- **(b) Lightest adoption:** cut Factory Core to what no vendor ships: (1) `.factory/` as the vendor-neutral source that **compiles to** each vendor's native policy files and settings, (2) the review-budget WIP limit and one "Needs you" queue across vendors, (3) a client-owned run log (OTel) that merges the vendors' exports. Everything else (review bot, fixer, approval engine, scheduler, spend caps) is configured, not built.
- **(c) Values:** this is *thin by default* and *borrow proven parts* applied to vendors as well as open source; it protects *seams, not vendors* by keeping the source of truth ours and the generated files theirs. It strains our positioning: "governed pipeline" is no longer a differentiator against "in-house devs + Cursor/Copilot" (Vision §6); "governed **and run for you**, across tools, sized to your reviewers" still is.
