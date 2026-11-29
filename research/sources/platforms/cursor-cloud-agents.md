# Cursor Cloud Agents (formerly Background Agents)

> **Source record**
> - **ID:** S-038
> - **Author / org:** Cursor (Anysphere, Inc.)
> - **Type:** product page (product docs)
> - **Date:** unknown (docs undated; current as retrieved)
> - **URL:** https://cursor.com/docs/cloud-agent (Markdown: https://cursor.com/docs/cloud-agent.md); also read: https://cursor.com/docs/cloud-agent/self-hosted.md, https://cursor.com/docs/cloud-agent/security.md, https://cursor.com/docs/enterprise/compliance-and-monitoring.md, https://cursor.com/docs/enterprise/privacy-and-data-governance.md; index https://cursor.com/llms.txt
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the five pages above read; setup/builds, automations, Bugbot, hooks reference, API and pricing pages known only from the docs index.
> - **Cited in:** landscape/03 (row "Cursor Background Agents")
> - **Content policy:** notes only (copyrighted product docs)

## Summary
Cursor's "Background Agents" are now called **Cloud Agents** (the docs say so explicitly). They run the Cursor agent in isolated, Cursor-managed VMs with a full development environment (cloned repos, dependencies, secrets, startup commands, network access), can run in parallel, span multiple repositories, use computer/browser control, and return merge-ready PRs with artifacts (screenshots, videos, logs). They are started from desktop, web, iOS, Slack, Teams, Jira, Linear, GitHub/Bitbucket comments, or an API, and are "multiplayer" (team-owned service accounts, shared steering). Enterprises can move tool execution to **Self-Hosted Machines** while Cursor keeps the agent loop and inference. The enterprise docs document ZDR agreements, Privacy Mode, CMEK, audit-log streaming to SIEMs, OpenTelemetry export and SOC 2 Type II.

## Detailed notes

### Concepts and architecture
- Isolated VM per agent; Cursor manages provisioning, isolation, snapshots, startup, artifacts and capacity. Environments are configured by agent-led setup, a saved snapshot, or a Dockerfile in `.cursor/environment.json`; **Builds** pre-warm environments in the background; dashboard shows environment and build version used per run.
- Source control: GitHub (Cloud and Enterprise Server), GitLab (Cloud and Self-Hosted), Bitbucket Cloud, Azure DevOps. Agent works on a separate branch and pushes for handoff.
- Network/runtime controls: secrets, outbound domain allowlists (per user/team/environment), Tailscale-style private network access, private connectivity via AWS PrivateLink or Cloudflare Tunnel to self-hosted GHES/GitLab.
- MCP servers (HTTP and stdio, OAuth) plus a built-in Cursor Cloud MCP for run diagnostics.
- **Hooks**: repository `.cursor/hooks.json` hooks run in cloud agents (pre-tool, before shell, after file edit, lifecycle hooks such as subagent start/stop and stop); Enterprise adds team and enterprise-managed hooks. Hooks start once the environment is writable.
- **Multiplayer**: agents from shared surfaces run under a team-owned service account; each message uses the sender's own MCP connections, approvals, credit and billing; viewing a teammate's agent requires one's own repository access.
- Other surfaces in the index: Automations, Bugbot (PR review), Security Review, Agent SDK, Cloud Agents API, webhooks.
- Models: "a curated selection of models"; billed at the selected model's rate against plan usage.

### Deployment options
- **Cursor-managed Cloud Agents** (recommended default).
- **Self-Hosted Machines**: tool execution (file edits, terminal, computer use, local MCP) on customer machines or partner hosts (e.g., AWS Lambda, Cloudflare, Modal, Daytona, E2B, Vercel, Render); Cursor still runs the agent loop, inference and planning. Full checkout and build cache stay local, but file contents, terminal output, diffs and screenshots needed by the agent are sent to Cursor; artifacts go to Cursor-managed storage.
- No fully on-prem/air-gapped option was found in the pages read.

### Security, privacy and governance
- Encryption in transit and at rest (AES-256 with per-agent keys); Enterprise **CMEK** for Cloud Agent server-side encryption. Data table: VM snapshots (30-day rolling inactivity), conversation state (kept indefinitely by default, deletable via API, capped by Enterprise retention policies), secrets (until deleted).
- **Privacy Mode**: code never used for training by Cursor or model providers; on by default for Enterprise teams; enforceable at team level; Allowed Team IDs policy prevents personal-account logins on corporate devices. "Most models run under Cursor's ZDR agreements"; a few named models require provider retention and fall outside them. Data residency available on request.
- **Audit logs** (Enterprise): admin/security events incl. Cloud Agent environments; CSV export, Admin API, and **streaming to Splunk HEC, Sumo Logic, HTTPS webhooks (Cribl, SentinelOne, Rapid7, Cortex XDR, Google Chronicle) or S3**. Usage/activity telemetry via OpenTelemetry export. Hooks recommended for logging development activity.
- Certifications: SOC 2 Type II (Type 2 per cloud agent security page), GDPR; at-least-annual penetration testing; Trust Center at trust.cursor.com. A BAA page exists in the index.

## Key quotes
1. "Cloud Agents were formerly called Background Agents." (Cloud Agents page)
2. "Cursor runs the agent loop, inference, and planning. Your worker performs file edits and terminal commands." (Self-Hosted Machines)
3. "Most models run under Cursor's ZDR agreements, so providers don't store inputs or outputs or train on your data" (Privacy and data governance)
4. "Not setting up a development environment for your cloud agents is like not giving your engineers a computer." (Cloud Agents, Environments)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| "Cursor Background Agents" | Renamed Cloud Agents | ⚠️ name outdated |
| Background agents integrated with IDE and terminal | Started from desktop IDE, but also web, iOS, Slack, Teams, Jira, Linear, GitHub/Bitbucket, API; run in cloud VMs, not the local terminal | ⚠️ broader than described |
| High developer ergonomics; smooth local integration | Desktop integration and remote-desktop takeover documented; "smooth" is opinion | ⚠️ opinion; partly supported |
| No documented ZDR agreements | Docs state most models run under Cursor's ZDR agreements; Privacy Mode default-on for Enterprise | ❌ contradicted |
| No native SIEM integration | Enterprise audit-log streaming to Splunk HEC, Sumo Logic, webhooks for SentinelOne/Chronicle/Cortex XDR/Rapid7/Cribl, S3; plus OTEL export | ❌ contradicted |

## Relevance to our framework
- **Sandbox plane**: a mature managed-VM model with snapshot builds, per-environment egress allowlists, private connectivity and a split "Cursor-hosted brain / customer-hosted hands" self-hosting model (contrast with Factory's VPC OpenCompute and Warp's outbound worker).
- **Governance plane**: hooks (repo, team, enterprise-managed) as enforceable policy points inside cloud runs; SIEM streaming; per-agent encryption keys and CMEK.
- **Collaboration**: team service accounts with per-message attribution is a useful pattern for multi-human steering of a factory run.
- Our landscape row should be corrected (rename, ZDR and SIEM claims).
