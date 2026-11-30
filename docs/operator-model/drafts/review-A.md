# Review A — correctness and alignment (operator-model v0)

Sources S-450 to S-463 support the claims attributed to them (eight on rotation, 90-day drill, change lock, restart on patch, capacity unit). The problems are against the closed designs.

## Issues

1. **Blocker: "no standing access" is false on Line A.** Vision constraint 2 runs Line A "on our infrastructure". Whoever administers our cloud organisation reaches every client VM with no grant and no `operator.access`. The values-5 answer ("one phished operator reaches one client for 60 minutes") and values-3 answer ("the client's cloud's own") do not hold. *Fix:* one cloud account or project per client [S-457, S-458], organisation root sealed, hardware MFA [S-460]; record the root holder as the honest limit at Solo.

2. **Blocker: operator merge is standing write access.** Update PRs touch `.factory/**`, an always-human path (spec). An operator can merge only as a member of a host team in the client's `levels.ship` or `CODEOWNERS`. That membership is permanent, not a 60-minute grant, and comes from a client-merged Policy change, not "the contract" (also wrong in Roles: "the contract gives one of us the Ship level"). At Solo on Line A one person tags a pack and merges it everywhere: "nothing reaches all at once" fails. *Fix:* say the grant is a client-merged `levels` entry; exclude forge membership from "none standing"; at Solo the client merges pack and image PRs (security line 70), operator merge needs a second person.

3. **Major: `operator.access` has no writer.** Security says the service emits it; a cloud role or SSH session is invisible to the service. S-457 proposed a `factory` action, which is a door action and contradicts "New surface: none". *Fix:* either count one action, or state the event is written by the access path (forced command or login hook on the host) and add it to spike 2. Until then values 1 and 5 are unproven.

4. **Major: "days since the last drill" comes from no existing event.** The drill date lives in our fleet list; an emergency-key login is not "one of us". *Fix:* the digest shows the last factory-scope `kill_switch` (scope, actor ID exist); drop the second line. Also define "release" of the kill switch: identity defines only the pull (stop proxy, revoke tokens), which kills live runs.

5. **Major: emergency key and "Leaving" assume the client owns the host and the GitHub App.** Security owner question 1 (who contracts for the keys) is still open, and on Line A the VM is ours. Values 9 "Pass" is premature. *Fix:* on Line A the drill is a restore of the nightly dump (runtime) onto a client-owned host, with the pack mirror; make the App client-registered or flag it as dependent on that question.

6. **Major: who opens release PRs is unstated.** A central bot reading the fleet list needs write access to every client repo: a shared key, contradicting item 1 and security line 61. *Fix:* each client's own service opens the PR; the ring is a delay in deployment config; the fleet list only records.

7. **Major: bypass is narrower than security.** Security line 68: security updates bypass the 7-day age with human review. The draft allows bypass only under active attack, so a critical fix reaches ring 2 on day 10 to 12, against a 14-day `patch.stale`, and "restart" has no bound. *Fix:* security releases skip the age, keep a one-day ring 0; active attack skips rings.

8. **Minor: ring 1 gate unobservable off Line A.** We are Viewers only on Line A (telemetry line 115). Say ring 1 clients grant Viewer or send the digest.

9. **Minor: second-person rule contradicts its Solo default** ("signs any write access" vs digest afterwards). Add "where one exists".

10. **Minor:** S-459 is in the cited range but unused; S-003/S-004 do not support the client/core split (S-450 does). Vision counts "clients per operator"; note the unit change. A4 sells triage and RCA, so "the client or its existing provider" at 3 a.m. may be us: keep owner question 2 as blocking.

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
