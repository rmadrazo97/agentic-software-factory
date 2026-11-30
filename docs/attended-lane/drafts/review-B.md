# Attended lane v0 — Review B (thinness)

**Verdict:** the core is thin and right. About half the surface around it is not needed. Target: **spec delta none, no brief change, no hook, no new status.**

## Issues

1. **Blocker — value 1: the surface count is short and names no use.** The summary counts 7 items. Uncounted: four ask moves, a per-pull-request opt-in flag, an attempt constant, a `factory/mergeable` status that starts runs, a run-stop inside `factory start`, a one-writer rule, a pushed `failed`, two launcher variables, a second meaning for `maxOpenPRs`. No item is tied to a client. **Fix:** one table: item, named use, new or restated. Cut what has no use (2 to 7).

2. **Major — cut the fix-up.** Vendors ship it [S-582, S-591]. It needs a flag, a constant, a new status as trigger *(spike)*, and moves a person's seat work onto the metered budget. It also leans on lane B's `ci-failure` work-item question, still open (operating model, Open 1). **Fix:** move it to "client's own tools". Questions 5 and 6 go.

3. **Major — cut the state hook.** One harness only *(spike)*, a new write call, a privacy row; the vendor's own view already shows the question, which never leaves the machine anyway. The list is pulled, so `working` until push costs nothing. **Fix:** states come from run state and the forge only. Question 4: no.

4. **Major — one conflict mechanism, not two, and no service git.** `merge-tree` per push against every open branch gives the service a checkout and a quadratic job. The forge already reports base conflicts. **Fix:** show overlapping changed-file names between open pull requests for the app, from the file lists the service already reads for merge tiers. Leave Clash as the local option. Drop `factory/mergeable`.

5. **Major — no brief change.** "Done when" duplicates the accepted acceptance criteria (operating model, Triage and Plan). "Allowed paths" adds a field, an accept-screen change (security 5) and a tier check, for a mode where the person steers live; `areas[].paths` and merge tiers already raise by path. **Fix:** cut both; the start skill tells the person to plan first. Reopen on a named need.

6. **Major — spec delta to none.** The sentence gives `maxOpenPRs` two meanings (queue per lane; warn per person), blurs the paid slot (decision 42) and does not cover "reviews others await". The launcher is "not a service action or manifest field" (model access). **Fix:** the cap is a kit default of 3 printed by `factory start` from the list's count. One default; drop the size table.

7. **Minor — telemetry section to two lines.** `session.id` is already the item key. `TRACEPARENT` is a spike for a setting we never switch on. **Fix:** keep the resource attribute at most; cut `TRACEPARENT`.

8. **Minor — pointers, not restatements:** "One production line", the unattended ask format, actors §6 privacy. The four ask moves are new actions on a closed design: cut.

9. **Minor — the wrap-up skill** is a paragraph in the start skill.

## Invariants

| Rule | Status |
|---|---|
| No item, no start; same gates; prompter never sole approver | Restated (signals 1, F-003) |
| Brief as tool result; export allow-list | Restated (model access, telemetry 2) |
| **One writer per item branch; `factory start` cancels the item's run** | **New. The only one needed.** Say what ends a person's hold (their next request) |

## What remains
Rename; own `session` pull requests on "Needs you" with forge states; advisory cap in the launcher; file-name overlap; branch handoff with one writer. Open questions left: 1, 2, 3.
