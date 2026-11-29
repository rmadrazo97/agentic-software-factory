# Review A: correctness and consistency

**Verdict: revise before adoption.** The shape matches Q25 evidence. Two contradictions with the spec (1, 2), one no-op control (3) and several unconnected steps must be fixed first.

1. **High. `agentRequests` breaks the combine table.** §6 says everything combines by `min`. For `minValidRate` and `signalThreshold.occurrences`, `min` picks the *looser* value; the spec says no field uses max. `privateKinds` needs union. **Fix:** rename to `maxRejectRate: 0.5` (**min**); drop `signalThreshold` from Policy and make it an Agent setting, or add an explicit spec row "`agentRequests.signalThreshold.occurrences`: **highest**" (precedent: `maxTier` takes "most reviewed"). Add rows: `agentRequests.max*` **min**, `privateKinds` **union**. Add the missing `maxPerRun`, `maxPerMonitorPerDay`, `maxOpenAgentRequests`, `wontFixDays`. State: "read from the control repo's protected default branch at raise time".

2. **High. Factory changes can reach merge tiers.** §5.4 sends all accepted items through F-006 tiers; the spec makes `.factory/**` always-human and F-001 principle 1 says propose only. **Fix:** add to §5.4: "Factory-change items are always full review; never auto-merge or approve-merge; agents never write under `.factory/`."

3. **High. The throttle does nothing.** §4 throttles to "proposals in the digest only", but §5.3 already sends everything to the digest. Valid rate has no window, sample size or denominator. **Fix:** "Valid rate = accepted ÷ human-decided, over the last 20 decisions, minimum 10; items failing admission and merged repeats are not counted. Below the floor: 1 raise per day, listed as one summary line in the digest, until the rate recovers."

4. **High. "Nothing found" and fingerprints have no enforcer.** **Fix (per S-282):** add §2 lead-in: "Agents have no tracker write access. A run ends with one typed output, `raise` or `nothing-found`; a run with neither fails. The service, not the agent, computes the fingerprint, runs the admission test, sets `raisedBy` and creates the item." Storage: fingerprint and occurrence count on the tracker item (F-003: tracker is the single state); rejected items in the service's trace store, not `.factory/` (spec: agents write no state there); name a retention period.

5. **Medium. Requester level is undefined.** F-008 sets the shipping lane from the requester's level (F-005); an agent has none. **Fix:** "The human who accepts becomes the requester and assignee; before that the item starts no run." Also state that items enter under the `request` trigger and are subject to `Policy.apps.<name>.triggers`.

6. **Medium. Evidence test contradicts §0 and fits only bugs.** "A fix with a test" means the agent acted. Dead code or a factory change has no reproduction or errors per day. **Fix:** make checks 3–4 per kind (bug: reproduction or trace; security: reproduction, private; improvement: measured cost plus affected paths; factory change: traces plus shadow result). Replace "a fix with a test" with "a proposed patch attached, not applied".

7. **Medium. Dependency updates are double-routed.** They already have the `dependency-update` trigger [S-126]. **Fix:** remove from §1 Improvement examples and delete the auto-merge clause in §5.4.

8. **Medium. Misread citations.**
   - §4 `[S-286]`: curl found reputation penalties **weak** (free new accounts). Cite as "works here because agent identities are fixed, unlike S-286". `[S-279]` shows acceptance analytics, not throttling; say "tracked [S-279]; throttle is our design".
   - §2 `[S-290]`: shows filters drop 12–25% of real bugs; reword "because filters lose real findings [S-290], a sample is spot-checked".
   - §2.1 "90 days": S-282 says "recently closed"; S-284 has no window. Mark "our default".
   - §1 Security `[S-280]` does not support "never public"; keep S-286.

9. **Medium. Digest is unbounded.** F-001 principle 11 caps digests at 3 issues; F-003 I-010 makes review budget the WIP limit. **Fix §5.3:** "at most 3 agent-raised items per digest; the rest wait, ranked; accepted items count against the review budget."

10. **Low. Private items leak via digest and audit log.** **Fix:** "Security items show as a count in the digest; secret values are never copied into items or logs."

11. **Low.** Fingerprint scheme changes should be versioned and apply only to new findings [S-289]. Header lists S-004, S-013, S-019, S-022 but the body never cites them: cite or remove.
