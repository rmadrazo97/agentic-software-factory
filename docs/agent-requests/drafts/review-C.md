# Review C: real-world operation and abuse

**Verdict: revise before adopting.** Steady state is sound; day one, hostile input and loops are not covered. The YAML replaces §6.

1. **Blocker: day-one flood.** Caps are per agent only (8 agents × 5 = 40 items), and a new repo's whole backlog counts as "new".
   **Fix (§4):** "The first scan of a repo records a **baseline**: existing findings are stored, not raised. The top `baseline.surface` appear as one digest item. A **factory-wide cap** (`maxAdmittedPerDigest`) sits above agent caps within the review budget (I-010); overflow waits, ranked, then expires."

2. **Blocker: raised content is untrusted, but is trusted twice.** The raising agent self-asserts evidence; downstream agents then read its text. An injected page becomes a plausible "improvement" accepted in one click.
   **Fix (new §2a):** "Evidence is **re-run by a fixed check**, never accepted as stated. Item text is data, never instructions, to downstream agents. Each item records `sources`; if any is external (web, third-party issue, dependency text, user-controlled log strings) it is `tainted`: no auto-merge tier, no new dependencies, URLs or permissions, never a factory change, and the digest shows source and diff, not only the agent's title."

3. **Blocker: "no chains" does not stop loops.** Fix → reviewer raises on the fix → fix… runs human-free for auto-merge classes; auto-close plus re-raise flaps.
   **Fix (§4):** "Every item carries `causedBy`. Findings on a fix for an agent-raised item attach to that item. Max chain depth 1 and 2 fix attempts, then a human. Reopened twice in 30 days is held as `flapping`. **Circuit breaker:** raises above 3× the 7-day median pause raising and alert the owner."

4. **High: security privacy is one word.** Undefined for the shared digest, audit log, merges and throttling.
   **Fix (§1, §3):** "Security items are visible only to `securityOwners`; the digest shows a count. They never contain the secret value or merge with non-private items; rejects stay in a private log. One item per scanner run, with a severity floor. Throttling never drops a security item."

5. **High: fingerprints miss rewording.** Improvements have no error signature; rewording also evades the 90-day rule.
   **Fix (§3):** "Non-signal items must name a **target** (`kind + component + file/symbol + rule class`); that is the fingerprint. A similarity pass only **suggests** ('possibly same as #12'); merges are logged and reversible. A closed-as-fixed item that recurs **reopens as a regression**. Occurrences count distinct runs or users."

6. **Medium: valid rate is gameable and noisy.** 1 of 2 = 0.5; one-click close gives no reason.
   **Fix (§4):** "Computed over 30 days, minimum 20 decided items. Close reasons: wrong, duplicate, not worth it, later. 'Later' and expiry are excluded."

7. **Medium: the owner cannot see or loosen it.** Throttles are silent; "only tighten" traps a too-tight default.
   **Fix (§6):** "The owner sets the base profile and may loosen it; teams and agents only tighten. A weekly digest panel shows per agent: raised, admitted, merged, closed by reason, valid rate, throttle state, with pause switches."

```yaml
spec:
  agentRequests:
    profile: solo   # or smb
    paused: []
    baseline: { enabled: true, surface: 5 }
    maxAdmittedPerDigest: 3  # smb: 10
    digest: weekly   # smb: daily
    maxPerAgentPerDay: 2     # smb: 5
    expireAfterDays: 14
    minValidRate: { floor: 0.5, minSample: 20, windowDays: 30 }
    loops: { maxDepth: 1, maxFixAttempts: 2, breakerMultiple: 3 }
    tainted: { autoMerge: false, factoryChange: false }
    security: { owners: [], severityFloor: high, onePerRun: true }
    triageOwner: lineA   # smb: codeOwners
```

**§7 answers:** solo triage is ours (Line A) for 30 days, then the founder's, 3 items weekly. SMB names a security owner before security raising is enabled.
