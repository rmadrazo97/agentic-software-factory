# Agentastic.dev: "The multi-agent IDE for your AI software factory"

> **Source record**
> - **ID:** S-036
> - **Author / org:** Agentastic (agentastic.dev / agentastic.com; company legal name not captured)
> - **Type:** product page
> - **Date:** unknown (current as retrieved)
> - **URL:** https://www.agentastic.dev/ (+ https://www.agentastic.dev/llms.txt)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: homepage (incl. FAQ) and llms.txt read. Not read: /docs pages, /ai-software-factory, Manager Agents docs, license page, release notes. The pricing URL returned 404 (price is stated in the FAQ and llms.txt).
> - **Cited in:** landscape/03 (row "8090 / Agentastic")
> - **Content policy:** notes only (proprietary product; source not published)

## Summary
Agentastic.dev is a free, proprietary, native (SwiftUI/AppKit) macOS IDE for running many coding agents in parallel and reviewing their output, explicitly marketed as the workspace for an "AI software factory". It wraps the agent CLIs users already have (56 built-in agent definitions, including Claude Code, Codex, Gemini CLI, Cursor, GitHub Copilot, OpenCode, plus review agents such as CodeRabbit and Greptile), giving each task its own git worktree or container, terminal, browser and diff review. Agents can run locally, **on remote dev servers or Macs over SSH**, or in one-click cloud sandboxes on the user's own accounts (Modal, Fly.io, Vercel, Daytona, E2B, Hetzner, DigitalOcean and others). Newer features include long-horizon **Manager Agents** that pursue verifiable objectives by steering worker agents for days or weeks, scheduled agents, issue intake, and an iPhone companion app.

## Detailed notes
- **Positioning**: "A native Mac IDE for any agent, any cloud, and the full software development lifecycle"; a workspace around agent CLIs, "not a model provider"; also ships its own optional coding agent and CLI (macOS, Linux, WSL).
- **Isolation**: git worktree per task by default; Docker or Apple containers; remote SSH hosts; cloud sandboxes that keep running after the Mac sleeps (sync changes down, review diff, create PR; browser and computer use on cloud desktops). Provider keys stored in the macOS Keychain.
- **Agents**: 56 built-in definitions; any terminal command can be added as a custom agent; 32 support structured chat natively or via ACP.
- **Manager Agents**: turn a business metric, a spec or a standing responsibility into objectives verified by a test, a Sentry query or a model's judgment, then start and steer worker agents over long horizons.
- **Review**: native unified/side-by-side diff viewer plus agentic review from Claude, Codex and CodeRabbit; merge without leaving the app.
- **Integrations / plugins**: Slack, Notion, Sentry, GitHub, Linear first-class; Jira, GitLab, Bitbucket, Forgejo and various trackers supported; plugins follow the agent to SSH hosts, cloud VMs and containers; skills from "Skillopedia" translated to whichever agent is launched.
- **Programmatic control**: `dev` CLI and a JSON-RPC socket for scripts, schedulers and other agents.
- **Mobile**: iPhone app (TestFlight beta) over an end-to-end-encrypted connection, either direct/VPN (e.g., Tailscale) or relayed via Agentastic servers.
- **Platform**: macOS 14+ (Apple Silicon and Intel); no Windows/Linux desktop app.
- **Price/licence**: free "without limits", no sign-up; users pay agent vendors directly. Proprietary, source not published; third-party notices list bundled OSS components. Agentastic hosted models and relay services are optional.
- **Data**: states it does not collect source code, prompts or PII for training/analytics; anonymous crash diagnostics to Sentry.

## Key quotes
1. "The multi-agent IDE for your AI software factory" (homepage headline)
2. "Run agents on any dev server or remote Mac over SSH, or in a cloud sandbox" (homepage, SSH section)
3. "Agentastic.dev is proprietary software, free to download and use; its source code is not published." (llms.txt)
4. "Hand it a metric or a spec. It runs the factory." (homepage, Manager Agents)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Free | Free without limits; users pay agent vendors directly | ✅ confirmed |
| Local multi-agent environment on Mac | Native macOS multi-agent IDE with per-task worktrees/containers | ✅ confirmed |
| On Mac/SSH | Runs agents on remote dev servers or Macs over SSH (a web search summary had wrongly said no SSH support) | ✅ confirmed |
| Limited to DIY local setups | Also one-click cloud sandboxes on user accounts, Manager Agents, scheduled agents, issue intake, iPhone app; still single-user desktop-centric, no team governance features found | ⚠️ outdated / overstated |
| (Implied) open/community tool | Proprietary, closed source (free of charge) | ⚠️ note: free is not open source |

## Relevance to our framework
- Represents the **"developer-workstation factory"** tier: orchestration lives in a local app, execution can be local, SSH or BYO-cloud sandbox, with model/vendor neutrality by wrapping existing agent CLIs. Useful as a low-cost pilot path or for individual "factory operators".
- **Manager Agents with verifiable objectives** (tests, observability queries, LLM judgment) are a compact model of goal-driven long-horizon loops, comparable to Mastra's goal judge.
- No centralized governance, audit, or factory definition-as-code found; not suitable as an enterprise control plane on its own.
