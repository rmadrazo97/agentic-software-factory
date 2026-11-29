# Secure agents: architecture and sandboxing

> **Source record**
> - **ID:** S-333
> - **Author / org:** Katelyn Lesse (Platform Engineering Leader at Anthropic, per the page's author metadata; her team built Claude Managed Agents)
> - **Type:** article (blog post)
> - **Date:** 2026-09-13
> - **URL:** https://katelynlesse.com/blog/secure-agents-architecture-and-sandboxing (context: the linked earlier post https://katelynlesse.com/blog/you-cant-avoid-the-hard-part, 2026-07-05)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (short post, about 1,000 words; the linked earlier post was also read for context)
> - **Cited in:** —
> - **Agenda:** Q17, Q28
> - **Content policy:** notes only (copyrighted)

## Summary
The owner's reference article. Lesse argues that the agent security incidents of the past year came mostly from three causes: **prompt injection, insecure credential access and open network access**, and that fixing them comes down to one architecture decision plus a few sandbox settings. The architecture decision is to **"split the brain from the hands"**: the harness, session state and credentials live outside the sandbox on trusted infrastructure, and the sandbox is just an execution tool reached through an egress proxy that injects credentials per destination. The sandbox settings are strong isolation (microVMs preferred, never plain containers for untrusted code), ephemeral sandboxes, default-deny egress with a narrow host-and-method allowlist and closed DNS, and logging plus a kill switch that live outside the box. The post assumes the model *will* sometimes follow injected text and designs so that this does not matter much: every control here is architectural, none is detection.

## Detailed notes
**Framing.** Production agents must prove they cannot take harmful actions and that data and credentials stay protected. Recent incidents: prompt injection, insecure credential access, open network access. The fix is "simpler than you might think".

**Split the brain from the hands.**
- An agent = a harness (loop that calls the model, calls tools, takes user input) + a sandbox for generated code and shell commands + stored session state + credentials (model API keys, git tokens, OAuth tokens for SaaS tools used on a human's behalf).
- Early agents ran everything together on a laptop or one machine. Untrusted content then sits next to the agent: agents clone repos, read websites, parse tool output and install packages; any of these can carry text the model follows (prompt injection) or code that runs. A credential inside the sandbox is one the agent can read, use or send away.
- Fix the industry is converging on: harness, session state and credentials outside the sandbox on durable trusted infrastructure; the sandbox is a tool. Outbound calls from the sandbox go through an **egress proxy that injects credentials scoped to that destination**; the sandbox may hold a placeholder the proxy swaps for the real value. Users' OAuth tokens for MCP tools sit in a vault-like service next to the harness and a proxy injects them on tool calls.
- Why not "whole agent in a box": secrets must enter the box (so you rely on redaction, which is not foolproof), the model API key sits beside untrusted code, and the kill switch is inside the thing it must kill. With the split, these properties become structural.
- Context from the earlier post: Anthropic's first Claude Managed Agents version booted Claude Code inside one container per session; latency, reliability and "code Claude wrote ran right next to MCP credentials" all traced back to that one choice, so the team delayed the public beta to re-architect into a brain/hands split.

**Sandbox config.**
- *Isolation, four levels, weakest to strongest:* containers (share the host kernel; not a security boundary for untrusted code); user-space kernel such as gVisor (own kernel in software, untrusted code never touches the host kernel); microVMs such as Firecracker (own kernel, separated by CPU virtualization, fast enough to start on demand); full VMs or dedicated hosts (for some regulated workloads). Recommendation: microVMs for security plus practicality; gVisor is solid with performance trade-offs; avoid plain containers for untrusted code.
- *Ephemeral:* "cattle not pets": spawn per need, hard time and resource limits, destroy at the end, so nothing is left for an attacker and failures stay inside one session.
- *Egress:* default-deny through a proxy; small allowlist as specific as possible on hosts **and HTTP methods**; close DNS; consider installing dependencies at session start, then locking the network before the agent starts work.
- *Monitoring and kill switch:* log tool calls, commands and network access somewhere the sandbox cannot reach; a kill switch that stops anything in the fleet mid-session.
- Closing advice: keep harness, state and credentials out of the box; make the box strongly isolated, closed by default and monitored from outside.

**What the post does not cover.** Multi-agent propagation, long-term memory, and patching of kernels or runtimes are not discussed. Session state is the only state mentioned, and it lives outside the sandbox.

## Key quotes
1. "The architectural fix that the industry is largely converging on is relatively simple: split the brain from the hands." (Split the brain from the hands)
2. "Agents clone repos, read websites, parse tool output, and even install packages." (Split the brain from the hands)
3. "Your kill switch is basically inside the thing you're trying to kill." (Split the brain from the hands)
4. "If you're optimizing for security and practicality, you most likely want microVMs." (Sandbox config)
5. "Running untrusted code in plain containers is the thing you likely want to avoid." (Sandbox config)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/identity (F-013): no credentials in the sandbox; per-sandbox egress proxy injects short-lived credentials per endpoint; forge access only in the service | Same pattern: credentials outside the box, egress proxy injects per-destination credentials, placeholders inside the sandbox, MCP OAuth tokens in a vault next to the harness | ✅ confirmed; our design matches the "brain/hands split" |
| docs/runtime: `docker` runner may fall back to `container` isolation where there is no hypervisor | Plain containers "shouldn't be treated as a security boundary for untrusted code" | ⚠️ differs: the fallback should be marked as not a security boundary for untrusted work |
| docs/runtime: egress controlled per sandbox | Adds two specifics: allowlist on HTTP **methods** as well as hosts, and **closed DNS**; install deps first, then lock the network | ⚠️ partly covered; method allowlists and DNS closure not stated in our docs |
| Factory audit and stop controls | Logs must live where the sandbox cannot reach them; a fleet-wide mid-session kill switch | ⚠️ check that our run log and stop are outside the sandbox and fleet-wide |

## Relevance to our framework
**Status:** practitioner post from the team that runs Anthropic's managed agents; short, architectural, aligned with our identity design. Every control in it holds **even if the model is fooled** (architectural, not detection).
- **(a) Preventing or containing compromise:** the brain/hands split is already our design (service + egress proxy + credential-free sandbox). Adopt the two missing details: per-host **HTTP-method** allowlists (e.g. GET-only to package mirrors) and **closed DNS** inside the sandbox; and the "install, then lock" sequence for each run.
- **(b) Limiting blast radius:** one ephemeral sandbox per run, destroyed at the end, with time and resource caps, keeps a compromise to one session. Logging and the kill switch must sit outside the sandbox (in the service), so a compromised run cannot hide or resist being stopped. A fleet-wide stop belongs in the service, not in each agent.
- **(c) Keeping it light for solo and SMB clients:** no new system is needed: the post's whole recipe is a proxy, a microVM runtime (or gVisor) and a log store, which our runtime already chooses. The one decision to make explicit is that `container` isolation is acceptable only for trusted work, never for runs that read untrusted content.
