# AU-8: skills in tiers (#14), validate accepts onboarding's skill drafts (#29)

Agent D2, 2026-12-05. Plan: `docs/poc/plan-autonomy.md` AU-8. No migration (none needed).

## What is built
- **Switch** `apps.<app>.skills` in `.factory/factory.yaml` (schema `factory.schema.json` `$defs.app.skills`,
  `$comment: AU-8`; generated type regenerated). A list of refs: a bare name is the local skill
  `.factory/skills/<name>/SKILL.md`; `core:<name>` is a skill of the pinned core pack (declared in
  `spec.packs`, so locked and under `packs.allow`). Absent or `[]`: nothing changes, `EffectiveConfig.apps.<app>`
  has no `skills` key (X-1).
- **One rule for validate and the service (#29).** The blanket refusal of local skill folders in
  `spec/src/subset.ts` is gone. `spec/src/app-skills.ts` `checkAppSkills`: a *listed* skill is read and checked;
  an *unlisted* folder is accepted and gets a notice `skill-not-loaded` (with "listed, it would be refused: …" if
  malformed); a listed one gets `skill-loaded … for app X (steps …)`. The service reads exactly the listed skills'
  `SKILL.md` at the applied commit (`service/src/skills/read.ts`, `localSkillPaths` from `@asf/spec`), so it never
  sees an unlisted folder: both paths see the same files and give the same verdict (tested).
- **Checks (refusals, each named):** `app-skill.missing` (no file), `app-skill.form` (frontmatter not exactly
  `name` + `description`, name not the folder's, no body, not UTF-8, a control char incl. CR, hidden text incl. an
  HTML comment, > 16 KiB), `app-skill.size` (> 48 KiB local text per app), `app-skill.count` (> 8),
  `app-skill.pack` (alias other than `core`; core not in `spec.packs`; a core skill not in
  `ATTACHABLE_CORE_SKILLS` = verify, interview, spec, migrate, review). Excluded on purpose: `core:raise` (its text
  rides only with the raise tool, V5-10), `core:triage`/`onboard`/`answer`/`context-review`, any add-on pack
  (`security:*` stays alert/schedule-only, VS-6). A core pack outside `packs.allow` is refused by the existing
  `resolve.pack-not-allowed`.
- **Effective config:** `EffectiveConfig.apps.<app>.skills?: EffectiveAppSkill[]` (api `app-skills.ts`): local
  entries carry path and body (read at the commit); pack entries carry alias and name.
- **Text reaches the step:** `service/src/run/executor.ts` (fenced AU-8) appends
  `withAppSkills(kit, app, skillsFor(config, run.app, kind, lockedPack))` for spec, build, fix, verify (and
  `review`) after the kit and before the raise skill; only the run's own app; a core skill the locked pack does
  not ship refuses the start `preflight: app-skill` (fail closed). A step whose kit already carries a core skill
  does not get it twice (verify/core:verify, spec/core:interview+spec, review/core:review). Not triage, onboard,
  scan, ask, run-less session reviews.
- **Explain:** rows `apps.<app>.skills.<step>` (refs per step kind) in both `buildRows` and `flattenEffective`.
- **Apply/verify reads:** `apply.ts` reads listed skills only for a new head commit (mirror `cat-file`, same
  commit) and on restore; `review/verify.ts` `policyAt` uses the same reader (fenced, small).

## Interface for C (AU-4)
`service/src/skills/app-skills.ts`:
`skillsFor(config: Pick<EffectiveConfig,'apps'>, app, stepKind, pack: Pick<CorePack,'skills'> | null)` →
`{ ok: true, skills: {ref, body}[] } | { ok: false, missing: ref }`, and `withAppSkills(kitText, app, skills)`.
`review` is already in `APP_SKILL_STEP_KINDS` (api). If C's review step runs through `executor.inSlot` with
`i.kind === 'review'` inside the `if (run)` branch, it gets the skills with no further change; otherwise call
`skillsFor(config, run.app, 'review', lockedPack)` and refuse on `!ok`. `core:review` is attachable; until the
locked pack ships it, a listed `core:review` refuses the start.

## Tests (each safety line)
- `spec/src/app-skills.test.ts` (24): absent/empty = no change; local and core tiers; only the listing app;
  every refusal above incl. tools in frontmatter, HTML comment, bidi, control char, size, count, add-on pack,
  core:raise/triage, core unpinned, core outside packs.allow; unlisted malformed not refused; service file set ==
  whole tree; explain rows per step and none when absent.
- `service/src/skills/app-skills.test.ts` (unit), `app-skills-run.test.ts` (real store + fakes: build kit text
  carries the skill; absent unchanged; another app's skill not received; missing core skill starts nothing),
  `apply-skills.test.ts` (apply reads listed skills at the commit; unlisted malformed draft ignored; missing or
  tool-naming skill refuses the version and the last valid one stays).
- `service/src/onboard/validate-after-onboard.test.ts`: a control repo right after onboarding (real
  `renderOnboarding` + step-5 drafts) validates clean with two `skill-not-loaded` notices; listed, they load.
- `cli/src/validate.test.ts`: `factory validate` on a control repo with the drafts exits 0 and prints the notices.
- Changed expectations (the behaviour #29 asks to change, not loosened): `spec/src/layers.test.ts` (local
  skill now a notice, the local agent still refused) and `spec/src/examples.test.ts` (startup's `checkout-flow`
  skill now `skill-not-loaded`).

## Docs
Guide 07 section "SKL: skills per app" (fenced AU-8; on/check/off, a Rust skill in five minutes);
`docs/factory-as-code/README.md` App fields; `docs/onboarding/README.md` §7 row.

## Open calls (safe default built)
1. Onboarding does not list its drafts in `apps.<app>.skills`; the owner lists them (one line). Auto-listing
   would change onboarding's rendered `factory.yaml` (and D1 edits onboarding too).
2. Third-party skill folders (#14 gap 3): not built; add-on pack skills are refused for apps. Today: copy the
   folder into `.factory/skills/` with its licence in the PR.
3. Per-stack attachment (one list for several apps) and per-step selection are not built: a skill reaches all
   five step kinds of the listing app.
4. Session-review (run-less verify) steps get no app skills.
5. `factory status`/`config` do not show skills (explain and validate do).

## Gate (Node 24, Postgres via dev-pg; load average 10 to 27 on 4 CPUs while five agents ran)
- `pnpm run check`: clean (tsc -b, Biome, lint-sh, depcruise, licence gate). Kit tests: 118 passed, 2 skipped.
- Full suite: **10261 passed, 41 skipped, 2 failed** on the first run; both were 5 s timeouts in packages this
  package does not touch (`launcher/src/start.test.ts` takeover, `service/src/replay/replay.test.ts` inv-80, 7.4 s
  under load); both pass on rerun (replay with a longer timeout). New tests: spec 24 (+726 total in spec), service
  4 files, cli 1.
- Seat e2e: **178 passed, 2 skipped, 28 failed** on the first run: 20 timeouts and 8 `EADDRINUSE` (other agents'
  e2e runs on the same fixed ports). Rerunning the 17 failed files: all pass (two needed a retry once the ports
  were free). The X-1 default-install snapshot test passed unchanged.
