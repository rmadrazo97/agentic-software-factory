# Security and Isolation — Design Draft v0

> Status: **draft for review** · 2026-11-29 · Research: Q17, Q28, Q5, Q18, Q7 (S-333 to S-362, with S-305) · Builds on: [identity](../identity/README.md), [runtime](../runtime/README.md), [agent requests](../agent-requests/README.md), [signals](../signals/README.md), [factory-as-code](../factory-as-code/README.md)

## In one paragraph
Assume every agent will be fooled and every kernel, browser and runtime has an unpatched bug: vulnerabilities are now found far faster than they are patched [S-343, S-344], and container escapes are triggered by the image and mount config that agents write [S-342]. So defence is **architectural, not detection** [S-338, S-337]: a compromised run must hold nothing worth stealing, reach nothing it was not given, and leave nothing other runs will trust. Most of this already exists in our designs; this document names the threat model, the **blast-radius limits**, and the few additions: the Rule of Two per run, memory only through reviewed pull requests, a locked-down supply chain, detection outside the sandbox, and a one-page compliance sheet.

## 1. Principles
1. **Assume breach.** Every run is hostile from its first instruction [S-341, S-333].
2. **Nothing to steal.** The agent loop, state and credentials live outside the sandbox [S-333, F-013].
3. **Nothing to reach.** Default-deny network through one proxy; one client's factory per deployment [S-333, S-348].
4. **Nothing to trust later.** Runs do not write to anything other runs read without a human review [S-339, S-338].
5. **Detect outside, stop fast.** Logs, monitors and the kill switch sit outside the box [S-354, S-333].

## 2. Blast radius: if one run is compromised
| It could try to | What stops it | Where |
|---|---|---|
| Steal credentials | None in the sandbox; proxy injects per endpoint | Identity |
| Exfiltrate code or data | Proxy is the only egress, fixed at start; closed DNS, no metadata address | Identity, runtime |
| Escape to the host | MicroVM per run (`isolation: vm`), destroyed at the end; hardened, auto-rebuilt base images; user namespaces | Runtime, §4 |
| Reach another client | One factory per client (silo) [S-348] | §4 |
| Reach another run | No shared sandbox; runs never call each other; the service passes work | Identity |
| Push or merge bad code | No forge credential; merge tiers; always-human paths | Identity, F-006 |
| Poison future runs | Memory only via reviewed PRs (§3) | §3 |
| Flood the factory | Raise caps; human accept gate | Agent requests |

## 3. Prompt injection and multi-agent spread
- **Rule of Two per run** [S-336]: a run may combine at most two of (A) untrusted input, (B) private data, (C) state change or egress. Nearly every run has A and B, so C is cut in advance: egress fixed at start, no forge write, publish through the service only after checks. An autonomous run that would need all three goes to a human.
- **Plan, then execute** [S-334, S-335]: raw text (tickets, chat, issues, web) is turned into a structured brief by triage; privileged runs start from the approved brief, not the raw text (signals, agent requests).
- **One work item, its own repos**: a run mounts only its app and declared readers [S-340].
- **Memory is privileged** [S-338, S-339]: no run writes to shared memory directly. Learnings, context and skills change only by pull request, reviewed by an owner (onboarding's draft → certify). Run scratch is destroyed with the sandbox.
- **Agent-to-agent text is untrusted**: outputs passed between runs are data, carry their source run, and never widen the next run's rights.
- Detection (spotlighting, classifiers) is optional and advisory only [S-337].

## 4. Isolation and hardening
- **One factory per client** (silo). Line A runs one VM or cluster namespace set per client, never a shared pool [S-348]. Answers Q5.
- **One microVM per run**, destroyed at the end [S-341, S-346, S-348]. `gvisor` or `container` only where Policy allows it.
- **Base images**: hardened (Docker Hardened Images, Apache-2.0) and rebuilt automatically on upstream patches [S-347]; Kubernetes "Restricted" profile with `hostUsers: false` where a cluster is used [S-347].
- **Host**: egress and metadata filtering on the host, not only in the box; SMT off where tenants share hardware [S-341].
- **Browsers**: agent browsing in its own sandbox with read/write origin limits; the model never sees passwords [S-345].

## 5. Supply chain
- **Packages**: mirror with a 7-day minimum release age and install scripts off by default [S-351, S-349]; a new dependency raises the change's risk tier (slopsquatting) [S-350].
- **MCP servers and skills**: only from allowlisted, pinned packs; tool descriptions hashed in `factory.lock`, so a changed description is refused [S-352, S-353]. Skills never configure the harness (hooks, MCP).
- **What the factory publishes**: trusted publishing only [S-349].

## 6. Detection and response
- **Host-side monitoring** (Falco) outside the sandbox; a tamper signal triggers the kill switch [S-354].
- **Kill switch**: stop the run's proxy, destroy the sandbox, revoke its tokens (identity).
- **Security lane**: a scheduled agent scans client code against a threat model, checks findings in a sandbox and raises them as private agent requests; it never fixes on its own [S-355].

## 7. Compliance and legal (lightest set)
- **One-page "AI use and compliance" sheet** per client: model providers and terms (commercial, no training, retention or ZDR), sub-processors with links to their SOC 2 and DPA, EU AI Act role (deployer; coding agents are not high-risk), licence-scan policy [S-356 to S-361].
- **Per client**: pin provider and plan; keep provider safety and public-code filters on; record them in run provenance [S-357, S-358].
- **Contract**: client owns deliverables to the extent rights exist; no copyright warranty for AI-written parts; liability capped [S-359].
- **Insurance**: written AI-coverage confirmation from the broker; watch tech E&O exclusions [S-362].
- SOC 2's AI criteria are draft; no certification needed to start [S-361].

## 8. Spec delta (proposed)
- Lock: MCP tool-description hashes.
- Service invariant: Rule of Two per run; shared memory only through reviewed PRs.
- Mirror defaults under `egress: package-mirrors`: 7-day release age, no install scripts.

## 9. Open questions
- Rule of Two: is "C cut in advance" enough, or do some lanes need an explicit A/B/C tag?
- Host monitoring for Solo: Falco on a laptop or small VPS, or rely on the rented provider?
- Do we offer the security lane by default, or as an add-on?
