# Whole-release review fixes, agent S: the default-install invariant (S-M5)

Base: `claude/upbeat-clarke-9lexc9` at 417d0e8. Finding S-M5: default-install behaviour changed
without a switch.

## 1. AU-12 conflict fix behind a switch

**Was.** `review/poller.ts` sent every run whose pull request had `mergeable: false` to
`conflictPhase`, an unattended fix step that pushes a merge commit, with no switch.

**Now.** New policy field `spec.conflictSteps` (integer 0 to 5, a local policy only). The poller
calls `conflictPhase` only when `conflictFixOn(policy)`: `conflictSteps` set, or `fixSteps` set, or
`autopilot` on (the effective policy carries `autopilot` only then). The budget is
`conflictSteps ?? CONFLICT_STEPS_DEFAULT` (1). With none of the three, a conflicting pull request
goes on exactly as before AU-12: CI wait, verify, review wait, and the owner's approval is refused
`not-mergeable` until a person merges the base and pushes.

- Spec, as `fixSteps`: schema + generated type; `combine.ts` `CombinedPolicy.conflictSteps`;
  `combine/table.ts` min between local policies, a pack's value dropped under the floor;
  `effective.ts` set only when a local policy sets it; `subset.ts` refuses it in a pack policy;
  `subset-table.ts` row `enforced`; `explain/policy-rows.ts` row. API types: `PolicySpec`,
  `EffectiveConfig.policy`.
- `review/conflict.ts`: `conflictFixOn`, `conflictBudget`; the header says why.
- Calls made: `conflictSteps: 0` turns the switch on with no step (straight to `conflict.needs_you`,
  `why: budget`), so an owner can get "needs you: conflict" without unattended merges. Max 5, as
  `fixSteps`. The autopilot preset (`api/src/autopilot.ts`, not mine) is not changed: the gate reads
  `policy.autopilot` instead of having the preset write `conflictSteps`, so `factory explain` does not
  list it among the expanded settings. Guide 07 says autopilot turns it on.
- `intake/needs-you.ts` still reads each open run's log for a conflict row (AU-12); with the switch
  off there is never one, so the answer is unchanged. Not mine; left.

**Tests.** `review/conflict.test.ts`: the existing six tests now set `conflictSteps: 1` in
`beforeEach` (they ran with no switch before; expectations unchanged), and the "budget is one by
default" test switches on by `fixSteps` alone. New: `conflictFixOn`/`conflictBudget`; no switch
(no step, no row, verify runs, approval refused `not-mergeable`, needs-you row without `needs`);
the autopilot alone; `conflictSteps` 0 and 2. `spec/src/autonomy.test.ts`: absent stays absent,
carried, schema refusals, pack refused and dropped, `enforced` row, combine min, explain row.

## 2. AU-6 stays always on (decision)

Kept: it only makes a merge stricter. Checked that it cannot block a default install's manual
merge: `judgeHead` catches any diff read failure (`data-unavailable`, full review), and `tryMerge`
on the owner's approval never reads the tier. New test in `review/autonomy.test.ts`: a flagged head
(tier full review) merges on the owner's approval with no switch. Documented as a deliberate
always-on change in plan-autonomy (AU-6 row, §4 line 8, §5 decision 90, §6) and guide 07 (AU-6).

## 3. Always-on changes a default install sees (release notes)

Release-notes paragraph:

> **Default install.** With no autonomy switch set, nothing runs, accepts or merges that did not
> before. What does change: the check-weakening guard (AU-6) is always on. A pull request that pins
> a toolchain, edits CI, lint or test config, adds a suppression, deletes or shrinks a test, or
> changes files outside the app is listed for full review and named in the review brief; you
> still merge it as before. The agents' instructions now lead with the answer and say never to
> weaken a check, and fix steps carry one line on resolving conflicts (used only when conflict
> fixes are on). CLI commands print a one-line verdict and a short summary first (`--detail`, `-v`
> or `ASF_DETAIL=1` for the full output; `--json` unchanged). Four API outputs gained optional
> fields and new enum values (`needsYou`, `status`, `getStepInput`, `digest`); no input changed,
> and of the new values only the tier reason `check-weakening` appears without a switch. Conflict
> fixes (AU-12) now need a switch: `conflictSteps`, `fixSteps` or `autopilot`. In local mode, the
> daily run cap defaults to 1000 when `service.yaml` sets none (AU-11; was 10).

The full served-schema list is in the header of `core/e2e/src/x1-default-install.test.ts`,
checked by diffing every served action's JSON schema at 2fad332 and at this branch (inputs and MCP
tool schemas byte-equal; `needsYou`, `status`, `getStepInput`, `digest` outputs grew).

Hideable cheaply without changing behaviour? No. A served schema is one per build, not per config,
so hiding a value from a default install means a config-dependent schema or moving the data out of
the served schema (for example `FixInput.conflict` into a kit file like AU-9's `source-commit`, or
dropping `needs: 'conflict'` for the status event). Each changes behaviour for switched-on installs
and lives in other agents' files. Not done.

Other always-on changes found outside X-1's scope (from code; for the lead's release notes, not
changed here):
- AU-11: local mode's daily run cap defaults to `LOCAL_DAILY_RUN_CAP` 1000 when `service.yaml` has
  none (was a schema default of 10; an older setup's own unmarked `dailyRunCap: 10` is dropped by
  setup). A loosening with no switch, owner-requested in the plan row.
- AU-9: `checkWorkflow` accepts `runs-on: ${{ matrix.<key> }}` when every value is a literal
  hosted label (before: refused). AU-8 (#29): validate accepts onboarding's local skill drafts.
- AU-7: the PoC VM installs Node 24 by default.

## Gate

- `pnpm run check`: passes.
- Targeted (dev-pg): `review/conflict`, `review/autonomy`, `review/poller`: 70 pass; `packages/spec`: 854 pass.
- Full suite (dev-pg, `--maxWorkers=3`): 11,263 passed, 41 skipped, 1 failed: the known X-1
  schema snapshot (`each served action's input and output schema`). No snapshot touched.

## Guide 08 text for the lead (not my file)

- §2, after the autopilot paragraph: "A pull request that conflicts with its base gets one
  conflict fix step (the base merged in, the conflicts resolved, a merge commit pushed) before it
  needs you."
- §2 fine-tuning block, after `fixSteps`: `conflictSteps: 1   # a PR that conflicts with its base: 1 unattended merge-and-resolve step, then needs you (0: straight to you)`
- §4: "The check-weakening flag is on even with no switch: a flagged PR is full review, and you can
  still merge it yourself. With no `autopilot`, `fixSteps` or `conflictSteps`, a conflicting PR
  waits for you."
