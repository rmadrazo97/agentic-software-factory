# Review A — correctness and alignment (operator-model v0)

Source claims check out; the problems are against the closed designs.

## Issues

1. **Blocker: "no standing access" is false on Line A.** Vision constraint 2 runs Line A "on our infrastructure". Our cloud organisation's admin reaches every client VM with no grant and no `operator.access`, so the values-5 answer ("one client for 60 minutes") and values-3 answer ("the client's cloud's own") do not hold. *Fix:* one cloud account or project per client [S-457, S-458], root sealed, hardware MFA [S-460]; name the root holder as the Solo honest limit.

2. **Blocker: operator merge is standing write access.** Update PRs touch `.factory/**`, always-human (spec). An operator merges only as a member of a team in the client's `levels.ship` or `CODEOWNERS`: permanent, and granted by a client-merged Policy change, not by "the contract" (same error in Roles). At Solo on Line A one person tags a pack and merges it everywhere, so "nothing reaches all at once" fails. *Fix:* name the grant as a `levels` entry; exclude it from "none standing"; at Solo the client merges (security line 70).

3. **Major: `operator.access` has no writer.** The service emits events; it cannot see a cloud role or SSH session. S-457's `factory` action is a door action, contradicting "New surface: none". *Fix:* count one action, or have a login hook on the host write it; add to spike 2.

4. **Major: "days since the last drill" has no existing event.** The date lives in our fleet list. *Fix:* the digest shows the last factory-scope `kill_switch` (scope, actor ID exist). Also define "release": identity defines only the pull, which kills live runs.

5. **Major: emergency key and "Leaving" assume the client owns the host and the GitHub App.** Security owner question 1 (who contracts for the keys) is open, and the Line A VM is ours. *Fix:* on Line A the drill restores the nightly dump (runtime) onto a client-owned host with the pack mirror; flag the App as depending on that question.

6. **Major: who opens release PRs is unstated.** A central bot reading the fleet list needs write access to every client repo: a shared key, against item 1 and security line 61. *Fix:* each client's own service opens the PR; the ring is a delay in deployment config.

7. **Major: bypass is narrower than security.** Security line 68 lets security updates skip the 7-day age with human review. Here only active attack does, so a critical fix reaches ring 2 on day 10 to 12, against the 14-day `patch.stale`; "restart" is unbounded. *Fix:* security releases skip the age and keep a one-day ring 0.

8. **Minor: ring 1 gate is unobservable off Line A** (telemetry line 115).

9. **Minor: the second-person rule contradicts its Solo default** ("signs any write access" vs digest afterwards). Add "where one exists".

10. **Minor:** S-459 is unused; S-003/S-004 do not support the client/core split (S-450 does). Vision counts "clients per operator". A4 sells triage and RCA, so the 3 a.m. "existing provider" may be us: owner question 2 blocks.

## Values

| # | Test | Result |
|---|---|---|
| 1 | Surface counted | **Fail** (3, 4) |
| 2 | Doors | Pass |
| 3 | Seams | Pass after 1 |
| 4 | Borrow | Pass |
| 5 | Safe by structure | **Fail** (1, 2, 6) |
| 6 | Autonomy in bounds | Pass |
| 7 | Everyone builds | Pass |
| 8 | Evidence | Pass after 4 |
| 9 | Client owns | **Fail** on Line A (5) |
