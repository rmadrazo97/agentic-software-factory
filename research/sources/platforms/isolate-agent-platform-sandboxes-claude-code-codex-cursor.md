# How coding-agent platforms describe isolation and blast radius: Claude Code sandboxing (engineering post, docs, `sandbox-runtime`), OpenAI Codex ("Agent approvals & security", "Codex Cloud (Legacy): internet access", "Inside the Codex sandbox"), Cursor Cloud Agents ("Security overview")

> **Source record**
> - **ID:** S-346
> - **Author / org:** Anthropic (David Dworken, Oliver Weller-Davies et al.); OpenAI (Michael Bolin et al.); Cursor (Anysphere)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** 2025-10-20 (Anthropic engineering post); 2026-11-18 (OpenAI "Inside the Codex sandbox"); docs pages living, read 2026-11-29
> - **URL:** https://www.anthropic.com/engineering/claude-code-sandboxing ; https://code.claude.com/docs/en/sandboxing ; https://github.com/anthropic-experimental/sandbox-runtime ; https://developers.openai.com/codex/agent-approvals-security.md ; https://learn.chatgpt.com/docs/cloud/internet-access.md ; https://openai.com/index/inside-the-codex-sandbox/ ; https://cursor.com/docs/cloud-agent/security.md
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: Claude Code docs read in full (two passes), Anthropic post and OpenAI post read through a summarising fetch tool, Codex and Cursor pages read as Markdown (Codex security page first ~1,500 words, internet-access page in full, Cursor security overview first ~1,000 words). `sandbox-runtime` README start and LICENSE read. Not read: Devin and E2B security pages (E2B is S-253), Codex security white paper, Cursor "Secrets & Network" page
> - **Cited in:** —
> - **Agenda:** Q28, Q5
> - **Content policy:** notes only (copyrighted docs); `sandbox-runtime` is Apache-2.0

## Summary
Three leading coding-agent vendors converge on the same two-part boundary: **filesystem confinement plus network egress through a proxy outside the sandbox**, with no real credentials inside. Locally, Claude Code and Codex both use OS primitives instead of containers (Seatbelt on macOS, bubblewrap plus seccomp on Linux) and route all traffic through a domain-allowlist proxy that starts empty or off. Anthropic released its version as `sandbox-runtime` (Apache-2.0) and says sandboxing cut permission prompts by 84%. In the cloud, the boundary becomes a VM: Cursor runs each agent in its own Firecracker microVM in a separate AWS account; Codex Cloud runs isolated containers with internet off during the agent phase and secrets removed before it; Claude Code on the web keeps git credentials outside the sandbox behind a git proxy that only allows pushes to the configured branch. All three are candid about the limits: Claude Code's docs say the sandbox is "not a complete isolation boundary", that allowing broad domains like `github.com` enables exfiltration (domain fronting, no TLS inspection by default), and that several escape hatches weaken it.

## Detailed notes

### Anthropic: "Beyond permission prompts" (2025-10-20)
- Two boundaries, both required: **filesystem** (read/write the working directory, nothing outside it can be modified) and **network** (only via a Unix socket to a proxy outside the sandbox that enforces domain rules and asks the user about new domains). Without the first a compromised agent can backdoor the system; without the second it can leak SSH keys.
- Enforced by bubblewrap (Linux) and Seatbelt (macOS), covering child processes. Internal result: 84% fewer permission prompts.
- **Claude Code on the web:** each session in an isolated cloud sandbox; git credentials and signing keys never inside; a custom git proxy checks a scoped credential and the operation (e.g. push only to the configured branch) and then attaches the real token.
- `sandbox-runtime` (`srt`): open-source research preview (Apache-2.0); sandboxes arbitrary processes, including local MCP servers, "without requiring a container".

### Claude Code docs: Sandboxing (read 2026-11-29)
- Scope: shell commands and their children. File tools, MCP servers, hooks and mods run **outside** the sandbox; to put the whole process behind a boundary, run Claude Code inside `sandbox-runtime` or the dev container.
- Defaults: writes to working directory, temp and added directories; reads broadly allowed (including `~/.ssh`) unless denied; protected paths (`.claude/settings*`, `.mcp.json`, shell startup files) stay write-denied. Network allowlist starts empty; tools ignoring proxy variables (plain ssh, DB drivers, UDP) cannot connect.
- Hardening switches: `failIfUnavailable`, `allowUnsandboxedCommands: false` (disables the `dangerouslyDisableSandbox` retry), managed settings to enforce org-wide.
- **Stated limitations:** no TLS inspection by default, so broad domains plus domain fronting can exfiltrate; allowing Unix sockets such as `/var/run/docker.sock` grants the host; broad write paths (PATH dirs, `.bashrc`) enable escalation; `enableWeakerNestedSandbox` (for running inside Docker) "considerably weakens security"; `allowNestedUserNamespaces` can let code run outside the sandbox. Before v2.1.284 the proxy connected to whatever address an allowed hostname resolved to.

### OpenAI Codex
- **Agent approvals & security (docs):** two layers, *sandbox mode* (what is technically possible) and *approval policy* (when to ask). Network off by default. Local CLI/IDE: OS-enforced sandbox, writes limited to the workspace. **Codex Cloud (Legacy):** isolated OpenAI-managed containers; setup phase may use the network to install dependencies; agent phase offline by default; secrets available only during setup and removed before the agent phase. An asynchronous safety monitor can pause tasks, explicitly "doesn't replace sandboxing, permissions, or review".
- **Internet access page:** risks of enabling agent internet: prompt injection from web content, code or secret exfiltration, malware or vulnerable dependencies, licence-restricted content. Worked example: a GitHub issue whose hidden instruction pipes `git show HEAD` to an external URL. Controls: per-environment off/on, domain allowlist presets (none / "common dependencies" / all), and restricting HTTP methods to GET, HEAD, OPTIONS.
- **"Inside the Codex sandbox" (2026-11-18):** runs commands in the user's own environment, not a VM or container. macOS Seatbelt with a `(deny default)` base profile; Linux helper builds a bubblewrap mount namespace, applies seccomp-bpf on network syscalls, separate network namespace with a relay to the proxy; Windows moving to Microsoft's MXC library. A shared `codex-network-proxy` enforces allow/deny rules and resolves hostnames only after approval; warns broad wildcards or DNS access can still leak data. Example threat: a malicious edit to `node_modules/prettier` that runs later, outside the sandbox, when the editor invokes it. Writes confined to workspace with `.git` and `.codex` read-only; children inherit restrictions.

### Cursor Cloud Agents: Security overview
- Each agent in its own VM ("not a shared process sandbox"); Firecracker-based microVMs; VMs run in a **separate AWS account** from the rest of Cursor's production.
- Repo access through the Cursor GitHub/GitLab App, never wider than the triggering user's access; admins can lock a Git org to the Cursor org.
- Run stages: start → provision VM → run → persist → hand off as a pull request for human review → hibernate and delete VM on idle timers. VM disk snapshots kept for a rolling 30 days of inactivity and cannot be deleted on demand.
- Per-agent encryption keys at rest; optional customer-managed KMS keys. Internet access on by default, with egress allowlists configurable (per search summary; Secrets & Network page not read).

## Key quotes
1. "Sandboxing ensures that even a successful prompt injection is fully isolated" (Anthropic engineering post)
2. "Sandboxing reduces risk but is not a complete isolation boundary." (Claude Code docs, Limitations)
3. "Allowing broad domains such as `github.com` can create paths for data exfiltration." (Claude Code docs, Security limitations)
4. "Secrets configured for cloud environments are available only during setup and are removed before the agent phase starts." (Codex, Agent approvals & security)
5. "Each agent runs in its own VM boundary, not a shared process sandbox." (Cursor, Security overview)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-013 / identity README: no credentials in the sandbox; forge access stays in the service | Claude Code on the web: git credentials outside, git proxy checks branch before attaching token; Codex Cloud: secrets only in setup phase | ✅ confirmed as industry practice |
| Identity README step 4: one proxy per sandbox, the only route out | Claude Code and Codex both route all sandbox traffic through a proxy outside the sandbox; both warn that hostname-only allowlists without TLS inspection can be bypassed (domain fronting, DNS) | ✅ confirmed; ⚠️ our design ends TLS only for credentialed hosts, so other allowed hosts carry the same fronting risk |
| Runtime README: `isolation: vm` minimum for autonomous lanes | Cloud products (Cursor, Codex Cloud, Claude Code on the web) put each run in its own VM or container; OS-level sandboxes are used only on the developer's own machine, attended | ✅ consistent: OS sandbox for attended local use, VM for unattended cloud runs |

## Relevance to our framework
- **(a) Preventing or containing compromise.** Copy the two-boundary rule literally: filesystem confined to the workspace with `.git` and agent config read-only, and network only through our proxy, starting from an empty allowlist. Add Codex's two-phase model: dependencies install in a setup phase with network and registry access, then the agent phase runs with a narrower allowlist and no setup secrets. Restrict write methods (GET/HEAD only) on hosts the agent only needs to read.
- **(b) Limiting blast radius.** Cursor's pattern is the blast-radius benchmark: one microVM per agent, code-execution hosts in a separate cloud account from the control plane, pull request as the only output, VM deleted on idle. Our factory should put sandboxes in a different account/project/network from the factory service and its database.
- **(c) Keeping it light.** For a solo client on a laptop, `sandbox-runtime` (Apache-2.0, no container needed) or Docker Sandboxes gives the same two boundaries; for unattended runs use a rented microVM. Do not build a sandbox: reuse `srt` or the providers', and spend our effort on the proxy policy.
