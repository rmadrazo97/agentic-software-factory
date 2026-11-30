# Review B — thinness

**Verdict: revise.** The draft adds a four-field Policy block, a kind taxonomy, a valid-rate throttle and a second audit log. The service needs **four rules and one field**; the rest is a `raise` skill plus the F-008 triage skill. ADR-0003 sets the line: agents in people's own tools may not load our skills, so only what must hold *without* the skill is service behaviour.

**Service must enforce:** daily cap, raiser identity, exact-key dedupe, no chains, privacy flag. **Skill:** everything that needs judgement.

## Cuts

1. **High — §6 config block.** Three of four fields are not read by the service or duplicate a rule. Replace §6 with:
   > One field, in `Policy.ceilings`: `maxRaisedPerDay` (per agent; default 5). It merges by the existing `ceilings.max*` **min** rule. It is a run-time gate: the service refuses the raise. To stop an agent raising at all, remove the `raise` tool from its `tools`.

2. **High — `minValidRate` and the throttle (§4).** A computed ratio with a state change is a process. The cap already bounds noise. Replace with:
   > The digest shows each agent's accepted/raised count. A person lowers the cap or removes the tool by PR.

3. **High — admission test (§2).** "Actionable", "impact" and "evidence" are judgement; the service cannot check them, and presence-checks would mean new required fields. Replace §2 with:
   > **Service (fixed):** under the cap; `dedupeKey` matches no open item and no item rejected in the last 90 days. **`raise` skill (before calling):** says what to change, who is affected, and attaches a reproduction, failing test or trace; otherwise ends with "nothing found". **Triage skill (F-008):** rejects what still fails.

4. **Medium — `signalThreshold` and "per signal source" (§2.5, §4).** These govern when an `alert` run *starts*, not what an agent raises; `Policy.apps.triggers` and the monitor's own alert rule cover it. Delete both.

5. **Medium — fingerprinting (§3).** The service should not know error signatures or rule IDs. Replace §3 with:
   > The raise action takes an opaque `dedupeKey`. On an exact match the service adds an occurrence instead of a new item. How the key is built (error signature, rule ID + location, dependency + version), batching one item per run, and merging near-duplicates are in the `raise` and triage skills. Skills may merge, never split.

6. **Medium — kind table and `privateKinds` (§1).** Kinds are routing prose (the review already deleted the `Intake` kind for this reason). The kind is self-declared, so a list cannot protect anything. Keep the table as skill content; replace the security row's mechanism with:
   > A raise may set `private: true`; only a human can clear it. Private items are visible to Ship-level members only and never appear in public channels. Factory changes need no rule here: `.factory/**` is already always-human.

7. **Medium — audit log and spot check (§2).** Items the skill drops never reach the service; the run log already records them. Delete the sentence.

8. **Low — `raisedBy` (§5.1).** Keep, but:
   > `raisedBy` is stamped by the service from the run's credential, never supplied by the caller.

9. **Low — no chains (§4).** State as an invariant, like "lanes never approve their own gates":
   > Service invariant, not a field: an agent-raised item starts no run until a human accepts it.

10. **Low — §5.2, 5.3 ranking, 5.5.** On-call routing is the triage skill's route; ranking is the digest skill; auto-close is the fix PR's closing link. Reduce §5 to:
    > Admitted items enter F-008 triage like any request, then follow the existing assignee (I-008) and shipping-tier (F-006) rules. Nothing else is new.

## Result
New surface: one action (`raise`, with `dedupeKey`, `private`), one ceiling, two invariants, one skill. Open question 2 shrinks to "is 5 the right default?".
