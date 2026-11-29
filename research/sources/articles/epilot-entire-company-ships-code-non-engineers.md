# Our Entire Company Ships Code Now. 40 PRs from Non-Engineers in 60 Days.

> **Source record**
> - **ID:** S-067
> - **Author / org:** Viljami Kuosmanen (epilot; author of a "Product Engineer Manifesto")
> - **Type:** article (company engineering blog post on DEV Community)
> - **Date:** 2026-04-13 (edited 2026-04-14)
> - **URL:** https://dev.to/epilot/our-entire-company-ships-code-now-40-prs-from-non-engineers-in-60-days-jo5 (mirror: https://buttondown.com/viljami/archive/our-entire-company-ships-code-now-40-prs-from-non-engineers-in-60-days/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (article markdown via the DEV API)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
epilot (B2B SaaS for energy companies; 40+ product engineers, no engineering managers, no platform team, 150+ production deploys a week) opened all 219 repositories to PMs, designers, customer success, support and go-to-market, with coding agents in a shared Slack channel. In 60 days, 629 PRs were merged; 40 came from 11 non-engineers, and every team had at least one non-engineer contributor. The post is valuable because it is honest about the **guardrail failure**: a non-engineer with push rights bypassed CI and deployed to production without review. The fix became the operating model: *non-engineers and agents open PRs; engineers review and merge*; plus sandbox-only agents, scoped bot users, public channels only, and "you trigger it, you own it".

## Detailed notes
**Starting point.** Engineers already used Claude Code, Codex and Cursor daily. The question: what if codebase access via agents extends to the rest of the company as a supported, production-grade workflow (not a hack day)?

**Infrastructure.**
- Code lives in GitLab, but the agents' connectors target GitHub, so a single GitHub repo bootstraps a dev sandbox with shallow clones of all 219 repos; agents or engineers get a working environment in minutes.
- **Agents live in Slack:** a #dev-squad-agents channel next to squad channels; access via Claude Code, Codex or GitHub Codespaces. Three one-hour onboarding sessions (design, support, go-to-market); PMs were pulled in by their engineering teams. The author says this channel drove adoption more than anything else.
- **Preview environment per PR** (CI posts a live link). "Convenient" for engineers, "essential" for non-engineers who cannot run things locally.
- **Institutional context:** an indexed knowledge base ("how-to-everything") with API patterns, conventions, CI/testing strategy, business context, domain terms and the RFC archive.
- **Design system in the prompt** (Volt UI) so UI changes are consistent without a designer reviewing every small change.

**Usage patterns.**
- Engineers: "@Claude fix <ticket>" → PR; cross-repo audits; a 13-repo migration in one session; bulk upgrades across 20+ repos with 6 parallel sub-agents in Codespaces (auto-mode in a cloud sandbox so laptops are not at risk). "Agents worked weekends. Engineers didn't have to."
- Non-engineers describe outcomes in product language; the agent finds the repos and implementation.
- Claude in #alerts-production from day two: investigates incidents, reads logs, proposes fixes (e.g., an org-level job queue that cut peak Elasticsearch load by 90%).

**What non-engineers shipped (40 PRs, 11 people).** A PM built auto-tagging for file uploads he had specified three months before; another PM shipped 13 messaging PRs; a go-to-market colleague shipped pivot tables now live for customers; customer success shipped portal config changes; native speakers did 116 German translation fixes; a designer shipped a Flow Hub UX fix by "vibe coding". Engineers merged 589 PRs.

**Collaboration model.** Non-engineer describes the problem in business terms → agent implements → engineer reviews for architecture and quality.

**Guardrails: the hard lesson.**
- Incident: a few weeks in, a non-engineer with full GitLab push access bypassed CI and deployed to production without review (no damage).
- Fix: non-engineers and agents can only create PRs; engineers review and merge; no direct pushes to protected branches.
- From day one: agents only in sandboxes (Claude Code Web, Codex sandbox, Codespaces), no production infrastructure access, no deploys outside CI; dedicated bot users with limited scopes and no access to customer data, tokens or production DBs; all agent interaction in public Slack channels (no private DMs with agents) so engineers can see and intervene; "you trigger the agent, you own the output".
- Added later, for 50+ non-engineers: an Agentic AI Tool Usage Guideline built on least privilege; red/yellow/green data classification (red never shared with AI: PII, tokens, credentials, security docs); an approved connector matrix (e.g., Claude + Figma, Claude + Atlassian) rated by risk; prompt-injection hygiene (separate browser profile, no untrusted content in prompts, disconnect unused MCP connectors); explicit dealbreakers (leaking personal data, unauthorised deployment, feeding company data into training); mapping to GDPR and EU AI Act articles.

**Surprises and lessons.** Three onboarding sessions were enough; all teams had active contributors within three weeks. Non-engineers shipped real customer-facing features, not just typo fixes. The agent became shared institutional memory (support asks it product questions). Engineering expectations go up, not down.

## Key quotes
1. "agents without your company's context produce garbage. Agents with it produce work that feels native." (Infrastructure §3)
2. "Non-engineer describes the problem in business terms → Claude implements → engineer reviews for architecture and quality." (The new collaboration model)
3. "Human responsibility. You trigger the agent, you own the output. No exceptions." (Guardrails, day one)
4. "Lock down merge and push permissions before opening access. We got lucky." (Guardrails, lesson)
5. "Guardrails didn't slow adoption; they accelerated trust and usage." (Guardrails, lesson)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 7: isolation by default (sandboxes, scoped credentials, separate author/reviewer identity) | Sandbox-only agents, dedicated bot users with limited scopes, no production access; humans review and merge | ✅ confirmed (applied to non-engineer contributors too) |
| New topic: non-engineers contributing code through agents | Not covered in our docs before | New topic |

## Relevance to our framework
- **Human hours, any employee:** a concrete, small-company template we could package: shared agent Slack channel + per-PR previews + indexed company context + design system in the prompt + "PR-only" permissions for non-engineers and agents.
- **Guardrail pattern to adopt:** *contributor tiers* enforced in the VCS, not in prompts: non-engineers and agents can open PRs but never push to protected branches or deploy; engineers hold merge rights. Lock this down **before** onboarding.
- **Visibility pattern:** agent work happens in public channels only, so humans see (and can stop) both human-driven and autonomous agent runs. Useful for coexistence of autonomous queue and human sessions.
- **AMS:** an agent in the production-alerts channel from day two is a lightweight AMS entry point.
- **Accountability rule:** the human who triggers an agent owns its output; for autonomous runs, our factory needs an equivalent named owner.
