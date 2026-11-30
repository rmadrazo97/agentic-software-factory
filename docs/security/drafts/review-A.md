# Review A (correctness) — security draft v0

Rows for credentials, forge, other runs, flooding and the kill switch check out.

**1. Blocker — Falco cannot see inside our default sandbox.** S-354's demo ran a *container* sandbox; at `isolation: vm` the host sees only the VMM. Its "tamper" signals concern Prempti and OpenShell, which we do not run. It reports about 160 false alerts per benign session and places Falco "for clients with an ops person". **Fix:** v1 detection = proxy logs and run log (already outside the box); denied-egress events trigger the kill switch. Falco becomes an SMB/`gvisor` option.

**2. Blocker — MCP hashes in `factory.lock` contradict the spec.** The lock is one entry per *pack*; MCP servers are "names only… service config", and MCP pins are Deferred. Servers do not come from packs, and `factory install` cannot hash a live tool list. **Fix:** keep the hash in the service's tool registry, set at human registration; refuse on mismatch. No lock change.

**3. Major — "Rule of Two, C is cut" is untrue of our runs.** Every implementing run changes state (commits, PR) and has egress (model, mirrors, `allowHosts`); `egress: open` is legal. Identity says it honestly: the third leg is *fixed in advance*, with a residual channel. S-336 classes our default run as [BC]. **Fix:** drop the new invariant; point to identity's trifecta section; add one checkable rule (private repo plus `egress: open` needs human approval).

**4. Major — "publish… only after checks" misstates identity and runtime.** The service pushes to the run's branch after *each step*; only merge waits. The push triggers CI, a credential path. **Fix:** reword; cite identity's CI precondition.

**5. Major — two unlisted cross-run stores.** Runtime caches sandbox images "built inside a sandbox… cached by digest"; the spec says "generated context is cached by the service, not committed". Neither passes a PR, so principle 4 is false. **Fix:** list both in §2 with a rule (cache keyed per app and commit), or narrow the principle.

**6. Major — the "mirror" is undesigned.** `package-mirrors` is an egress mode; runtime's base table has no mirror. S-351 requires enforcement outside the agent's control and a human bypass for urgent fixes; S-349 says scripts off "where the package manager allows it, with an explicit allowlist". **Fix:** name the mechanism (read-only package-manager config written by the service, or a mirror in the base table); add bypass and allowlist.

**7. Major — silo wording.** "Cluster namespace set per client" is a pool in S-348's terms; runtime's Line A is one *VM* per client, and `k8s` is the client's own cluster. "Answers Q5" pre-empts runtime's open owner question (ADR-0001 says multi-tenant). **Fix:** "one VM per client, pending the owner".

**8. Major — hardening overreaches S-347 and runtime.** DHI is Apache-2.0, but the 7-day CVE SLA is paid only; "rebuilt automatically" is our job, not DHI's. Sandbox images come from the app's `devcontainer.json`. "Restricted" cannot hold for sandbox pods with nested Docker. `hostUsers: false` needs Kubernetes 1.36. **Fix:** scope all three to factory-owned containers.

**9. Major — `container` versus "assume breach".** S-333 and S-342: plain containers are not a boundary for untrusted code. **Fix:** say so; mark `container` as residual risk.

**10. Major — compliance overstatements.**
- "Deployer" holds only while we operate the factory (Line A). S-360 warns a product under our name makes us a provider; Line B is unassessed. "Not high-risk" has the Annex III 4(b) caveat. AI literacy, the one live duty, is missing.
- "Public-code filters on": S-357 says GitHub's filter is no longer required since 2026-04-03; only S-358 supports it, and Anthropic's API has none.
- "Liability capped" comes from S-362, not S-359 (US-only). Add "counsel reviews".
- SOC 2 reports are "on request" (S-356), not linkable.
- Most comply records are summarising-fetcher reads: mark *(unverified)*.

**11. Minor — browsers.** Runtime runs Playwright *inside* the run's sandbox, not "its own". Origin limits are a Chrome feature (S-345); `allowHosts` carries hosts only. **Fix:** "fresh profile, no stored logins, proxy allowlist".

**12. Minor.** "Plan, then execute" mislabels S-334; the brief is model-written from untrusted text, so the control is signals' human approval. S-340 says one repo per session; `readers` widens it. "Trusted publishing" has no object: packs are git-only. SMT-off is moot under silo.
