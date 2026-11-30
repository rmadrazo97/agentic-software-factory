# Attended lane v0 — Review A (correctness and alignment)

Verdict: **not ready.** Three blockers.

## Blockers

1. **Fix-up rests on an open decision.** It is "an ordinary run on the existing `ci-failure` trigger". Operating model §3 B: that trigger starts from fixed event fields, not an item, and a run with no item publishes nothing (signals 3). How CI-failure runs get an item is O1, open. Also unsaid: Policy must allow `ci-failure` on the app; at 80% budget these runs queue (cost). **Fix:** say the item is the pull request's stamped key, name the Policy and budget conditions, and make fix-up conditional on O1, or cut it from v0.

2. **"No new action" and "spec delta: one sentence" are false.** Spec line 175 and model access (values row 2) say `factory start` adds no service action. The draft adds: stop the item's run, a "hold" that blocks run pushes, a state-code post, a per-pull-request opt-in, and a `factory/mergeable` status write (not "read-only"). Hold has no start, end or authoriser; who may stop another requester's run is unsaid. **Fix:** count each as a service action on every door; define hold (start: brief fetch; end: push or expiry) and who may stop; amend line 175.

3. **Harness telemetry breaks two closed rules.** Telemetry: one run is one trace, its ID derived from the run ID. An attended session has no run, so "the item's trace" does not exist. S-592: harness records carry `user.email`, account IDs, cost and active time. Joined on the item key, that is per-person numbers (actors §6) and an email (telemetry invariant 2); "allow-listed fields only" is untrue for it. **Fix:** drop `TRACEPARENT`; append the resource attribute, never overwrite; say harness export is outside the allow-list and goes to a separate project.

## Major

4. **Spec sentence ≠ the count.** `maxOpenPRs` "counts per person", but the draft also counts reviews awaited from the person. Make that term display-only, or change the sentence.
5. **"Never its only approver (F-003)"** is a finding, not a closed rule: no design enforces it, and at Solo one person is requester and reviewer (operating model §4). Cite as intent or drop.
6. **Conflict output leaks.** File names go on both items' rows, across every known branch. Actors §6 filters by forge read rights; private items show as a count. **Fix:** names only where the viewer can read the other branch; else a count.
7. **Mode switch and slots.** Attended → unattended: does the pull request now take a review slot (decision 42, P1)? Unsaid.
8. **Cap unit.** S-565 and S-571 measure concurrent sessions; the cap counts unreviewed pull requests. Drop the citations.

## Minor

9. "No conversation moves [S-591, S-593]": S-591's teleport moves the conversation. The sources support only "git carries the code".
10. S-600: read the exit status, not an empty file list; git version unverified (partial read). Add to the spike.
11. State codes and the who-started record: say they follow decision 27.

## Values

| # | Test | Result |
|---|---|---|
| 1 | Surface counted | **Fail** (issue 2) |
| 2 | Every door, same actions | **Fail** until stop, hold and opt-in are door actions |
| 3 | Vendor by configuration | Pass; one hook adapter, others *(spike)* |
| 4 | Borrowed | Pass |
| 5 | Holds if fooled | Pass once hold is defined |
| 6 | Autonomy in bounds | Pass: fix-up capped, never merges |
| 7 | Non-engineer | Pass: list on every door |
| 8 | Evidence | Pass: `failed` links the log |
| 9 | Client owns | Pass |
