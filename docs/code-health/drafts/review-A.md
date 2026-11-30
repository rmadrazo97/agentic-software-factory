# Code Health v0 — Review A (correctness and alignment)

Sources read: S-394 to S-407, S-031, S-141; spec, agents, agent requests, onboarding, signals, security, identity, context; delivery (draft).

## Issues

1. **Blocker — "red means no merge at any tier" is not an existing mechanism.** In the spec a failed `require` status only means full review (agents: `factory/verify`), so a person can still merge. A hard block needs forge branch protection, which the App cannot set (identity: no admin) and a gap-fix pull request cannot carry. The "holds with the factory off" column rests on an unlisted manual step. **Fix:** add "a person marks `code-health` required" to onboarding's level-3 checklist; state the fallback (not required: red means full review).

2. **Blocker — spike 1 is uncounted service behaviour and contradicts routing.** Agent requests routing 1 and 3 and signals: an accepted item runs under `request`, and the acceptor's level sets the lane. The draft has a `schedule`-only lane with `core:sre` taking slices of that item. Onboarding's `migrate` ("sample, tune, sweep, throttled by `maxOpenPRs`") defines no such binding, so "as `migrate` sweeps do" is unsupported. A schedule run without a bound item publishes nothing (signals 3). **Fix:** list "a schedule run binds to the lane's oldest open accepted item" in section 9 as a service rule and reconcile with "level sets the lane"; or run the campaign under `request` in the maintenance lane.

3. **Major — "one click" contradicts section 2.** Section 2 sends any baseline shrink or ignore-file edit to full review; sections 3 and 4 promise one click per pull request. Frozen-rule sweeps (ArchUnit store, dependency-cruiser file [S-399]) always touch the baseline. **Fix:** state per type which tier applies; one click only for file-less ratchets.

4. **Major — count ratchets cannot ratchet.** Knip `--max-issues` and a suppression ceiling live in the CI job, `.github/**`: the App has no `workflows` permission (identity), so no cleanup run can lower them. Between accept and "Done" the budget has slack and debt re-enters. **Fix:** compare head count with merge-base count ("may not rise"); no stored number.

5. **Major — value 5 over-claimed.** The full-review guard is one `areas` entry of explicit paths. A nested config (cascading linter config, a workspace `knip.json`, config inside `package.json`) or a baseline read from the pull-request head is outside it. **Fix:** the CI job passes the root config explicitly; the entry uses `**/` globs per tool; say the ratchet is fixed only where the base ref is the baseline.

6. **Major — heartbeat.** Delivery (draft, not in "Builds on") fixes eight numbers; this adds two. **Fix:** put both in the digest, or agree the set with delivery.

7. **Minor — citations.**
   - "90 days [S-401]": the number is agent requests' default; S-401 supports only the "not worth it" verdict.
   - "10 to 20% [S-401, S-406]": S-401 is Google's share of large-scale changes; S-406 says 25% of time (10/10/5).
   - "Skip the check or raise the limit [S-031, S-400]": only S-400; S-031 shows prompts do not stop decay.
   - Duplication row omits S-394: +7%, not significant, the weakest signal.
   - jscpd semantic mode is "local or via an API" [S-398]; "20 new lines" is Sonar's rule [S-397], not jscpd's.
   - Vulture at 100% covers only unused arguments and unreachable code [S-407].

8. **Minor — SMB "3 open, one per app".** `maxOpenPRs` is per lane; no field enforces per app. "Per type" counts (section 5): type is skill prose; the service counts per lane and path.

9. **Minor — expiry.** An undecided campaign item expires at 14 days unblocked (agent requests), so the scan re-raises it forever. Say so, or close it as "later".

Confirmed correct: level 3 opens `schedule`; hotspot areas; invariant numbering (signals 1, 3; security 1; context 4; identity 6); licences; one raise per run; evidence re-run.

## Values
| # | Test | Result |
|---|---|---|
| 1 | Surface counted | **Fail**: issues 2, 6 |
| 2 | Every door | Pass |
| 3 | Vendor by configuration | Pass |
| 4 | Borrowed parts | Pass |
| 5 | Holds if fooled | **Fail** until issues 1, 4, 5 |
| 6 | Finishes alone; human widens | Pass |
| 7 | Non-engineer | Pass, weakly: the reviewer edits an ignore file |
| 8 | Executed evidence | Pass |
| 9 | Client owns | Pass |
