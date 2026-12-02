# ahead-v1x-shadowing: notes

Built ahead for plan v1.x wave 3, module SHD (`docs/poc/plan-v1.x.md`, `docs/shadowing/README.md`). Owned: `core/packages/shadowing/**`, this note, `core/.build/requests/ahead-v1x-shadowing.md`. `pnpm-lock.yaml` gained the package's importer entry (pnpm install); nothing else outside the package changed.
State: `tsc -b packages/shadowing` passes; 95 tests in 8 files pass; Biome clean; dependency-cruiser clean (432 modules).

## What the package is
`@asf/shadowing`: the typed core of the local prep script (`prep.sh` in the plan), run on the person's machine. Deps: `@asf/api` (mask, hidden-text check, never-auto-merge paths), `zod`. No service, store, door or seam code; no network.

| File | Does |
|---|---|
| `gate.ts` | Off switch and K6. `openGate` mints an `OpenGate` (WeakSet-branded, a literal is refused) only if: sheet block configured and strict-valid; signed purpose-limit term; works-council answer present, and where a council exists its written agreement, dated no later than the consent; SMB: DPO agreement; an owner of `.factory/**` other than the subject (solo: one certifier, flagged); the person's **written** consent for this task, purpose exactly `describe-one-named-task`, not withdrawn/expired/future, subject = who starts the take. Allowed inputs = level ∩ consent ∩ spikes. |
| `inputs.ts` | Input kinds, the "Never" row, fallback levels (media, session-only, self-shadowing, documents-only), 15-minute cap. |
| `manifest.ts` | Take manifest (intent line, inputs by absolute local path). SHD-3 refusals: no terminal, >1 recording, >15 min, Never kinds, input-capturing terminal cast, unnarrated/multi-window video, third-party text (goes to the request path), recorder export without console viewers on the sheet. Capability rule: an export that does not mask at capture is treated as video. |
| `reduce.ts` | Adapter seams `MediaReducer` (probe, key frames, narration audio) and `Transcriber`; `CommandRunner` (execFile, no shell, minimal env, timeout). Shipped adapters: `FfmpegReducer` (ffprobe duration; `select='gt(scene,T)',showinfo` key frames; 16 kHz mono WAV; `-protocol_whitelist file` and `file:` URLs) and `WhisperCppTranscriber` (`-m model -f wav -oj -of base -np`, parses `transcription[].offsets` ms). Tests use fakes and a recording runner only. |
| `redact.ts` | `redactText`: redactor (if any) then the built-in mask, always; throw/timeout/non-string → `mask-fallback`; hidden-text hits counted. |
| `stage.ts` | SHD-1 order: gate → manifest → take folder (new, 0700, outside the repo, not containing it) → re-probe length before any cut → cut → scan every text → stage every frame withheld → `pick()` moves picked frames into `session/frames`, deletes the rest and `staging/` → `sessionInputs()` (only after the pick). SHD-2: derived names (`input-1`, `f-001`), raw paths in text replaced by `[local-file]`, raw-path record in `private/` (outside `session/`), and `sessionInputs` rescans every session text file and refuses on a leak. Any failure deletes the take folder. `cleanTake` (marker-checked) deletes the raw media and the folder at merge or withdrawal; the person's documents stay. |
| `outcome-check.ts` | End-state check as data (file exists/absent/contains/lacks), evaluator, self-test (recorded passes, untouched fails), POSIX sh rendering with every value single-quoted. |
| `bundle.ts` | Draft bundle: `.factory/skills/<task-slug>/SKILL.md` (asserted never-auto-merge) + `<outcomeCheckDir>/<slug>.sh`; one draft PR proposal, or two linked (check first) with a control repo; `draft: true`, `autoMerge: false` by type. PR body: steps with sources ("from frames, f-002 @ 01:01"), struck count, hand-offs, check result, three fixed questions, variants A/B, new commands/hosts/recipients with source. Refuses: slug containing the subject ref or a known name, hidden text in skill or check, failed self-test, uncited frame steps. Certification fields: subject reviews first (may withdraw until merge), a second `.factory/**` owner, not the subject, merges (`recordHumanMerge` records a forge event; nothing here merges). |
| `purpose.ts` | Purpose limit: prohibited purposes, the per-person-measure key pattern, `assertNoPersonMeasures` (run on every bundle). |

## No per-person scoring (tested)
`purpose.test.ts`: guard finds measure keys at any depth; built bundle has none; strict schemas refuse `score`, `durationSec`, `authorMetrics`, per-step `elapsedMs`; variants must be single letters; subject ref absent from every PR title/body/file; a source scan proves no identifier in any shipped file except `purpose.ts` matches the measure pattern. `bundle.test.ts` also proves the package exports nothing that merges/approves/pushes/publishes.

## Choices (ours)
- Purpose-limit term required at every size (stricter than the design's solo note "not needed for a founder shadowing themself"): fail closed; a solo founder fills one line.
- An unknown works-council answer is a refusal, not "no council".
- Media inputs need both spikes recorded as passed on the sheet (`spikes.localTranscriber`, `spikes.frameOcr`; screenshots need OCR only), per plan call 7. Default false.
- The person who starts the take must be the consenting subject (`startedBy`), checked at the gate and in the manifest.
- The 15-minute cap is checked twice: on the manifest and on the file's own probed length, before any cut.
- Recorder exports go through the same reducer as video; the capability rule only changes how they are treated and flagged.
- Raw media inside the repo is refused (could be committed); text inputs (runbooks) may live in the repo.
- Known names: in the slug refused; in the body a review item (names are prose, design residual).
- Redactor timeout 30 s, then mask fallback (PRS-2 queues instead; locally the mask is the floor).
- Subject and owner refs are opaque ids (regex), never display names.

## Sources (adapters; no live run here)
- ffmpeg: `select` filter `scene` score and `showinfo` (`pts_time`), `-fps_mode vfr`, `-protocol_whitelist`, `file:` protocol — ffmpeg-filters and ffmpeg-protocols docs (ffmpeg.org/ffmpeg-filters.html, ffmpeg-protocols.html). ffprobe `-show_entries format=duration -of default=noprint_wrappers=1:nokey=1` — ffprobe docs.
- whisper.cpp CLI (`whisper-cli`, formerly `main`): `-m`, `-f`, `-oj/--output-json`, `-of/--output-file`, `-np/--no-prints`; JSON `transcription[].offsets.{from,to}` in ms — github.com/ggml-org/whisper.cpp README and examples/cli. Spike: confirm the JSON shape and the `file:` output prefix with ffmpeg's image2 muxer on a real run.

## Not done / for the coordinator
- Proposed contract: `Redactor` (request §1). Workspace wiring: root tsconfig reference, OWNERS, optional depcruise rules (request §2, §3).
- Not built (other owners): `core:shadow` SKILL.md prose and `prep.sh`/CLI entry; `kit/sheet/shadowing.md`; the request path (text-only `request` at a door); frame OCR (spike); runner permission config for the drafting session (spike).
- K6 remains a manual item as the plan says: the gate checks that records are present and coherent, not that they are genuine.
