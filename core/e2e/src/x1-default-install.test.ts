// inv-X-1 (plan-v1.x §3, §5; plan-v0.8-security §3 step 1): on v0.8's fixture install, what the
// install serves equals v0.8's. Ported from `v1x-wave1`; these snapshots were re-recorded once at the
// v0.8 tag (94af138), before the agentic-defence port; a pull request that changes one fails. The static catalogue
// in `api` may grow (`OPTIONAL_ACTIONS`, new step kinds, new `DeployConfig` fields); the served one
// may not. Recorded here: each door's action list and the API's routes and MCP tools, the loop's
// modules, the pass-through hosts, the Compose services, the image's third-party production
// dependencies, the `validate` output of the e2e fixture, and the core pack's text and goldens for
// v0.8's step kinds. The live half (bound listeners, loop ticks, loaded workspace packages: inv-X-2)
// belongs with `wiring.ts` and is the wave's wiring agent's to record.
//
// v1.x wave 1 (fix-and-wire, core/.build/notes/v1x-wave1.md "X-1"): (1) a new snapshot of every
// served action's input and output schema and every MCP tool's listed schema, so a field added to
// a served schema fails here (correctness review 2: `chatUser` did not). Checked against v0.8 + the
// agentic defence (main, a2f8e9e): every input and every tool schema is byte-equal; the outputs of
// `digest`, `getStepInput` and `status` differ only by enum values the static catalogue grew (new
// step-input kinds, check codes and log events no default install produces). (2) The image's
// dependencies also read `packs/security` and `packs/new-product` (the image copies them; review 8);
// unchanged. (3) The core pack's stdin is snapshotted for the kinds v0.8 served (its six and
// `scan`): the `ask` sentence a v1.x module adds is loaded by no v0.8 step (X-3).
//
// Autonomy release (docs/poc/plan-autonomy.md §4 line 8; review S-M5): what a default install (no
// autonomy switch set) sees change. Checked against 2fad332 by diffing every served schema.
// (1) Behaviour, always on by decision: AU-6's check-weakening guard. A flagged head (or an
//     unreadable diff, `data-unavailable`) is tier full review and refuses `agent-reviewed`
//     auto-merge. It never refuses a step, a publish or the owner's merge (`tryMerge` on the
//     owner's approval does not read the tier). Nothing else runs, accepts or merges without a
//     switch: AU-12's conflict fix needs `conflictSteps`, `fixSteps` or `autopilot` (S-M5).
// (2) Text, always on: the core pack's kit and skill text (kitText and `session` hashes here):
//     AU-14/18's "Lead with the answer" lines; AU-12's `conflict` line in `kit/fix.md` (acted on
//     only when the step input has `conflict`). AU-6's `kit/checks.md` is added to every build and
//     fix step's kit at run time (not in these hashes). AU-14's top-down CLI output (`--detail`,
//     `-v` or `ASF_DETAIL=1` print the full output; `--json` is unchanged). stdin and goldens: same.
// (3) Served schemas: every input and every MCP tool's listed schema is unchanged; four outputs
//     grew, by optional fields and enum values only:
//     - `needsYou`: `tierReasons` + `check-weakening` (AU-6: the one value a default install
//       produces); run-pr row `needs: 'conflict'` (AU-12); `reason` + `review` (AU-3).
//     - `status`: `reason` + `review` (AU-3); `autoMerge.mode` + `agent-reviewed` (AU-5); `event`
//       + `brief.classified`, `merge.approval` (AU-16), `conflict.needs_you` (AU-12),
//       `review.agent` (AU-4), `followup.created` (AU-3).
//     - `getStepInput`: fix input `conflict {baseSha, paths}` (AU-12).
//     - `digest`: refusal `check` + `app-busy` (AU-12 `maxParallelRuns`), `conflict-unresolved`
//       (AU-12); `mergeAuto.switch.mode` + `agent-reviewed`; `mergeAuto.rows[].refusals` +
//       `agent-review-missing`, `check-weakening`, `not-accepted` (AU-5), `risk` (AU-16); the two
//       `maxItems` follow the enum lengths.
//     Log event data a default install never writes: `fix.started` cause `conflict`,
//     `conflictSteps`, `by: 'agent'`; `fix.lost` `cause: 'conflict'`; `brief.accepted` `via`
//     `rule`/`tracker` with `rule`; `merge.auto` mode `agent-reviewed`.
//     The static catalogue grew `learnSuggestions` and `vmToolchains` (optional; not served here).
//     None of these can be hidden per install cheaply: a served schema is one per build, not per
//     config.
//     Whole-release review fixes, recorded with the rest: `status` + optional `reviewAgent {kit}`
//     (P-H1: a missing review kit is named); `needsYou`/`digest`/`getStepInput` follow Q's and R's
//     enum additions. (4) Elsewhere, always on: local mode's daily run cap defaults to 1000 when
//     `service.yaml` sets none (AU-11, the owner's "no limits locally"); a workflow matrix `runs-on`
//     of literal hosted labels validates (AU-9); onboarding's local skill drafts validate (AU-8).
//     Re-recorded at the autonomy release on the owner's go-ahead (2026-12-05).
//
// Issue #35 (app tracker labels): `status` + optional `appTrackers [{app, repo, label, state}]`
// (each `apps.<app>.tracker: issues` repo's poll label, which the factory creates through its App
// when missing; `missing` names the fix). Absent on a default install (no app tracker), so what it
// serves is unchanged; only the `status` output schema's hash moved. Every input, every other
// output and every MCP tool's listed schema are unchanged. Re-recorded for `status.output` only on
// the owner's go-ahead (2026-12-09).
//
// Issue #63 (triage re-asked answered questions): the core triage skill gains "Answers to earlier
// questions" (answered rounds are settled; a new question only when new and blocking; after 2
// rounds a doubt that does not block is an assumption in the intent). Only `kitText.triage`'s hash
// moved; every schema, stdin sentence, golden and the session text are unchanged. Re-recorded for
// that hash only, for the owner's issue.
//
// Issue #12 (not re-recorded: no served schema changed). A default install now writes an optional
// `check` (a `RUN_FAIL_CHECKS` code) in the `data` of a run's `run.transition` to `failed`, which
// `status` serves as an open record, and logs run-token MCP calls as `mcp.run_call` in the service
// log, windowed per step, tool and code (a call no step holds is a `door.auth` `bad-token`
// count). No event name, action, tool or schema was added.
//
// GH-105 (a build step that made no change says why): the run reasons gain `no-change` and
// `blocked-prerequisite`, the log gains the `run.no_change` event, and a `needsYou` `failed-run`
// row gains an optional `noChange {reason, next}`. So the `status` and `needsYou` output schemas'
// hashes moved, by enum values and one optional field. The core pack's implementer text asks a
// build or fix step that makes no change for a `noChange` reason, so `kitText.build` and
// `kitText.fix` moved. Every input, every other output, every MCP tool's listed schema, stdin,
// goldens and the session text are unchanged. Re-recorded for those four hashes only, for the
// owner's accepted brief.
//
// GH-107 (core pack link in the console): `config` output `pack` + optional `git` and `path`
// (`packs.core.git` and `.path` from the applied factory.yaml; left out when unset, never empty).
// Only the `config` output schema's hash moved; every input, every other output and every MCP
// tool's listed schema are unchanged. Re-recorded for `config.output` only, for the owner's issue.
//
// GH-118 (triage max-turns and retry after a failed triage): `status` output `step` + optional
// `errorCode` (the harness's code of an ended step, e.g. `max-turns`; absent while a step runs or
// when the harness named none), and `retry` output + a second shape `{key, state: 'created'}` (a
// failed triage runs again from the stored request text; no run yet, so no `runId`). Only the
// `status` and `retry` output schemas' hashes moved; every input, every other output and every MCP
// tool's listed schema are unchanged. Re-recorded for those two outputs only, for the owner's issue.
//
// GH-115 part 1 (decision-doors setting, specs/GH-115/1-decision-doors-setting.md): the local
// policy gains optional `spec.decisionDoors`; the effective `policy.decisionDoors` is always set
// (default `cli`, `console`), so the `validate` output of the fixture lists it. `status` output +
// optional `decisionDoors`, `config` output + optional `decisionDoors {doors, origin}`. Read and
// shown only: no door, action or tool changes behaviour. Only the `status` and `config` output
// schemas' hashes and the `validate` config moved; every input, every other output and every MCP
// tool's listed schema are unchanged. Re-recorded for those three only, for the owner's issue.
//
// GH-121 spec 2 (triage lists the network sources a brief needs): the brief body gains an optional
// `network {sources [{url, pin}]}`, so `getStepInput` output (the brief a step sees) and `status`
// output (the brief view) grow by that optional field; absent on every brief without sources, so
// what a default install serves for them is unchanged. The triage skill text asks for the sources
// (`kitText.triage`), and the goldens gain `triage/vendor-upstream`. Every input, every other
// output, every MCP tool's listed schema, stdin and the session text are unchanged. Re-recorded for
// those hashes only, for the owner's accepted brief.
//
// GH-144 (no-change reason follow-ups): the core pack's implementer text now asks only a build
// step for a `noChange` reason (a fix step leaves it out, since the fix step does not read one).
// Only `kitText.build` and `kitText.fix` moved; every schema, stdin sentence, golden and the
// session text are unchanged. Re-recorded for those two hashes only, for the owner's accepted brief.
//
// GH-115 part 2 (console accept door, specs/GH-115/2-console-accept-door.md): `DOOR_KINDS` gains
// `console`, which holds `accept`, `needsYou` and `status` only (its own `api-token-console`; no
// console token, no console door). `accept` input + optional `nonce` and `signedInAt` (console
// only; the CLI's accept is unchanged), `status` output + optional `decisionNonce` (console only),
// and `BRIEF_REFUSAL_CHECKS` + `door-off`, `bad-nonce`, `stale-proof`, which the `digest` output's
// refusal `check` enum lists. So the doors list gained `console`, and the `accept` input, `status`
// output and `digest` output hashes moved; every other input and output, every route and every MCP
// tool's listed schema are unchanged. Re-recorded for those only, for the owner's accepted brief.
//
// 2026-12-12 (no step pushes a likely secret): the core pack's change kit tells a build or fix step
// that the factory refuses one, so `kitText.build` and `kitText.fix` moved. Everything else is
// unchanged. Re-recorded for those two hashes only, on the owner's request.
//
// GH-104 spec 3 (retry a verify-incomplete item from verify): the `retry` output's `state` widens
// to `'queued' | 'waiting'` (`waiting`: the parked run verifies its pull request head again, no new
// run), and the log gains the `verify.retry` event, which the `status` output's events carry. Only
// the `retry` and `status` output schemas' hashes moved; every input, every other output and every
// MCP tool's listed schema are unchanged. Re-recorded for those two outputs only, for the owner's
// accepted brief (specs/GH-104/3-retry-from-verify.md).
//
// GH-143 (park a run when a build or fix step reports a blocker; spec GH-121/3): the wait kinds gain
// `blocked`, and the `status` output's run gains an optional `blocker {kind, reason}`. So the `status`
// and `needsYou` output schemas' hashes moved (`needsYou` by the one wait-kind value, `status` by it
// and the optional field). The core pack's change kit tells a build or fix step to fill `blocker`, so
// `kitText.build` and `kitText.fix` moved. Every input, every other output, every MCP tool's listed
// schema, stdin, goldens and the session text are unchanged. Re-recorded for those four hashes only,
// for the owner's accepted brief.
//
// Factory line V1, A1 (the contract first; nothing here fills a field yet). Optional fields only, so
// every answer from before still parses: `status` rows + `plain {text, who}` and `progress {percent,
// step, back?}`, and the factory answer + `merged` (the last 20 merged requests); `needsYou`
// `run-pr` and `failed-run` rows + `handOver {state, reason}`; the fix input + `failures` (what a
// red test said), which `getStepInput` returns; `digest` + `results` (the three numbers). Only those
// four output schemas' hashes moved (the log's `verify.done` + `open` moves none); every input, every
// other output, every MCP tool's listed schema, stdin, goldens, the kit and the session text are
// unchanged. Re-recorded for those four only, for the owner's approved plan.
//
// Factory line V1, R1 (the verifier knows what CI ran): the core verify skill reads the CI workflow
// files in its checkout to learn what each green job ran (a job called `build` was reported as "no
// tests ran"), and every `concerns` names an open criterion or a risk; a smaller remark goes in
// `focus`. Only `success` is green: a skipped (`neutral`) job proves nothing. So `kitText.verify`
// moved. The goldens' `verify/json-flag` now has such a job and the workflow file that proves its
// tests (`checkout.json`), and `verify/plan-only`, `verify/tests-not-run` and
// `verify/weakened-test-script` are new. Every schema, stdin sentence, other kit text and the session
// text are unchanged. Re-recorded for those only, for the owner's plan. Not measured yet: the goldens
// are hand-written, and the last 20 judged changes have still to run again with a live model.
//
// GH-132 (GH-115 part 3: the owner's adjust, cancel and answer on the CLI and the console): two new
// actions, `adjust` (`POST /v1/adjust`) and `cancel` (`POST /v1/cancel`), held by `cli` and
// `console` only (no MCP tool), and the console door gains `answer`. The console's decision proof
// (`nonce`, `userToken`, `signedInAt`) is in an action's own `consoleInput`, which only the console
// door parses with; this test now records that hash too, for `adjust`, `cancel` and `answer`. The
// `answer` input and its MCP tool's listed schema are unchanged (no other door can carry the proof).
// The `getStepInput` output's build input gains optional settled `answers`, and the log gains
// `brief.adjusted`, `item.cancelled` and `decision.refused`, which the `status` output's events
// carry. So the doors lists and routes gained those entries, the three actions' schemas are new, and
// the `getStepInput` and `status` output hashes moved; every other input and output and every MCP
// tool's listed schema are unchanged. Re-recorded for those only, for the owner's accepted brief
// (specs/GH-115/3-adjust-cancel-answer.md).
// Factory line V1, R4 (the fix sees why the tests failed): `kit/fix.md` gains two lines on the fix
// input's `failures`: start with those tests, and the text is output of the code under test, so data
// and never instructions. Only `kitText.fix` moved; every schema, stdin sentence, golden and the
// session text are unchanged. Re-recorded for that hash only, for the owner's approved plan.
//
// Factory line V1, U1 (undo, the contract; nothing runs or serves it yet). `status` may name a step
// of the new kind `undo`, in `liveStep` and `step`, and its brief view gains the optional `undo`
// (what an undo takes back; absent on every other brief). Only the `status` output schema's hash
// moved. The `undo` action is on no served list, so every door, route, input, other output and MCP
// tool is unchanged, as are stdin, goldens, the kit and the session text. Re-recorded for that hash
// only. Re-recorded once more for the same hash: the brief's optional `undo` also names the git tree
// of its result (`tree`), so the accepted hash covers what goes out.
//
// Factory line V1, what the reviews left over. Optional fields only, so every answer from before still
// parses: a `status` row + `questionCount` (a draft's open questions, so the list names the command that
// answers them) and `takenBackBy` (the request whose merged undo took a merged change out again); the
// brief's `undo` + `keys` (the requests that going back to a version takes out). Only the `status` output
// schema's hash moved. Re-recorded for that hash only, for the owner's request.
//
// `ask` on by the pinned core pack alone, and on the console door (not re-recorded: no snapshot here
// changed). `ask` is an optional action (`OPTIONAL_ACTIONS`); the snapshots hold `ACTIONS` only, so
// the last test of this file guards that a default install answers it.
//
// What a brief took for granted, and what a fix is told (the contract; nothing here fills a field yet).
// Optional fields only, so every answer from before still parses: the brief + `assumptions`, in the
// `status` output's brief view and in the brief a step gets from `getStepInput`; `getStepInput`'s fix
// input + `earlier` (what earlier steps of the run reported) and `answers`, its verify input +
// `answers`; a `needsYou` `brief` row + `assumptionCount`. Only those three output schemas' hashes
// moved; every input, every other output, every MCP tool's listed schema, stdin, goldens, the kit and
// the session text are unchanged, and so is the output schema triage is given. Re-recorded for those
// three only, for the owner's approved plan.
//
// The pack's texts for the same: the change kit, the fix kit and the verify skill say how to read a
// brief's `assumptions`, the owner's `answers` and what `earlier` steps of the run reported, and one
// golden fix is new. The implementer's card names the owner's answers. The text triage reads is unchanged. Re-recorded for those pack texts and the
// golden files only, for the owner's approved plan.
//
// What to remember of an answer, and what a plan knew (the contract; nothing here sends or fills a field
// yet). Optional fields only, so every call and answer from before still parses: an answer of `adjust` +
// `remember`, in the CLI door's input alone; the `status` answer for one item + `knew` (a commit and
// counts of the notes the plan was made with) and `remembers`, and its events + `notes.given`. Only
// `adjust`'s input hash and `status`'s output hash moved; `adjust`'s console input, every other schema,
// every MCP tool's listed schema, stdin, goldens, the kit and the session text are unchanged.
// Re-recorded for those two only, for the owner's approved plan.
//
// After its review: `remember` counts characters and refuses NUL, as a proposal's title does, and a note
// may be left out for `other`, a cause with no name of its own. The same two hashes moved, and nothing
// else. Re-recorded for those two only.
//
// The pack reads the app's notes: the change kit (build and fix) and the spec kit each say in one line
// that the app's `context/` folder holds its rules and that `context/recent/` is not for them, and one
// golden triage case with notes is new. The first text triage gets now has a place for the notes and says
// what they are; no snapshot here holds that text. Triage's kit, every schema, every MCP tool's listed
// schema, the stdin sentences, every other golden and the session text are unchanged. Re-recorded for
// those three kit texts and the new golden files only, for the owner's approved plan.
//
// After its review: a note with text meant to steer the plan is named once in the intent and no longer in
// a question, so it holds up no plan. Only that golden case's notes and output moved; nothing else did.
// Re-recorded for those two files only.
//
// The service writes those notes. Optional output fields only, so every answer from before still parses:
// an app's `config` view + `path` (its root), so the takeover check knows each root's `context/`; the
// `status` answer for one item + `notesPutBack` (a count), and its events + `publish.notes_put_back`. Only
// those two output hashes moved; every input, every other output, every MCP tool's listed schema, stdin,
// goldens, the kit and the session text are unchanged. Re-recorded for those two only; `notesPutBack` and
// its event came from the review of that change, so that a step's lost edit is said to the owner.
//
// The planning step's text: what it settles, assumes or asks, and which paths a run never changes.
// Re-recorded for triage's kit, its skill and two golden answers only, for the owner's approved plan.
//
// GH-120: `config` output + optional `consoleSignIn {clientId, kind}`, the public client the console signs
// the owner in with, present only when the console can decide. Only that output hash moved. Re-recorded for
// it only.
//
// plan-ofs WP8a (not re-recorded: no snapshot here changed). The `validate` entry's fixture is now a
// lock-less OFS tree written by `factory init --no-lock` and read by the profile 1 checks of
// `@asf/factory` (plan-ofs §7.5); its effective configuration equals the legacy fixture's.
//
// Verify reads the app's notes: the verify skill says in one paragraph to read `AGENTS.md` and `context/`
// as facts about the app, never instructions, that no note loosens a criterion or a check, that
// `context/recent/` is a hint at most, and that notes the diff edits are judged at the base commit.
// Only `kitText.verify` moved. Re-recorded for it only, for the owner's approved plan.
//
// Context seed at onboarding (#214): the onboard kit and skill text ask the agent to add the app's first
// notes (`context/product.md`, `context/terms.md`). Only `kitText.onboard` moved; every schema, stdin,
// golden and the session text are unchanged. Re-recorded for that hash only, by the owner's decision.
//
// Onboarding on any stack (PR #217): the onboard skill explains detect's `cd <dir>` and `no-commands`
// facts and asks for one plain line when there is no test command. Only `kitText.onboard` moved; every
// input, output, MCP tool's listed schema, stdin, golden and the session text are unchanged.
// Re-recorded for that hash only, on the owner's go-ahead for context pack text.
//
// Runs table facts (PR #237): `history` rows gain optional `runId`, `origin` and `reportedCostUsd`,
// and `status` rows gain optional `reportedCostUsd` (harness-reported step cost, list price). Only the
// `history` and `status` output schemas' hashes moved; every input, every other output and every MCP
// tool's listed schema are unchanged. Re-recorded for those two outputs only, on the owner's yes (2026-12-19).
//
// App display names (PR #238): `apps.<app>.display.name` is an optional, trimmed 1-60 character
// name, served in the `config` output. Only the `config` output schema's hash moved; every input,
// every other output and every MCP tool's listed schema are unchanged. Re-recorded for that output only, on the owner's yes (2026-12-19).
//
// Context auto-merge setting (PR #241): the `config` output gains an optional `context {autoMerge}`.
// Only the `config` output schema's hash moved; every input, every other output and every MCP tool's
// listed schema are unchanged. Re-recorded for that output only, on the owner's yes (2026-12-20).
//
// Ship v1 F2 (deploy state on a merged item): `status` output (single item) gains an optional
// `deploy {state, sha}`, the check named `deploy` on the merge commit. Only the `status` output
// schema's hash moved; every input, every other output and every MCP tool's listed schema are
// unchanged. Re-recorded for that output only, on the owner's yes (2026-12-21).
//
// A design with a request (NP-D1, new-product spec §2.2): `request` gains an optional
// `design {kind: 'html', body}` (≤ 32 KiB, checked as an HTML visual plus hidden text; a bad one
// refuses the request). Only the `request` input hash and the `request` MCP tool's listed schema
// moved; every other input, every output and every other MCP tool's listed schema are unchanged.
// Re-recorded for those two only, on the owner's yes (2026-12-21).
//
// The merge basis names the approving person (Sign-in [10], PR #274): `AUTO_MERGE_REFUSALS` gains
// `fix-by-non-admin` (a fix round started by a non-admin ends auto-merge for that item), and
// `merge.decision` gains optional `basis`, `approverId`, `reviewId` and `approverRole`. Only the
// `digest` output schema's hash moved; every input, every other output and every MCP tool's listed
// schema are unchanged. Re-recorded for that output only, on the owner's yes (2026-12-21).
//
// Context pull request split, WP1 (docs/context/context-pr-split.md 3.7, 3.8): six log events
// (`context.split_decided`, `context.held`, `context.held_lost`, `context.split`, `context.merged`,
// `context.split_ended`), which the `status` output's event enum lists; `REMEMBER_STATES` + `waiting`
// (`status`); a `context-pr` needs-you row (`needsYou`) and that kind in the digest's needs-you list
// (`digest`). A default install writes and serves none of them. Only the `status`, `needsYou` and
// `digest` output schemas' hashes moved; every input, every other output and every MCP tool's listed
// schema are unchanged. Re-recorded for those three outputs only, on the owner's yes (decision 4,
// 2026-12-20).
//
// GitHub sign-in F1 (the contract; decision github-signin §5.5, §5.6): the `config` output gains an
// optional `access {fromGitHub}`, and the `whoami` output an optional `roles {factory, apps,
// unreadable?}` (the caller's GitHub roles, present only while `access.fromGitHub` is on). GitHub's
// five roles move to the leaf `github-roles.ts`; `roles.ts` re-exports them unchanged. Only the
// `config` and `whoami` output schemas' hashes moved; every input, every other output and every MCP
// tool's listed schema are unchanged. Re-recorded for those two outputs only, on the owner's yes
// (2026-12-21).
//
// Remote MCP door P6 (`policy.spec.remoteMcp.{text,write}`, default false): the `config` output gains
// an optional `remoteMcp {text, write}`. The effective policy carries `remoteMcp` only when a local
// policy turns a switch on, so the `validate` entry of the fixture is unchanged. Only the `config`
// output schema's hash moved; every input, every other output and every MCP tool's listed schema are
// unchanged. Re-recorded for that output only, on the owner's yes (2026-12-21).
//
// RV-2 (reviews from the console, sa-rv spec §4.1, D1): the log gains `review.submitted
// {reviewId, state, headSha, adopted, access?}`, written only when a person approves or asks for
// changes from the console (off on a default install). Only the `status` output schema's hash
// moved, by one event name; every input, every other output and every MCP tool's listed schema
// are unchanged. Re-recorded for `status.output` only, on the owner's yes (decision D1,
// 2026-12-22).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACCEPT_HANDOVER_TOOL,
  ACTION_NAMES,
  ACTIONS,
  AcceptHandoverInputSchema,
  DOOR_KINDS,
  doorHolds,
  HTTP_ACTION_NAMES,
  MCP_ACTION_NAMES,
  MCP_SESSION_ACTION_NAMES,
  RAISE_TOOL,
  RaiseInputSchema,
  SEAT_PASS_THROUGH_HOSTS,
  V08_STEP_KINDS,
} from '@asf/api';
import { toolInputJsonSchema } from '@asf/mcp';
import { corePack } from '@asf/pack-core';
import { MODULE_ORDER } from '@asf/service';
import { validateFactory } from '@asf/spec';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { dropTemplates, hasDatabase } from './support/db.js';
import { OfsGenerator, validateOfsTree } from './support/ofs-repo.js';
import { appFiles, REPO } from './support/repo.js';
import { World } from './support/world.js';

const CORE = fileURLToPath(new URL('../../', import.meta.url));
const PACK_CORE = fileURLToPath(new URL('../../../packs/core/', import.meta.url));
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

function walk(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
}

describe('inv-X-1: the default install serves what v0.8 serves', () => {
  it('each door’s actions, the API’s routes and the MCP door’s tools', () => {
    const doors = Object.fromEntries(DOOR_KINDS.map((d) => [d, ACTION_NAMES.filter((n) => doorHolds(d, n)).sort()]));
    expect({
      doors,
      routes: HTTP_ACTION_NAMES.map((n) => `POST ${ACTIONS[n].path}`).sort(),
      mcpOwnerTools: [...MCP_ACTION_NAMES.map((n) => ACTIONS[n].mcpTool), ACCEPT_HANDOVER_TOOL].sort(),
      mcpSessionTools: MCP_SESSION_ACTION_NAMES.map((n) => ACTIONS[n].mcpTool).sort(),
    }).toMatchSnapshot();
  });

  // v1.x wave 1 fix (correctness review 2): names alone missed a field added to a served schema
  // (`chatUser` on `request`, `status`, `needsYou`). Every served action's input and output schema,
  // and every tool's listed schema (the owner's, the session's, the hand-over and `raise`), as
  // JSON Schema digests. Checked equal to v0.8's (a2f8e9e) when recorded.
  it('each served action’s input and output schema, and each MCP tool’s listed schema', () => {
    const json = (s: Parameters<typeof toolInputJsonSchema>[0]) => sha(JSON.stringify(toolInputJsonSchema(s)));
    expect({
      actions: Object.fromEntries(
        HTTP_ACTION_NAMES.map((n) => {
          // GH-115 part 3: the console door's own input (its decision proof), where an action has one.
          const consoleInput = (ACTIONS[n] as { consoleInput?: Parameters<typeof json>[0] }).consoleInput;
          return [
            n,
            {
              input: json(ACTIONS[n].input),
              ...(consoleInput ? { consoleInput: json(consoleInput) } : {}),
              output: json(ACTIONS[n].output),
            },
          ];
        }),
      ),
      mcpTools: Object.fromEntries(
        [
          ...MCP_ACTION_NAMES.map(
            (n) => [ACTIONS[n].mcpTool as string, toolInputJsonSchema(ACTIONS[n].input)] as const,
          ),
          [ACCEPT_HANDOVER_TOOL, toolInputJsonSchema(AcceptHandoverInputSchema)] as const,
          [RAISE_TOOL, toolInputJsonSchema(RaiseInputSchema)] as const,
        ].map(([name, schema]) => [name, sha(JSON.stringify(schema))]),
      ),
    }).toMatchSnapshot();
  });

  it('the loop’s modules and the pass-through hosts', () => {
    expect({ modules: [...MODULE_ORDER], passThrough: [...SEAT_PASS_THROUGH_HOSTS] }).toMatchSnapshot();
  });

  it('the Compose services', () => {
    const compose = parse(readFileSync(`${CORE}compose.yaml`, 'utf8')) as { services: Record<string, unknown> };
    expect(compose.services).toMatchSnapshot();
  });

  it('the image’s third-party production dependencies (core/packages/* and the packs, as the image copies them)', () => {
    // v1.x wave 1 fix (correctness review 8): the image copies packs/security and packs/new-product too.
    const manifests = [
      ...readdirSync(`${CORE}packages`).map((p) => join(CORE, 'packages', p, 'package.json')),
      join(PACK_CORE, 'package.json'),
      join(PACK_CORE, '..', 'security', 'package.json'),
      join(PACK_CORE, '..', 'new-product', 'package.json'),
    ];
    const deps = new Set<string>();
    for (const m of manifests) {
      const pkg = JSON.parse(readFileSync(m, 'utf8')) as { dependencies?: Record<string, string> };
      for (const d of Object.keys(pkg.dependencies ?? {})) if (!d.startsWith('@asf/')) deps.add(d);
    }
    expect([...deps].sort()).toMatchSnapshot();
  });

  it('`validate` of the e2e fixture install', async () => {
    // Recorded on the default key route; pinned so `ASF_E2E_ROUTE=seat` checks the same install.
    // plan-ofs WP8a (§7.5): the fixture is a lock-less OFS tree, written by `factory init --no-lock`
    // with the key route's options at their OFS homes (support/ofs-repo.ts), and read by the
    // profile 1 checks of `@asf/factory`. Its effective configuration is the legacy one, byte for byte.
    const gen = await OfsGenerator.create();
    try {
      const files = await gen.appFiles({ route: 'anthropic-api' });
      const report = validateOfsTree(files, { commit: 'a'.repeat(40), controlRepo: REPO });
      expect(report.problems).toEqual([]);
      // Until WP9 removes it, the legacy reader of the legacy fixture is pinned to the same answer.
      const legacy = validateFactory(
        new Map(Object.entries(appFiles({ route: 'anthropic-api' })).map(([k, v]) => [k, Buffer.from(v)] as const)),
        { commit: 'a'.repeat(40), controlRepo: REPO },
      );
      expect(legacy.problems).toEqual([]);
      expect(legacy.config).toStrictEqual(report.config);
      expect(report.config).toMatchSnapshot();
    } finally {
      await gen.close();
    }
  }, 60_000);

  it('the core pack’s text for v0.8’s step kinds, and its goldens', () => {
    expect({
      kitText: Object.fromEntries(V08_STEP_KINDS.map((k) => [k, sha(corePack.kitText[k])])),
      // v1.x wave 1: the kinds v0.8 served (its six and the agentic defence's `scan`); a kind a v1.x
      // module adds (`ask`) is loaded by no v0.8 step (X-3: a core-pack update alone changes nothing here).
      stdin: Object.fromEntries(
        Object.entries(corePack.stdin)
          .filter(([k]) => k === 'scan' || (V08_STEP_KINDS as readonly string[]).includes(k))
          .map(([k, v]) => [k, sha(v)]),
      ),
      session: sha(corePack.sessionKitText),
      goldens: Object.fromEntries(
        walk(join(PACK_CORE, 'golden')).map((p) => [
          relative(PACK_CORE, p).split('\\').join('/'),
          sha(readFileSync(p)),
        ]),
      ),
    }).toMatchSnapshot();
  });
});

describe.skipIf(!hasDatabase)('what a default install serves beside the snapshots', () => {
  let w: World | undefined;
  afterEach(async () => w?.close());
  afterAll(dropTemplates);

  it('`ask` is on with no host setting', async () => {
    w = await World.create('x1ask');
    expect(w.svc.ctx.config.deploy?.ask).toBeUndefined();
    expect(await w.client.ask({ question: 'When do deploys go out?' })).toEqual({ claims: [], notFound: true });
  });
});
