# Attended lane v0: review C (real world and safety)

## Blockers

**1. Takeover runs sandbox output on a credentialed machine (value 5).**
- Scenario: an unattended run reads a poisoned ticket and commits a harness settings file, a hook or a `postinstall` script. The person runs `factory start <item>`; their agent loads the branch with full local rights, seat login and SSH keys.
- Fix: before opening, the launcher diffs the branch against base. If it touches security's "files agents load" list or the never-auto-merge list, it prints the files and stops; the person reviews on the forge first. A fixed check, no new list.

**2. "Holds the item" has no end, and `start` can kill anyone's run.**
- Scenario A: I start eight sessions and close the laptop. All eight show `working` for ever, block runs and skip fix-up.
- Scenario B: a colleague, or I in the wrong worktree, run `factory start` on an item mid-run. The service stops it; metered spend is lost.
- Fix: a hold starts at brief fetch and ends at handoff, merge, or 24 hours *(ours)* with no fetch, push or hook. Stopping a run needs the requester or accountable human, and a confirm. Both logged.

**3. An advisory cap fails value 8, and the tensions table says attention wins.**
- Scenario: ten engineers at the cap print-and-proceed. Thirty `session` pull requests land on the reviewers the client pays for by slot ($1,500 each); factory pull requests wait.
- Fix: never lock the tool; gate our own surface. Over the cap, the new pull request does not enter reviewers' "Needs you" until one clears, and fix-up and handoff to unattended are refused. Answers open questions 2 and 3.

## Major

**4. Overlap rows leak across read boundaries.** File names go on *both* rows, including private items and `security-update` branches. Fix: show names only if the viewer can read the other branch on the forge; otherwise "overlaps 1 private item".

**5. The state hook is activity monitoring.** Per-person, timestamped `working`/`needs input` is "objectively suitable to monitor" (shadowing, S-556). Fix: store current state and age only, no history, no export, never in the digest; reuse K6 (works-council agreement) instead of a new "privacy contact" rule.

**6. A user-scope hook fires in every repo,** including personal work and a contractor's other clients. Fix: it exits unless the launcher's item variable is set; it sends item key and code, nothing else.

**7. Fix-up pushes after approval.** Fix: any fix-up push dismisses approvals; the person who opted in counts as the prompter. Identity lets the App push to `factory/**` only: say where fix-up pushes.

**8. Fix-up burns budget on flaky CI.** Fix: no retry on the same failing check; count against the lane's existing budget; no new cap.

## Minor

**9.** Glob-overlap warnings (`src/**`) fire on every start and get ignored: warn only on a real merge-tree conflict, checked only against branches sharing a changed file.

**10.** `OTEL_RESOURCE_ATTRIBUTES`: append, never replace.

## Defaults per size

| | Solo | Startup | SMB |
|---|---|---|---|
| Cap | 2; name the reviewer | 3, gated as in 3 | 3, gated |
| Hold expiry | 24 h | 24 h | 8 h |
| State hook | Off | Off until each person opts in | Off until K6 is met |
| Overlap names | On | Forge-read only | Forge-read only |
| Fix-up | Off | Off; opt-in per pull request, CI only | The same; conflicts listed, person rebases |

Open question 6: list conflicts only in v1.
