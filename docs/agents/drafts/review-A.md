# Review A — correctness and alignment (agents v0)

**Verdict:** roles and body rules are sound. Replay breaks or under-specifies four closed designs. Two blockers.

## Issues

1. **Blocker — replay cannot cover the maintenance lane.** Event-triggered runs have no approved brief (signals: "event triggers start from fixed event fields, not items"), yet dependency updates are the first named use. Replay also has no trigger for the `Policy.apps.triggers` gate. **Fix:** limit v0 replay to brief items, or store event fields and replay under the original trigger's gate.
2. **Blocker — replay publishing collides with signals 3 and agent requests.** The stamped key links a throwaway pull request to a live or completed tracker item. A `private` item (Ship only) gets a draft PR every repo reader sees. A replay run can still `raise`, using caps and the human queue, against "never enters the digest". **Fix:** refuse private items; remove `raise`; push a branch with no pull request where CI runs on push, else define tracker behaviour.
3. **Major — "Passed" is neither truth nor held-out.** The candidate writes its own tests, so green checks grade it on its own work (F-001 principle 1; S-165 item 2); the original's merged tests are never applied. `readers` mounts and in-flight items have no pinned commit, so the answer can be present. **Fix:** the service adds the merged original's test files as a fixed check; pin reader mounts; label self-tests "evidence".
4. **Major — contradicts adopted verdicts.** F-006 implication 5 and I-028: small clients have too few cases for a held-out set, so use shadow agreement. The draft gives Solo a 10-item set and a promote rule. I-020's verdict is a human-merged **Policy** change scored against managers' decisions, not runner choice. **Fix:** record the change in the decision log, or make the Solo score advisory; cite I-020 as analogy.
5. **Major — model upgrades bypass the draft's own promote rule.** The model map is deployment config (spec rule 10): "a person repoints the tier" is no pull request, carries no score table, has no `git revert`, and moves every runner on that tier at once. `ceilings.models` **intersects**, so a local `tier/<name>-next` fails if any pack policy sets that list. **Fix:** one fixed candidate tier listed in `core`; state how a map change is reviewed, recorded and rolled back.
6. **Major — surface undercounted.** Unlisted: the review-run invariant; exact-model pinning (security 6 covers provider and plan only, and says "queues", not "does not start"); per-run `pilot` (telemetry sets environment per deployment, yet the delta says "None"); the `factory/replay/**` namespace and `maxOpenPRs` exemption; the digest end-date line; three tier names; `core:score`; the bot writing `runners`. **Fix:** list each with its named use.
7. **Minor — `review` field.** It needs a reference-kind rule and a clearer name (`intake` is a Skill, this is an Agent). Security 1 lets a later run read only "its own branch"; the reviewer reads another run's diff. **Fix:** rename `reviewer`; add one clause to security 1.
8. **Minor — replay requester undefined** (identity 8, 9; `user.id`). A replay also copies the brief into a new run log, restarting the 30-day clock (signals, deletion). **Fix:** the requester is the person who replays; replay rows expire with the original.
9. **Minor — S-165 overread.** It is a digest whose papers were not read; "4 of 5 domains" concerns an LLM tuning a small model's harness. "Benchmarks do not transfer" is our inference. **Fix:** mark *(unverified)*.

## Values

| # | Test | Result |
|---|---|---|
| 1 | Surface counted, tied to named uses | **Fail** (6) |
| 2 | Own tool, same actions on every door | Pass |
| 3 | Vendor replaceable by configuration | Pass |
| 4 | Nothing written that a proven project provides | Pass |
| 5 | Holds if the agent is fooled | **Fail** (2, 3) |
| 6 | Finishes alone; widening needs a human merge | **Fail** (5) |
| 7 | Non-engineer, no local setup | Pass |
| 8 | Evidence from an executed run | Pass, weakened by 3 |
| 9 | Client holds and understands it | **Fail** (5) |
