# Cursor: PR Routing & Approval (`APPROVAL_POLICY.md`), Origin (Cursor's git forge, early beta), Projects and Automations (+ release notes, Nov 2026)

> **Source record**
> - **ID:** S-531
> - **Author / org:** Cursor (Anysphere, Inc.)
> - **Type:** platform/repository (product docs + release notes)
> - **Date:** living docs, undated; the release-notes timeline read includes cloud/CLI versions v2026.11.10 to v2026.11.19 and desktop 3.30–3.31 (November 2026)
> - **URL:** https://cursor.com/docs/approval-agents.md · https://cursor.com/docs/origin.md · https://cursor.com/docs/origin/pull-requests.md · https://cursor.com/docs/cloud-agent/automations.md · https://cursor.com/docs/release-notes.md
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for PR Routing & Approval, Origin overview and Origin pull requests; 🟡 Automations doc read by headings and trigger sections; release notes (≈580 KB) read in full for the latest desktop release and searched by keyword (merge, ruleset, audit, approval, spend) for the rest. Origin settings, Projects and pricing pages not opened (the old `/docs/account/pricing` URL now 404s; plan prices come from S-411).
> - **Cited in:** —
> - **Agenda:** Q11, Q12
> - **Content policy:** notes only (copyrighted product docs)

## Summary
Cursor has moved from editor to a full delivery stack. **PR Routing & Approval** is an agent (configured under Automations) that assigns reviewers from CODEOWNERS and commit history and **auto-approves low-risk PRs** using a risk score with a maximum threshold, Bugbot and Security Agent findings, a custom prompt and **`APPROVAL_POLICY.md` files** discovered per directory (plus a top-level `.cursor/approval-policies/ROUTING.md`); a PR that changes a policy file is judged by the base-branch version. **Origin** is Cursor's own git forge (early beta): hosted or GitHub-mirrored repos, PRs with rulesets, required reviews, auto-merge, merge queue, stacked PRs, audit logs, a CLI and a Terraform provider. **Projects** add a coordinator agent with a tracked task list and cloud workers; **Automations** trigger agents from schedules, PR/push events, Slack, webhooks, Linear, Sentry and PagerDuty. Admin controls cover MCP allowlists per surface, team plugin marketplaces, spend limits and an audit-log stream.

## Detailed notes

### PR Routing & Approval (approval-agents doc)
- Purpose: route PRs to the right reviewers and approve low-risk changes; "It does not replace a full code review."
- Reviewer assignment on GitHub only with evidence: a CODEOWNERS entry read from the base branch, or a recent base-branch commit to a changed file; teams not expanded; `@login` in the custom prompt always accepted.
- Approval signals: **Bugbot Review Context** and **Security Review Context** (waits up to ~8 minutes for those checks on the latest commit; if they report findings needing human review, it won't approve); **Use Risk Score** and **Maximum Risk Threshold** (won't approve above it); custom prompt (default: Cursor-managed criteria).
- **Approval policy files:** for each changed file, looks in its directory and ancestors for exactly `APPROVAL_POLICY.md`; the closest has priority, ancestors still apply unless conflicting. **Routing file** `.cursor/approval-policies/ROUTING.md` (YAML list of `product`, `boundary`, `policies`). Policy prompts override generic criteria and thresholds; on conflict the most specific wins, and if unclear the stricter one and no auto-approval.
- **Self-modification guard:** if a PR changes a policy or routing file, the changed content cannot relax review for that same PR; the base-branch version is used, or human review is required when it can't be determined.
- Triggers: PR opened, pushed/updated, commented (regex), stacked (GitHub only). Supports GitHub and Origin repos only (not GitLab, Bitbucket, Azure DevOps).
- **Fail Check When Not Approved** is off by default (a finished run reports success); when on, the check fails unless the agent approves (deadline 30 minutes by default) — i.e. it can be made a required gate.
- Mode: Default (faster) or Low (cheaper, slower). Optional Slack/Teams notifications and MCP tools. On Team plans every member can create/edit it; on Enterprise only team admins can edit.

### Origin (overview + pull requests)
- "Cursor's git forge for storing and sharing code", early beta: create repos (also from agents), standard git clone/push/pull, mirror a GitHub repo (GitHub stays source of truth), PRs with Code Tours, browse/search at cursor.com/codebase, Origin Apps and a public API, connect automations and cloud agents, Origin CLI.
- Plans: available on Premium, Super, Ultra, Teams and Enterprise (and legacy paid plans), not Free or Plus. Follows the namespace owner's Privacy Mode; admins can disable it.
- PR page: Activity, Commits, Checks, Changes; reviews and "Request Changes" block merging when rules require reviews.
- From release notes: repository **rulesets** ("Rules and Protections": up to 100 bypass actors and 50 rules, also via API and Terraform provider), **Code Review Gate** and gate definitions in policy files (`origin pr requirements`, `origin pr gate`), **auto-merge** (renamed from merge-when-ready), merge queue and merge-method choice (iOS), stacked PRs (`origin stack ...`), a bypass checkbox for rules you may bypass, audit-log entries for ruleset bypasses on push, signing keys, API key creation/revocation and app actors; an MCP tool for agents to attach screenshots/videos to PRs; PR Routing & Approval policies can be named.

### Projects and Automations
- Projects (release notes, 3.31): shared with teammates; every Project keeps a **tracked task list**; a **coordinator** sorts tasks by status descriptions and dispatches **cloud workers** (worker model selectable); Projects run in the repo's default cloud environment; a PR tab lists each agent's PRs and stacks.
- Automations (doc): one or more triggers per automation — schedules/cron; source-control PR and push events (GitHub, GitLab, Bitbucket Cloud; not on fork PRs); Slack messages; private webhooks (callable with team API keys); Linear; Sentry; PagerDuty. Agents can open PRs; an `/automate` skill configures automations from plain language.
- Admin/governance items in release notes: cloud MCP servers blocked by a team **Cloud Agent Allowlist** show as blocked; per-surface admin limits on MCP tools (Local read-only, Cloud blocked); team marketplace plugins with admin refusal; voice chat can be disabled by admin; Private Inference gateways can use each member's API key; usage broken down by surface (Cloud Agents, Automations, Bugbot, Security Review); audit log records My Machines activity and credentials revoked on member removal.

### Prices (from S-411, Cursor pricing docs)
- Free; Plus $8/month; Premium $30 (adds Cloud Agents, Automations, Bugbot, third-party models); Super $100; Ultra $200; Teams $30/$100/$200 per seat; Enterprise custom with pooled usage; $0.25 per million tokens Cursor Token Rate on top of API prices for third-party models on Teams/Enterprise.

## Key quotes
1. "It does not replace a full code review." (PR Routing & Approval)
2. "If policies conflict, the agent follows the most specific policy. If specificity is unclear, it follows the stricter instruction and avoids auto-approval." (Policy precedence)
3. "Origin is Cursor's git forge for storing and sharing code." (Origin)
4. "Missing routing does not weaken policy discovery." (Routing policies)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision §6: "In-house devs + Copilot/Cursor" are "ad hoc, ungoverned, no learning loop, no cost control" | Cursor ships risk-based auto-approval with in-repo policy files, required-check mode, rulesets, audit logs, spend limits and admin MCP/plugin allowlists | ⚠️ differs: the tooling is governed if configured; the gap is configuration, method and attention, not missing features |
| F-003: Intercom-style AI approval of small, low-risk PRs (19%) is a working setup; tiering by risk | Cursor productises exactly this (risk score + max threshold + AI reviewer signals + policy files) | ✅ confirmed as a now-native product pattern |
| Values 5 ("Safety ... never from what a prompt asks"; "We don't rely on ... a model's judgement") | Approval criteria and `APPROVAL_POLICY.md` are prompts interpreted by an agent; risk score is model-judged. Structural parts: base-branch policy, required check, rulesets, merge queue | ⚠️ the approval decision itself is model judgement, which our values reject as the only gate |

## Relevance to our framework
- **Q11:** Cursor now covers, natively, governed lanes (Automations + Projects coordinator/worker), AI-assisted merge tiers (PR Routing & Approval), QA gates (Bugbot, Security Review, required check), part of factory-as-code (policy files and rulesets in the repo, Terraform provider), doors (desktop, web, iOS, Slack, Teams, Linear, webhooks, API) and audit/telemetry (audit-log stream, usage by surface). It is also starting to own the **forge** (Origin), which makes its stack a vertical lock-in: forge + agent + reviewer + approver from one vendor.
- **(a) Pattern:** directory-scoped approval policy files with "closest wins, stricter on doubt", a separate routing file mapping product boundaries to policies, and the rule that a PR changing a policy is judged by the base-branch policy.
- **(b) Lightest adoption:** keep `mergeTiers` as the single source in `.factory/` and generate the vendor's files (Cursor `APPROVAL_POLICY.md`/`ROUTING.md`, Claude `.claude/approvals.yml`, GitHub path-scoped required reviewers) from it; let the vendor's agent fill only the lowest tier and keep our fixed checks (tests, coverage, path rules, budget) as the required gate. Adopt "stricter on doubt" and "base-branch policy" as explicit rules in our policy evaluator.
- **(c) Values:** serves *borrow proven parts*; strains *seams, not vendors* (GitHub/Origin only; Origin pulls the repo into Cursor) and *safe by structure* (the approve decision is an agent's). For Q12 it sharpens the buyer question: a startup on Cursor Teams at $30–$200 per seat already has auto-approval, automations and a coordinator; what it lacks is someone to write the policies, size the queue to its reviewers and own the outcome. That is a service gap, not a software gap.
