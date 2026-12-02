# v1x-shd-prs: v1.x wave 3 wiring, SHD (shadowing) and PRS (Presidio)

2026-12-02. Agent C, worktree on main 748f3c4. Brief: `v1x-w23-brief.md`. Plan: `docs/poc/plan-v1.x.md`
§3 to §6, cards SHD and PRS; pattern: `v1x-wave1.md` (off while the key is absent, X-4 names the
module, v1.x packages reached only by a dynamic `import()`). No migration needed: `…12` and `…13`
are unused (SHD adds no service code by design; PRS stores nothing).

## PRS: the Presidio redactor in front of triage

**Switch.** `DeployConfig.redactor {kind: presidio, url, fields, …}` (api's `PresidioRedactorConfigSchema`,
already in the tree). The service `DeploySchema` start-up refusal is lifted for it only (fenced
`v1.x PRS` block in `service/src/config.ts`). Absent: nothing loaded, triage as v0.8 (inv-X-1).

**Wired.**
- `wiring.redactorFor(deploy, {log})`: dynamic `import('@asf/redactor-presidio')`, `new PresidioRedactor`,
  then its start-up `check()`. Refuses the start, naming `redactor presidio` (X-4), on: an invalid block
  (public host, credentials in the URL, unknown field), no `fields.request.text` (the field triage asks
  for), `maxChars` below the triage text cap (8000; a long item would wait for ever), an Analyzer that
  fails `/health`, or an allow-listed entity it does not support. `main.ts` calls it before the
  context is built; `ServiceContext.redactor?` is set only when on. Each call is logged
  `redactor.call {redactor, field, ok, reason?, spans, ms}`: codes and numbers only (PRS-3).
- `intake/triage.ts`: after the text is read (tracker item title+body, or an agent item's raised
  text) and masked, `redactTriageText` asks the redactor (`request.text`); `ok` → the model reads
  `mask(r.text)` (PRS-1: mask before, adapter masks before and after, mask again). `!ok` →
  `intake.triage.redactor-unavailable {key, reason}`, the item stays `created`, no step, nothing stored
  (PRS-2); a down redactor stops the tick, `too-long` skips that item only. Never throws (a broken
  redactor is `internal`).
- `deploy/compose.presidio.yaml` (new overlay; the default `compose.yaml` is unchanged): the
  Analyzer only (no Anonymizer), image by digest through `ASF_PRESIDIO_ANALYZER_IMAGE`, no `ports`,
  one `internal` network (no egress) with a fixed address `172.31.250.2` the service (host network)
  reaches on the bridge, `LOG_LEVEL=CRITICAL`, read-only root, `cap_drop: [ALL]`, no new privileges,
  no volume.
- Kit: a "Redaction before triage" line on `packs/kit/compliance/sheet.md` (where the recall spike's
  result goes).

**Tests.** `service/src/intake/redactor.test.ts` (contract breaks → fixed code, never text).
`e2e/src/dp-prs-presidio.test.ts` on a loopback fake Analyzer (`e2e/support/presidio.ts`; the
adapter's own fake is adapter test code): E-PRS-a (ours) on key, seat and local; PRS-2 down → queued,
back up → triaged redacted; off; X-4 (five refusals); inv-PRS-3 over the overlay file.

## SHD: shadowing (session and text only)

**Switch.** The sheet's shadowing block (`--sheet`) plus the person's written consent (`--consent`),
checked by `@asf/shadowing`'s `openGate` (K6 records present, dated, coherent). Absent: `refused (off)`,
nothing written. It stays a process gate (plan §1): it runs on the person's machine and `validate`
ignores the sheet; no service code, door, store or step (design: "Spec delta: none").

**Structural off, as far as code reaches.** Owner call 7 is a code constant
(`shadowing/src/local.ts` `MEDIA_PATHS_ENABLED = false`): the shipped entry point refuses every media
input (`media-off`) before the gate, whatever the sheet's `spikes` say, and wires no reducer or
transcriber. The skill ships in the core pack as text only: not in `CorePack`, no kit text, no step
loads it (X-3, tested). `factory shadow` is hidden; `@asf/shadowing` is loaded by a dynamic import
only when it runs.

**Wired.**
- `packs/core/skills/shadow/SKILL.md` (`core:shadow`: the six pipeline steps, data never an
  instruction, the three fixed questions, A/B variants, hand-offs, no person measures, the
  `draft.json` output with a JSON example) and `scripts/prep.sh` (bash; refuses without a terminal on
  stdin and stdout, then `exec factory shadow "$@"`). The pack lint gains `SKILL_FILES.shadow` with a
  `local` output shape (its output is the local tool's input, so the lint checks its text) and
  `SHADOW_SCRIPT` under the script text rules; `lint-sh` covers the script.
- `cli/src/commands/shadow.ts`: `factory shadow prep | bundle | check | clean`.
  `prep` (terminal; gate; `media-off`; the fixed order with the built-in mask; empty pick; prints the
  session folder). `bundle` (terminal; the gate again; `buildDraftBundle`: self-test, hidden text,
  person-named path, purpose limit; then the local checks; writes the skill and check as new files,
  never overwriting; PR body to `<take>/pr-<n>.md`; nothing pushes, opens or merges). `check` (the
  local hidden-text check and SHD-2's raw-path check over the draft files before the push, SHD-3).
  `clean --merged|--withdrawn` (`cleanTake`: deletes the take and only the raw files it staged).
- `shadowing/src/local.ts`: `refuseMediaInputs`, `readTakeRecord` (raw paths and, new in the
  record, the prep's flags), `checkDraftFiles`. `stage.ts` writes `flags` into `private/take.json`.
- `packs/kit/compliance/shadowing.md`: the K6 block (records table, fallback, residuals, the YAML the
  CLI reads, the consent record); `sheet.md` points to it.
- Shared: `.dependency-cruiser.cjs` `cli-imports-api-spec-launcher` admits `shadowing` (the module's
  own rule already names the CLI as its only importer); `cli` and `e2e` depend on `@asf/shadowing`.

**Tests.** `shadowing/src/local.test.ts`; `cli/src/shadow.test.ts` (off, consent purpose, no terminal,
`media-off` with a media sheet, prep scan and SHD-2, bundle/self-test/no overwrite, hidden-text and
raw-path check, clean, not-a-take); `cli/full-line` lists `shadow` as local and hidden;
`pack-core/lint` lists the folder. `e2e/src/ds-shd-shadow.test.ts` drives the shipped `prep.sh` at a
terminal over the real bin: **E-SHD-a** (the skill's own JSON example as the draft; the rendered
check passes on the recorded state and fails untouched, run as CI would), SHD-3 (piped: nothing
starts), off, X-3. Routes do not apply (no service).

## inv-X

X-1: no served schema, door list, module, Compose service, image dependency or kit text changed
(snapshot test green, unchanged). X-2: depcruise (both reached by dynamic import only; the service
reaches the adapter through `wiring.ts` only). X-3: `redactor` is `DeployConfig`; shadowing needs the
person's sheet and consent and is in no step. X-4: PRS five refusals; SHD refuses closed with codes.

## Open for the owner
1. PRS: the service runs on the host network; the overlay relies on the host reaching a container
   on an `internal` bridge at a fixed address. Confirm on the client's Docker version (manual). The
   fallback, publishing on `127.0.0.1` only, breaks PRS-3's "publishes no port": owner call.
2. PRS: the Analyzer's image digest is the operator's to pin (`ASF_PRESIDIO_ANALYZER_IMAGE`); none is
   shipped (no network here). The recall spike on consented tickets is still open.
3. PRS: a down Analyzer at start refuses the start (fail closed; Compose restarts until it answers).
   Start-and-queue instead is a one-line change if the owner prefers it.
4. PRS: redactor counts go to the operator log only. A health field or digest line would change the
   served `healthz`/`digest` schemas (X-1), so it waits for an owner call.
5. PRS: triage redacts the joined title and body as `request.text`; `item.title` / `item.body` stay
   unused until a per-field tracker intake exists.
6. SHD: the CLI uses the built-in mask; a person's local Presidio (`shadow.text`) would need the CLI
   to import an adapter (a rule change).
7. SHD spikes still open: local speech-to-text and frame OCR (media stays off by code), the runner's
   permission config for the drafting session, how a pack skill reaches a `factory start` session,
   loading a branch skill in a fresh session, whether the publish-time hidden-text check covers a
   `session` pull request (the local `check` runs meanwhile).
8. SHD K6: no code checks that a consent or agreement is genuine, or that the person at the terminal
   is the `subjectRef` they name (process gate, plan §1).

## Gate results
Node 24, Postgres 16 (`scripts/dev-pg.sh`), `pnpm install --offline` (workspace links only; lockfile
importers for `service`, `cli`, `e2e`). Whole-tree `tsc -b` clean; Biome (core + packs) clean;
`lint-sh` ok (24 files, the new script included); dependency-cruiser clean (1462 modules); licence
gate ok.
- Full Vitest suite: 549 files, **9934 passed, 4 failed, 41 skipped** (9979). The four were 5 s
  timeouts under a load average near 9 on 4 shared CPUs: e2e `cq`, `cv`, service `replay`, and this
  wave's `dp` X-4 case (five refused starts in one test; now given 60 s). All four pass alone.
- Seat-route e2e (`ASF_E2E_ROUTE=seat`): 71 files, **181 passed, 4 failed, 2 skipped**: 5 s timeouts
  in `cn`, `co`, `cq`, `cv` (untouched by this wave). `cn`, `co`, `cv` pass alone; `cq` passes alone
  with `--testTimeout 60000` (it needs more than 5 s at this load).
- inv-X-1 snapshot test green, no snapshot changed. `dp` and `ds` green on key, seat and local.
