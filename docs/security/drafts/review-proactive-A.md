# Review A (correctness) — proactive defence amendment v0

Source claims hold except issue 8. The three "checks before merge": issues 1, 2, 5.

**1. Blocker — the changed file cannot reach the run without service code (check 1: no).** Identity step 6 gives a run "CI results and review comments… through a service tool", for its own pull request only. Nothing reads an artifact of a default-branch workflow, and runtime forbids mounts ("Files move only by `putFiles`"). Fetching needs App `actions: read`, and the service unpacks an attacker-written archive. **Fix:** count one service change in the summary: fetch one named file by sensor run ID, size-capped, never unpacked further, passed by `putFiles`. Replace "mounted".

**2. Blocker — an `alert` run has no stated work item, so it publishes nothing (check 2).** The agents line is from replay's decision table: it limits the *replay set*, and `sre` already "delivers fixes for alerts". No conflict. The real one: signals 3, "a run with no work item publishes nothing", and signals line 23, events "start from fixed event fields, not items". **Fix:** one member-created standing item per app, made at install; its key is a fixed field. Record it in signals.

**3. Blocker — "updates the one open baseline pull request" breaks invariant 1 and identity 6.** The service publishes only to the run's own branch and pull request; a later run would write to an earlier run's. **Fix:** each benign run opens its own pull request under the lane's `maxOpenPRs`; the sensor dedupes on (script, new hash), or it re-alerts every 10 minutes until a person merges. Alternative: the sensor, not the agent, owns the baseline pull request.

**4. Major — a tool-holding run reads attacker text before any accept.** Rule of Two bullet 2 says "Triage is the only reader of raw text before accept"; signals 23 passes on no text attached to an event. **Fix:** amend bullet 2 and signals 23 to name the exception (event data, as data).

**5. Major — wrong policy field (check 3).** `mergeTiers.autoMerge.paths` lists what *may* auto-merge and intersects; `approveMerge` has no `paths`. There is no "reviewed tier". **Fix:** `areas: [{paths: ["script-monitor/**"], maxTier: full-review}]` (union, most reviewed).

**6. Major — uncounted surface.** Besides issue 1: telemetry fixes "three `ERROR` cases" (decision: three pages, for fatigue), so a fourth page reopens it, with no event row; the invariant 3 clause must also enter factory-as-code line 122 ("this line is the norm"). **Fix:** list all three; word the clause by trigger ("runs started by `alert`"), as the dependency rule is.

**7. Minor — lesson file.** Context puts the lesson in "the narrowest `AGENTS.md`"; `context/script-triage.md` adds a file to its table. **Fix:** `script-monitor/AGENTS.md`.

**8. Minor — sources.** S-512: "at least 178", skimmers *and* exploit kits. S-515: 46% against 17% unaided, on synthetic cases, partial read: mark *(unverified)*, as S-513. S-514 requires weekly; "10 minutes" is S-510's, not ours.

**9. Minor — redundant pointer.** Model-access already refuses every lane on route `seat`. Cut.

## Values
| # | Test | Result |
|---|---|---|
| 1 | Surface counted | **Fail** (1, 6) |
| 2 | Own tool | Pass |
| 3 | Swap by configuration | Pass |
| 4 | Borrowed | Pass |
| 5 | Holds if fooled | Pass once 3 and 4 are fixed; residual stated |
| 6 | Finishes alone | **Fail** until 2: the run cannot publish |
| 7 | Non-engineer | Pass |
| 8 | Evidence | Pass |
| 9 | Client keeps it | Pass |
