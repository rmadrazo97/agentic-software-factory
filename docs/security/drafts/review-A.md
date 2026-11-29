# Review A (correctness) — security draft v0

Sources and sibling designs read in full. Blast-radius rows for credentials, forge, other runs, flooding and the kill switch check out. Issues, worst first.

**1. Blocker — Falco cannot see inside our default sandbox.** S-354's demo ran a *container* sandbox (OpenShell on colima); host eBPF saw its syscalls. At `isolation: vm` the host sees only the VMM. Its "tamper" signals concern Prempti and OpenShell, which we do not run. The record also reports about 160 false alerts per benign session, and places Falco "for clients with an ops person". Falco's licence and graduation are unsourced. **Fix:** v1 detection = proxy logs and run log (already outside the box); trigger the kill switch on denied-egress events. Falco becomes an SMB/`gvisor` option.

**2. Blocker — MCP hashes in `factory.lock` contradict the spec.** The lock is one entry per *pack* (`lockVersion: 1`); MCP servers are "names only… service config", and "MCP server definitions and pins in manifests" is Deferred. Servers do not come from packs, and `factory install` cannot hash a live tool list. **Fix:** store the tool-list hash in the service's tool registry at human registration; refuse on mismatch. No lock change. Cite S-352 only; S-353 is about skills.

**3. Major — "Rule of Two, C is cut" is not true of our runs.** Every implementing run changes state (commits, a PR) and has egress (model, mirrors, `allowHosts`); `egress: open` is legal under Policy. Identity already says it honestly: the third leg is *fixed in advance*, residual "narrow channel". S-336 itself classes our default run as [BC] with author lineage on A, and says the rule is "not sufficient". **Fix:** drop the new invariant; point to identity's trifecta section and add one checkable rule (for example: private repo plus `egress: open` needs human approval).

**4. Major — "publish through the service only after checks" misstates identity and runtime.** The service pushes commits to the run's branch after *each step*; only merge waits for checks. The push also triggers CI, which identity treats as a credential path. **Fix:** reword; reference identity's CI precondition.

**5. Major — "leave nothing other runs will trust" has two unlisted holes.** Runtime caches sandbox images "built inside a sandbox… cached by digest"; the spec says "generated context is cached by the service, not committed". Neither passes a PR. **Fix:** list both in §2 with a rule (cache keyed per app and commit, or rebuilt), or narrow principle 4.

**6. Major — "mirror" is a component nobody has designed.** `package-mirrors` is an egress mode, undefined as a factory-run mirror; runtime's base table has none. S-351 requires enforcement outside the agent's control and a human bypass for urgent fixes (which the draft's own patch-speed premise needs). S-349 says scripts off "where the package manager allows it, with an explicit allowlist". **Fix:** name the mechanism (service-written, read-only package-manager config, or a mirror in the base table), add bypass and allowlist.

**7. Major — silo wording.** "Cluster namespace set per client" is a pool in S-348's terms (shared kernel and control plane); runtime's Line A is one *VM* per client, and `k8s` is the client's own cluster. "Answers Q5" also pre-empts runtime's open owner question (ADR-0001 says multi-tenant). **Fix:** "one VM per client"; mark as pending the owner.

**8. Major — hardening claims overreach S-347 and runtime.** DHI free tier is Apache-2.0, but the 7-day CVE fix SLA is paid only; "rebuilt automatically" is our Renovate job, not DHI's. Sandbox images come from the app's `devcontainer.json`, so hardened bases apply only to factory-owned images. "Restricted" cannot hold for sandbox pods running nested Docker (the standard allows relaxing under Kata/gVisor). `hostUsers: false` needs Kubernetes 1.36. **Fix:** scope all three to factory-owned containers.

**9. Major — `container` versus "assume breach".** S-333: plain containers are not a boundary for untrusted code; S-342 agrees. **Fix:** state it; `container` never with nested builds (runtime invariant 5) and flagged as residual risk.

**10. Minor — browsers.** Runtime runs Playwright *inside* the run's sandbox, not "its own". Origin read/write limits are a Chrome feature (S-345); `allowHosts` carries hosts only. **Fix:** "fresh profile, no stored logins, proxy allowlist"; drop origin limits or add method allowlists to the spec delta (S-333 recommends them).

**11. Major — compliance overstatements.**
- "Deployer" holds only while we operate the factory (Line A). S-360 warns a product under our name makes us a provider; Line B is unassessed. "Not high-risk" has the Annex III 4(b) caveat. AI literacy, the one live duty, is missing.
- "Public-code filters on": S-357 says GitHub's filter is no longer required since 2026-04-03; only S-358 (OpenAI) supports it, and Anthropic's API has none.
- "Liability capped" is from S-362, not S-359; S-359 is US-only. Add "counsel reviews".
- SOC 2 reports are "on request" (S-356), not linkable.
- Most comply records are summarising-fetcher reads: mark *(unverified)*.

**12. Minor.** "Plan, then execute" mislabels S-334 (the record calls it a light dual-LLM/strict-format hand-off); the brief is model-written from untrusted text, so the control is signals' human approval. S-340 says one repo per session; `readers` widens that. "Trusted publishing" has no object: packs are git-only. SMT-off is moot under silo. The security lane meets the default cap of 2 raises a day.
