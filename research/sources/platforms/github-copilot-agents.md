# GitHub Copilot cloud agent ("coding agent"), Agent HQ, and GitHub Agentic Workflows (`gh aw`)

> **Source record**
> - **ID:** S-041
> - **Author / org:** GitHub (Microsoft); `gh-aw` by GitHub Next
> - **Type:** product page (product docs) + article (blog/changelog) + repository
> - **Date:** Agent HQ announced 2025-10-28 (GitHub Universe 2025); "Copilot in the cloud" experience from 2026-10-28; GitHub Agentic Workflows GA changelog 2026-10-28
> - **URL:** https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent (now titled "GitHub Copilot on GitHub.com and GitHub Mobile"); https://docs.github.com/en/copilot/concepts/agents/about-third-party-agents; https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-custom-agents; https://docs.github.com/en/copilot/reference/custom-agents-configuration; https://github.blog/news-insights/company-news/welcome-home-agents/; https://github.blog/changelog/2026-10-28-github-agentic-workflows-generally-available; https://github.com/github/gh-aw (docs: https://github.github.com/gh-aw/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: Copilot docs above read in full (via docs.github.com article API); Agent HQ blog read via fetch summary; gh-aw README and GA changelog read. Not read: billing pages, enterprise AI-controls/policy pages, Copilot on GitHub Enterprise Server, the gh-aw architecture page.
> - **Cited in:** landscape/03 (rows "GitHub Copilot Enterprise" and "Chipagosfinest/software-factory")
> - **Content policy:** notes only for GitHub docs/blog (copyrighted). `github/gh-aw` README is MIT-licensed; short excerpts only.

## Summary
GitHub's agent offering has been renamed several times: the "Copilot coding agent" became the **Copilot cloud agent**, and since 2026-10-28 paid plans get **Copilot in the cloud**, a continuous session model spanning web, mobile, IDE, CLI and the Copilot app, executing in a **cloud sandbox**, a **GitHub Actions runner**, or a **remote custom environment**. **Agent HQ** (Universe 2025) is GitHub's umbrella for running first- and third-party coding agents (Anthropic Claude via the Claude Agent SDK, OpenAI Codex via the Codex SDK; others announced) inside GitHub with a "Mission Control" UI and an enterprise control plane; third-party agents are still in public preview. **Custom agents** are Markdown+YAML "agent profiles" (e.g., `.github/agents/*.agent.md`) shareable at repo/org/enterprise level. **GitHub Agentic Workflows** (`gh aw`, MIT, GitHub Next) compile Markdown-defined agent tasks into GitHub Actions `.lock.yml` workflows with read-only, sandboxed agents and validated "safe outputs"; it became GA on 2026-10-28.

## Detailed notes

### Copilot in the cloud / cloud agent (docs)
- Three concepts: **client** (web, Copilot app, IDE, Mobile, CLI), **session** (conversation and activity), **environment** (cloud sandbox, GitHub Actions runner, or remote custom environment).
- Cloud sandbox vs Actions: sandbox sessions are resumable across clients, can span multiple repos in one org, retain chat data for the life of the account, honor firewall allowlists, but do not support custom compute, Actions setup steps or self-hosted runners. Actions-based sessions are single-repo, website-only, retain data 28 days, and support custom compute/network/setup and **self-hosted runners**. Both draw on the monthly GitHub compute allowance, separate from AI credits.
- Capabilities: chat, background agentic work (plan, edit, run tests/linters), Copilot code review (on request or automatic), PR summaries, **Agent Merge** ("Watch and fix" CI failures and merge conflicts), assigning code-scanning alerts from security campaigns, **Copilot automations** (scheduled/event tasks from the repo Agents tab), and Agentic Workflows. Session logs, shared sessions, remote control of local CLI sessions, synced session history (policy-controlled).
- Customization: custom instructions, Spaces, custom agents, agent skills, MCP servers, connectors, **hooks** (commands during agent work for validation or logging), dotfiles personalization (cloud sandbox only), Copilot Memory.
- Limits: one branch and one PR per task; Actions-based sessions capped at 59 minutes; rulesets/branch protection can block Copilot unless a bypass is configured; **only works with repositories hosted on GitHub**. Without write access, sessions are read-only. Model choice depends on plan and policy.

### Agent HQ (blog, 2025-10-28) and third-party agents (docs)
- Positioning: make agents native to GitHub workflows (Git, PRs, issues) as an "open ecosystem for all agents"; partner agents from Anthropic, OpenAI, Google, Cognition and xAI were announced as part of paid Copilot subscriptions.
- **Mission Control**: one surface to assign, steer and track multiple agents across GitHub, VS Code, mobile and CLI.
- **Control plane** for enterprise admins: security policies, audit logging, access management, which agents and models are allowed; branch controls for when CI runs on agent code; identity features so policies apply to agents like human developers; Copilot metrics dashboard (preview).
- Docs (current): third-party coding agents are in **public preview**; supported today are Anthropic Claude (Claude Agent SDK) and OpenAI Codex (Codex SDK), both powered by the Copilot subscription; must be enabled via individual settings, org policies, or enterprise AI controls ("Agents" section). Plans named: Copilot Pro, Pro+, Max, Business, Enterprise. GitHub automatically scans third-party agent code for security issues before the PR is finalized. Agents can be started from the repo Agents tab, issue assignment, `@AGENT_NAME` in PRs, Mobile, VS Code.

### Custom agents (`.github/agents`)
- An **agent profile** is a Markdown file with YAML frontmatter (purpose, instructions, tool restrictions, optionally MCP servers). Profiles can be shared at repository, organization and enterprise levels (personal in CLI); file name (minus `.md` / `.agent.md`) deduplicates across levels with the lowest level taking precedence. The create flow opens `my-agent.agent.md` in the repo's `.github/agents` directory.
- Usable in the Copilot app, Copilot CLI, the cloud agent on GitHub.com (Agents tab, issue assignment, PRs) and IDEs (VS Code, Visual Studio, JetBrains and Xcode in preview, Eclipse). CLI built-in agents: explore, task, general-purpose, code-review, research, rubber-duck, security-review.

### GitHub Agentic Workflows (`gh aw`)
- README (MIT): define repository automation in Markdown with YAML frontmatter (triggers, permissions, tools, engine) and a natural-language body; `gh aw compile` validates and emits a `.lock.yml` Actions workflow. Engines: GitHub Copilot, Claude Code, OpenAI Codex, Google Gemini, Pi. Agent jobs read-only and sandboxed by default; writes go through validated **safe-outputs** jobs with scoped permissions. Explicitly complements, not replaces, deterministic CI/CD. README carries a strong caution ("careful human supervision ... use at your own risk") and notes retired vulnerable versions.
- GA changelog (2026-10-28): integrity filter rules for GitHub content, read-only by default, sandboxed container behind the **Agent Workflow Firewall**, safe outputs, a dedicated **threat detection job** scanning proposed changes; support for self-hosted **ARC runners** with Docker-in-Docker; `gh aw forecast` for AI-credit budget forecasting; per-workflow model providers. Includes a customer quote (Accenture) with self-reported productivity figures.
- Copilot docs still describe Agentic Workflows alongside "Copilot automations" as two distinct automation mechanisms.

### Deployment and neutrality
- SaaS on GitHub.com (and GHE.com data-residency regions; Copilot is not listed among features unavailable on GHE.com, but Copilot-specific residency details were not read). Execution can be moved to self-hosted Actions/ARC runners, but the control plane, models and session data are GitHub-hosted. GitHub Enterprise Server support for the cloud agent was not checked.
- Multi-model (plan/policy dependent) and multi-agent (Claude, Codex) but all billed and governed through Copilot; repos must be on GitHub.

## Key quotes
1. "An environment is the place where the agent executes its work, such as a cloud sandbox, a GitHub Actions runner, or a remote custom environment." (About Copilot on GitHub.com)
2. "Copilot only works with repositories hosted on GitHub." (Limitations, Repository hosting)
3. "a single command center to assign, steer, and track the work of multiple agents from anywhere" (Agent HQ blog)
4. "GitHub Agentic Workflows complements existing CI/CD; it does not replace it." (gh-aw README, MIT)
5. "Agent jobs are read-only and sandboxed by default, and configured GitHub writes are normally applied through validated `safe-outputs` jobs with scoped permissions." (gh-aw README, MIT)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| "GitHub Copilot Enterprise": autonomous coding agent built natively into GitHub | The agent is the Copilot cloud agent / Copilot in the cloud, available across paid plans (not only Enterprise) | ⚠️ naming outdated; substance correct |
| Deep integration with GitHub workflows and GitHub Actions | Issues, PRs, Agents tab, code review, Agent Merge, automations, Actions-based sessions, Agentic Workflows | ✅ confirmed |
| Enterprise security compliance | Enterprise control plane: policies, audit logging, agent/model allow-lists; automatic security scanning of agent code; branch rulesets | ✅ confirmed (certifications not checked) |
| Strong dependence on Microsoft/GitHub infrastructure | Only GitHub-hosted repos; GitHub-hosted control plane and models; self-hosted runners possible for Actions sessions | ✅ confirmed |
| Limited data-residency options | GHE.com data residency exists; Copilot residency specifics not verified | ⚠️ not verified |
| (Chipagosfinest row) GitHub Agent HQ exists | Yes, announced 2025-10-28; third-party agents in public preview | ✅ confirmed |
| (Chipagosfinest row) `.github/agents/` profiles | Custom agent profiles created in `.github/agents` as `*.agent.md` | ✅ confirmed |
| (Chipagosfinest row) agentic workflows (`gh aw`) | `github/gh-aw` CLI extension, GA 2026-10-28 | ✅ confirmed |
| "GitHub features released in 2026" | Agent HQ dates from Oct 2025; gh-aw from GitHub Next (public preview before GA in Oct 2026); Copilot in the cloud Oct 2026 | ⚠️ partly: some are 2025 |

## Relevance to our framework
- **Factory-as-code on GitHub primitives**: `.github/agents/*.agent.md` (role definitions), skills, hooks, MCP config, and `gh aw` Markdown workflows compiled to lock files give a native, PR-reviewable factory definition for GitHub-centric clients.
- **Safety plane patterns** worth adopting regardless of vendor: read-only agent jobs + separately-permissioned "safe outputs", an egress firewall, a dedicated threat-detection job before writes, budget forecasting.
- **Lock-in assessment**: strongest integration, weakest portability (GitHub-only repos, Copilot billing for third-party agents).
