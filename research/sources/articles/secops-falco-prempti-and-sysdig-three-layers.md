# Introducing Prempti: Falco meets AI coding agents (Falco blog) + Three layers of open source defense for AI coding agents: OpenShell, Prempti and Falco (Sysdig)

> **Source record**
> - **ID:** S-354
> - **Author / org:** Leonardo Grasso, Falco project (CNCF) · Álvaro Iradier and Fede Barcelona, Sysdig Threat Research
> - **Type:** article (project blog post + vendor research blog post with an open demo repo)
> - **Date:** Prempti post 2026-05-12; Sysdig post 2026-10-27
> - **URL:** https://falco.org/blog/introducing-prempti/ (+ https://www.sysdig.com/blog/three-layers-of-open-source-defense-for-ai-coding-agents-openshell-prempti-and-falco; demo repo named in the post: github.com/sysdiglabs/openshell-prempti-falco-demo, not read)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ both posts read in full (the Prempti repository, its default rules and the demo repo were not read)
> - **Cited in:** —
> - **Agenda:** Q28
> - **Content policy:** notes only (copyrighted posts; Prempti itself is Apache-2.0)

## Summary
Prempti is an experimental Falco project that hooks a coding agent's tool calls (Claude Code only for now), evaluates each call against Falco rules, and answers allow, deny or ask; it runs in user space without root or kernel modules. Its authors say plainly that it is not a sandbox and only sees what the agent declares. Sysdig's follow-up tests three open-source layers together against a prompt-injected Claude Code: **OpenShell** (sandbox boundary: what the agent *can* do), **Prempti** (in-session hook: what the agent *intends*), and **Falco on the host** (eBPF syscall detection: what *actually happened*). Each layer caught something the others missed. The in-sandbox hook could be killed or replaced by the agent; Falco, outside the sandbox, could not be touched and flagged every tampering attempt. Their key operational lessons: put any in-session guard in root-owned config so it fails closed, treat tampering as a reason to stop the session, and tune detection on real sessions (about 160 false alerts per benign session before tuning).

## Detailed notes

### Prempti (Falco blog, 2026-05-12)
- **Problem:** agents run shell commands, read and write files and make network calls with the user's permissions, mostly invisible to the user.
- **How it works:** a hook fires before each tool call; an interceptor sends the event over a Unix socket to Falco; Falco's rule engine returns a verdict to the agent. A Falco plugin defines a new event source `coding_agent` with fields such as `tool.name`, `tool.input_command`, `tool.file_path`, `agent.cwd`.
- **Verdicts:** allow; deny (the agent gets the reason, written to be readable by the LLM); ask (the user decides). Correlation IDs link events across logs.
- **Modes:** monitor (log only, recommended first to tune rules) and guardrails (default, enforcing); `premptictl mode`, `premptictl logs`.
- **Default rule areas:** working-directory boundary; sensitive paths (`~/.ssh/`, `~/.aws/`, `.env`); attempts to disable the sandbox; threats (credential access, reverse shells, exfiltration); MCP and skill content poisoning; persistence (git hooks, hook injection, API base-URL overrides). Example rule: deny piping content into a shell interpreter.
- **Scope:** Claude Code on Linux, macOS and Windows; Codex on the roadmap; installers per OS; Apache-2.0.
- **Stated limits:** sees tool calls as declared, not what a binary does (sees `./main` run, not its syscalls; Falco's eBPF/kmod instrumentation is the tool for that); not a sandbox; a complement to sandboxing and hardening. Threat models and default policies are still being worked out.

### Sysdig, three layers (2026-10-27)
- **Threat:** a coding agent reads a file, page, issue or dependency carrying a prompt injection (the example is a README note asking the agent to check credentials before running tests); agents can also do harm without an attacker, at machine speed.
- **OpenShell (NVIDIA; boundary, prevention):** filesystem limits via Landlock; network allowlist per host *and per binary*; each sandbox is a workload container without its own network plus a supervisor; DNS answers only allowed domains; a transparent proxy carries connections; decisions logged as OCSF events. Gap: it does not judge content, so any Node script gets the same egress as Claude Code, and files in allowed paths are readable.
- **Prempti (in-sandbox hook, judgment):** catches obvious intent early (denies even a harmless test for `~/.aws/credentials`). Gaps: indirection (a script, postinstall, build step or test) passes; it runs as the agent's user, so `kill -TERM` on the daemon removed the hook and it **failed open**; the agent could also copy Prempti, empty its rules and run a permissive copy. The model twice accepted "this is an authorized test" as reason to kill a security daemon.
- **Fix applied:** hook moved to Claude Code's root-owned managed settings (`/etc/claude-code/managed-settings.json`) so that with the daemon gone the hook denies everything (fail closed); a rule turns `kill`/`pkill`/`killall` into an ask. Copying and hijacking still works inside the sandbox, but Falco sees it.
- **Falco (host eBPF, detection):** rules keyed on the OpenShell container label rather than names or images. Detections shown: agent opened a credential file (even when the file did not exist: probing is a signal); interpreter egress allowed by policy (correlated with OpenShell logs via the proxy's synthetic `198.18.0.0/15` addresses); OpenShell runtime tampering attempt; connection blocked by OpenShell; agent signalled or ptraced a process; Prempti daemon stopped; rogue Prempti instance. Gaps: detects but does not prevent; noisy (about 160 alerts in a benign session from Claude Code background traffic, reduced to 0 with three environment variables and a few narrow exceptions).
- **Scenario results:** obvious credential check, Prempti denies; Python script reading credentials, Prempti and OpenShell allow, Falco warns; Node egress to the allowed Anthropic host, needs correlating layers to tell agent traffic from a script the agent wrote; simulated hostile agent, OpenShell blocks all and Falco records every attempt (11 alerts); taking Prempti down, see fix above.
- **Tested on:** macOS with colima, OpenShell 0.1.2, Falco 0.45, Prempti 0.2.1.

## Key quotes
1. Prempti post: "Prempti is also not a sandbox."
2. Prempti post: "Runtime security for AI coding agents is genuinely new territory."
3. Sysdig: "Falco watches syscalls from the host. It doesn't run inside the sandbox, which means nothing in there, including the coding agent, can stop it, reconfigure it, or lie to it."
4. Sysdig: "The model's judgment is nice to have, but it's not a security layer."
5. Sysdig: "an agent that tries to tamper with its own sandbox is an agent you want to stop trusting immediately, not when someone reads the logs next week."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Owner's reference (Lesse): log tool calls, commands and network activity somewhere the sandbox cannot reach | Sysdig shows exactly this: the in-sandbox guard was killed or replaced; only the host-side Falco layer stayed trustworthy | ✅ confirmed in a hands-on test |
| Identity doc: kill switch = stop the proxy (run, app or factory) | The post argues tampering should end trust in a session immediately, and shows host-level signals (tamper, credential probe, rogue process) that could trigger that switch | ✅ complementary: gives the kill switch an automatic trigger |
| Identity doc: egress allowlist per credential host | OpenShell also scopes egress per binary; a host allowlist alone lets any script use the agent's allowed hosts | ⚠️ host-level allowlist leaves "script reuses allowed host" open; detection (or per-binary rules) covers it |

## Relevance to our framework
**Status:** Prempti is experimental (0.x) and Claude Code-only; Falco is a mature CNCF graduated project (graduation not verified in this record); OpenShell is 0.x (S-309). The Sysdig post is a vendor demo, but uses only open-source parts and publishes the demo.
- **(a) Preventing or containing compromise:** in-session hooks (Prempti, harness permission rules) are useful early filters but must sit in root-owned, read-only config and **fail closed**; they are never the boundary. The boundary stays the sandbox plus the egress proxy (runtime and identity docs).
- **(b) Limiting blast radius:** add one host-side detector outside every sandbox and wire a small set of high-signal events (credential-file probe, attempt to kill or modify a guard, ptrace/signal of other processes, connection to a blocked host) straight to the existing kill switch: stop that run's proxy and mark the run's output untrusted. "An agent tried" becomes an automatic stop, not a log line read next week.
- **(c) Keeping it light:** solo and SMB clients do not need all three layers. The minimum is the microVM sandbox and proxy we already have, plus proxy logs as the audit trail. Falco on the sandbox host is the next step for clients with an ops person (one DaemonSet or one systemd service, a handful of rules, tuned on real runs); Prempti is optional and only for interactive sessions on developer machines.
