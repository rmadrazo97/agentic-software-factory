# Code Health v0 — Review B (thinness)

**Verdict:** the ratchet half is thin and right. The cleanup half and the numbers add service behaviour and a skill that closed designs already cover. Smallest design that closes the item: **one CI job template, one `require` entry, one `areas` entry, prose in existing skills.** Spec delta: none (agreed). New invariants: none (agreed; section 8 is restatement).

## Issues

1. **Blocker (value 1): section 9 undercounts.** Not listed: spike 1 (a schedule run bound to an open accepted item), a service re-run of the finder on each pull request (agent requests re-runs evidence only at `raise`), two heartbeat numbers, three digest lines, a role-card rule for `implementer`, an onboarding rule for `autoMerge.apps`. Fix: count them, or cut as below.

2. **Major: `core:cleanup` duplicates `migrate` and `raise`.** Onboarding 8 already has `migrate`: sample, tune, sweep, throttled by `maxOpenPRs`; the draft says "as `migrate` sweeps do". Agents already place scans as "the `raise` skill on a `schedule` trigger". Fix: scan = `raise` with a finder list; sweep = `migrate` on the accepted item; cleanup specifics (text-match veto, one `CODEOWNERS` area, formatter last) become a reference file in `migrate`. Spike 1 goes away.

3. **Major: the `cleanup` lane does not bound the sweep.** Agent requests routing 3–4: the accepting human's level sets the lane, and the work counts against that lane's budget. So `maxOpenPRs: 1` on a schedule lane limits scans only. Fix: drop the lane entry; `migrate`'s throttle is the slot. "Pause" becomes closing the item.

4. **Major: section 2 contradicts section 4.** A cleanup that shrinks a committed baseline is full review, yet each cleanup pull request is "one click". Fix: sweeps never touch baselines. Prefer ratchets computed against the base ref (the draft's own jscpd and changed-code examples); the person tightens at "Done", which step 4 already says. Then delete the "also when a cleanup shrinks" clause.

5. **Major: section 5 adds numbers that exist, and spike 2.** [Delivery](../../delivery/README.md) fixes the heartbeat at eight; this makes ten. Ratchet trips are context's "failed checks by name"; threshold changes are context's per-path merge counts; revert rate is heartbeat 3. "Debt left" needs the service to parse a CI summary (CI output is data, value 5). Fix: no heartbeat line; one digest pointer to the existing counts; debt left stays in the client's tool, linked. Spike 2 cut.

6. **Major: SMB "up to 3 open, one per app" is not expressible.** `maxOpenPRs` is per lane; per-app needs a field. Fix: one number for all sizes, or drop "one per app".

7. **Minor: five signals is a menu (value 1: defaults, not options).** Default job: linter complexity, duplication, suppression count where the linter reports it (else omit; we write no counter, value 4). Architecture and dead code become onboarding gap proposals when the client has the tool.

8. **Minor: section 6 is not design.** OpenRewrite and Piranha appear nowhere else. Keep one line ("names no recipe; licences go through compliance's CI licence job"); the Moderne read is an owner question.

9. **Minor: section 2 is five-sixths pointers.** Only the `areas` row is new. Keep that row; link the rest. Say once that `code-health` is both a forge required status (people) and in `require` (factory), and that the `require` line lives in the local policy onboarding proposes, not in `core`, or every client without the job drops to full review.

10. **Minor: schedule cadence.** "The spec has no place for it" reads as a hidden delta. State it is deployment config, as for `core:context-review`.

## Result after cuts
Skills 1 → 0 (one reference file); lane entries 1 → 0; new service behaviours 3 → 0; heartbeat lines 2 → 0; digest lines 3 → 1. Onboarding still proposes the job, the `areas` entry and the `require` line.
