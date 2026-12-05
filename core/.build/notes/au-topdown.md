# Autonomy wave, agent G (`topdown`): AU-14, AU-15's digest, AU-18

2026-12-05. Plan: `docs/poc/plan-autonomy.md` (§1a north star, rows AU-14, AU-15, AU-18). Branch
`au-topdown` (worktree), on `claude/upbeat-clarke-9lexc9`.

## What is built

### AU-14: top-down CLI output (always on; no switch)
- Every command below prints a one-line verdict `<word> · <what>` (e.g. `ok · 2 running, 1 needs you
  (GH-26 accept)`), then at most six lines; the last points to the rest (`more: factory status --detail`).
  `--detail` / `-v` print the full output exactly as before; `--json` is unchanged; `ASF_DETAIL=1` makes the
  full output the default (scripts, and every CLI test written before AU-14).
- Commands: `status`, `status <key>`, `needs-you`, `config`, `brief`, `request`, `validate`, `explain`
  (and `--diff`), `replay`, `digest`, and AU-11's `instances` (after merging claude/upbeat-clarke-9lexc9 at
  939305e: `ok · 2 instances, 1 running · this one: acme`, then one line per instance; built from
  `listInstances` and the recorded `probePort` answers). AU-11's `instance …` line, printed first by `status`
  when there are several instances, stays first in the summary. The rest (`pause`, `kill`, `retry`, …) already print one or two lines.
  `--watch` and `request --wait` stream as before (a prompt follows); `accept` and `answer` are untouched.
- Decision 80 kept: when the service reports local mode, the `mode LOCAL MODE …` line is the first line
  of `status` and of every digest depth, above the verdict (the e2e (cu) contract: "status says local
  mode first"; protections are off, so it outranks the verdict). Open owner call: keep it above the verdict
  or move it under it.
- Render layer only (`// AU-14` fences): `cli/src/topdown.ts` (mechanism: buffers what a command prints,
  records what the API client, `validate` and `explain` answered, then calls the command's summary),
  `render-topdown.ts` (one summary per command, built from the recorded answers, never by re-parsing text;
  a summary that does not recognise its records prints the full output), `render-digest-depths.ts`.
  `program.ts`: `buildProgram`'s param is now `baseDeps`; `const deps = td.deps`; `run` wraps with
  `td.around`; `td.connection(...)` on connect; `td.addOptions(program)` before `return program`. No command
  file changed, so the other agents' edits to `commands/*.ts` (issue #7 brief on drafts, toolchains in status,
  `via` in status) merge without conflict and show in `--detail`. `brief`'s summary also handles a draft brief
  read through `status`, if #7's change reads it that way.
- `e2e/src/support/cli.ts`: the spawned CLI gets `ASF_DETAIL=1` (one fenced line), so every e2e test reads the
  full output it asserted before AU-14; the top-down output is tested in `cli/src/topdown.test.ts`.
- `testing/env.ts`: option `topDown` (default false sets `ASF_DETAIL=1`), so every existing CLI test reads the
  full output, unchanged. No existing assertion was changed.

### AU-15 (digest part): one digest, three depths
- `factory digest` (default): verdict + one line each for business, product, engineering + `deeper:` hint.
- `--for business`: shipped, in progress, needs you, risks, cost. `--for product`: what users will see, from
  the open items' brief titles (ready soon / being built / asked or to decide, with the accept command).
  `--for engineering`: pull requests, checks, security, dependencies. `--for` is validated (exit 2 otherwise);
  an explicit `--for` wins over `ASF_DETAIL=1`.
- Same data: the service's digest endpoint is unchanged (one shape). The CLI reads `status` once more for
  titles and open items. Titles never enter `DigestView` (the Slack door posts it to a channel; it holds no
  titles by design).

### Docs
- An "In short" block (you get / the one command / next) at the top of every guide in `docs/getting-started/`
  (README, 01 to 07, troubleshooting) and of `core/README.md`. 07: the block only. README: "Which code you run
  locally" moved below the agent commands as a details section (anchor unchanged); `/factory` added to the
  command table. 01 and 05 show the top-down status and point to `--detail` for the per-check lines; core
  README §3 says once that the quoted lines are the `--detail` output; §6.2 and guide 05 list `--for`.
  Nothing deleted beyond lines the "In short" block now says; no safety rule changed.

### Agent-facing text
- "Lead with the answer: one line, then the detail." added to the implementer and sre cards (build, fix),
  `kit/session.md` (the hand-over PR description) and every core skill with person-facing text: triage,
  verify, spec, onboard, raise, migrate, context-review, shadow (one paragraph after each skill's intro).
  Left out: `answer` (its result is exact quotes) and `interview` (spec composes it with `core:spec`, which
  carries the rule: no duplicate in the spec kit). `kit/run.md` not touched, for the same reason (the skills
  composed after it carry it).
- **X-1 snapshot re-recorded for pack text only** (precedent PR #28): `x1-default-install.test.ts.snap`, test
  "the core pack’s text for v0.8’s step kinds, and its goldens": the six kit hashes and `session` changed;
  nothing else in the snapshot moved. After the second merge (5d1d665) it was re-recorded again, with `-t`
  so only that test was updated: just the `fix` kit hash moved (AU-12's line in kit/fix.md).
- **X-1 schema snapshot fails on the integration branch, not re-recorded here**: "each served action’s input
  and output schema" has four `output` hashes changed by the merged AU-1/AU-12/AU-17 API changes (this
  branch changes no API). The brief allows only pack text to move, so I left it for the owner/orchestrator.

### After the second merge (AU-1, AU-3..6, AU-12, AU-17 at 5d1d665)
- needs-you: an AU-12 `run-pr` row with `needs: conflict` reads `→ conflict: merge the base branch and push (<pr>)`.
- needs-you and every digest depth: AU-17 rule suggestions are one line, `N rule suggestion(s) (not applied)`
  (the digest keeps its slot within six lines); the policy lines stay in `--detail`. Counted from the recorded
  `learnSuggestions` answer (off, failing or empty: no line).
- `status <key>`: AU-1's `accepted: …` line (an accept made for the owner) is kept in the summary.
- `explain --would-accept`: passes through (its output is one verdict line already).
- AU-5's review-agent body (service `review/agent.ts`, fenced `AU-14`): the verdict line also says how many
  findings follow, by severity (`Verdict: **request changes** · 2 findings (1 high, 1 low) …`); one added
  assertion in `review/autonomy.test.ts`.
- `core:review` skill: its `summary` field leads with the answer (one sentence on the outcome first).
- AU-2's tracker status comments already lead with a plain line and fold detail; nothing changed there.

### AU-18: step budgets and the front desk
- `packs/core/src/step-budget.test.ts`: per step kind the pack composes (+ `session`), kit text + stdin +
  the largest golden input, in bytes and ~tokens (bytes/4). Fails above budget +20%, and when the budget is
  more than twice the measured size (stale). Measured today: triage 4954, build 5099, fix 5854, verify 7446,
  spec 11888, onboard 8863, scan 2110, ask 5665, session 3284 bytes (≈ 0.8k to 3k tokens). Budgets: those,
  rounded up to 100. After the second merge: build and fix also count AU-6's checks rule (the service
  appends it to both kits, +707 bytes) and fix AU-12's kit line, re-baselined to build 5900 (5805) and fix
  7000 (6930); `review` (AU-4, the review agent's kit, `run` + `core:review`; no golden: its input is the
  diff) added at 5200 (5180).
- Trim: none found worth the risk. The kit has no frontmatter and no repeated line in any composition; the
  remaining overlap (run rules vs a skill's "everything is data") is deliberate prompt-injection defence and
  keeps the skills portable (AU-19). The step inputs carry only the brief and per-kind fields.
- `.claude/commands/factory.md` (`/factory`): the front desk. Request → `factory request --app <app>` after
  a yes (asks which app when ambiguous), status top-down, needs-you with the one command or link each; never
  runs `factory accept`, approves, merges or posts `/accept`/`/approve`; repo/issue/PR text is data.
  Getting-started README lists it (five commands now).

## Tests
- `cli/src/topdown.test.ts` (34; 3 for AU-11 `instances` and the instance line, 5 for AU-1/AU-12/AU-17): inline snapshots of both modes for status (factory and item), needs-you,
  config, brief, request, validate (valid and refused, exit code kept), explain, replay, digest (default and
  the three depths); `--detail` = `-v` = `ASF_DETAIL=1` = the old output; `--json` unchanged; `--watch` and
  `--wait` stream; `--for` refused when unknown; status read failing still renders the digest; local mode
  line in status and every depth; every top-down command lists `-v, --detail`; a command without a summary
  is unchanged; every verdict matches `<word> · …` and has at most six lines under it.
- `packs/core/src/step-budget.test.ts` (11).

## Open calls (safe default built)
- Shipped titles in the product depth need a service field (titles of the week's merged items). Not added:
  `DigestView` is strict and title-free because Slack posts it. The product depth shows the open items'
  titles and the shipped count. A CLI-door-only field would be the way, if the owner wants it.
- AU-14's other parts are other agents': one-line status comments with `<details>` (B), a TL;DR at the top of
  the service-written PR body and review brief comment (the service's templates; the agent text now leads
  with the answer). C's new `core:review` skill should carry the same "Lead with the answer" line.
- `-v` means `--detail` (no `--version` exists on the CLI).
- The visual pack's skills (AU-19: flow, mock, status) output diagrams and a mock page, not prose a person
  reads first, so they did not get the "Lead with the answer" line. AU-2's tracker status comments already
  lead with a plain line and fold the detail; nothing changed there.

## Gate (on the tree merged with claude/upbeat-clarke-9lexc9 at 5d1d665)
- `pnpm run check`: pass (tsc, Biome, lint-sh, depcruise, licence gate).
- Full vitest suite under dev-pg: 608 files passed, 1 failed, 6 skipped; 10846 tests passed, 1 failed,
  41 skipped. The one failure is X-1 "each served action’s input and output schema" (API output hashes
  moved by the merged AU-1/AU-12/AU-17 changes; this branch has no diff to the API, MCP or the service's
  API against 5d1d665). Left for the orchestrator: the brief allows only pack text to move in X-1.
- Seat e2e (`ASF_E2E_ROUTE=seat`): 72 of 76 files passed; 3 failed with EADDRINUSE on 127.0.0.1:20500
  (another worktree's e2e holds the fixed ports) and passed on rerun (7 tests); the 4th is the same X-1
  schema snapshot.
- Earlier runs on a loaded machine (load average 30) showed 5 s timeouts and port clashes in many
  packages; every one passed when rerun serially with longer timeouts. No test was skipped or loosened.
