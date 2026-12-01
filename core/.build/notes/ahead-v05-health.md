# ahead-v05-health: `@asf/code-health` (v0.5 Gates, built ahead)

Sources: `docs/poc/plan-v0.5.md` (3.4, 3.5, 3.6, §5, inv-42 to 46, CH-1) and `docs/code-health/README.md` §1 and §2.
Contract changes requested: `.build/requests/ahead-v05-health.md`.

## What is in the package
- `src/ratchet/**`: the comparison step of the `code-health` job (inv-44). It uses Node built-ins only, so V5-10 can bundle it as `compare.mjs`; `parsers.test.ts` enforces this. Entry: `runRatchet()` and the CLI `main.ts` (exit 0 pass, 1 fail, 2 usage; writes `$GITHUB_STEP_SUMMARY`).
- `src/automerge.ts`: `autoMergeReport()` (3.6), a pure function, and `dependencyManifestHits()`.
- `src/proposed-contract.ts`: the api and context pieces of plan §5 that this package needs.

## Ratchet design (choices marked *(ours)* are this package's)
1. **Merge base, not tip.** `git merge-base <base> <head>`. When there is none (unrelated histories, a shallow clone, an unknown ref or a ref that starts with `-`), the result is red `no-base`. A merge base is always reachable from the protected branch, so the head cannot pick a config it controls.
2. **Config from the merge base only.** The job copies the merge base's `.github/code-health/` (regular files only) to a temp folder outside every tree. It parses `ratchet.json` strictly, and each tool gets an explicit config path from that copy. A missing file is `no-config` and a bad one `bad-config`. A config the head adds or edits is never read.
3. **Three disposable worktrees** (hooks off, literal pathspecs):
   - **base**: the merge base;
   - **head**: the head, with its *protected* files replaced by the merge base's versions, or deleted where the merge base has none. Protected files are `.gitignore`, `.ignore`, `.gitattributes`, `.eslintignore`, `.prettierignore`, `.jscpdignore`, `.editorconfig` and `package.json`, at any depth;
   - **head-as-is**: built only when the head changed a protected file.

   *Stripped* files are removed from all three trees: `biome.json[c]`, `.biome.json[c]` and `.jscpd.json` at any depth, plus `.github/code-health/**`. This turns discovery off whatever the tool supports.
4. **Fail rules** (`compare.ts`):
   - Per tool and per rule, `head > base` is `rule-up`. A rule absent or at 0 at the base and above 0 at the head is `rule-new`. Rules never net.
   - Any tool failure on any side is red: missing binary or config, a version other than the pin, a crash, a timeout, output that does not parse, or a tool-level diagnostic.
   - `head-files-hide` *(ours)*: a rule lower in head-as-is than in head. The head's own ignore file or manifest hides findings; merging it would lower every later base. This is how plan inv-44's "a head that adds a .gitignore or tool-ignore entry over a file with warnings" becomes red; with only the overlay it would be green.
   - `overlay-unsafe`: a restore whose parent is a file or symlink in the head.
   - A report-only tool (clones for the first month) goes to `notes` and never fails.
5. **Biome** (`lint --reporter=json --max-diagnostics=none`):
   - Counted per diagnostic category. `parse` errors are counted *(ours)*: a syntax error hides that file's warnings. `summary/skipped` is counted too.
   - The summary must match the diagnostics and `diagnosticsNotPrinted` must be 0. A `configuration` or `internalError` category is `tool-error`.
   - **Found while testing:** Biome resolves `vcs.root` from the config's folder. With the config outside the tree it exits on `internalError/fs`. The job therefore passes `--vcs-root=<tree>`.
6. **Suppressions:** `biome-ignore`, `-all` and `-start` are counted per category (`-end` is not) in every tracked Biome-type file of the measured tree, including files the ignore rules skip. This means ignore files cannot hide them.
7. **jscpd** (5.4.3, Rust engine): `--config <copy>/.jscpd.json --reporters json --output <scratch>`, counted per format (`clones/<format>`). The per-format numbers must add up to the total. The semantic mode is never passed.
8. **Tool environment** is built from nothing: `PATH`, an empty `HOME`, `NO_COLOR`, and git system and global config off. The summary prints only fixed words, numbers, commit IDs and rule keys that pass a plain-key pattern; it prints no paths and no tool output.

## Auto-merge report
- The tier is taken as given: a full-review tier, or any reason, means `not-approve-merge`. A status counts as green only if every entry with that name is `success`.
- `factory/verify` (`verify-not-pass`) and `diff-coverage` (`coverage-unknown` or `coverage-red`) are built-in checks, whether or not `require` lists them.
- Missing or bad facts add `data-unavailable` and are read as the worst case.
- `apps: null` means every app (the spec: "omitted means every app"). If the owner prefers that an omitted list blocks, the change is one line.

## Tests (161; 4 need `ASF_JSCPD_BIN` and are skipped without it)
- `run.test.ts` (fake tools that honour `.gitignore`, a nested `biome.json` and `package.json`, and print the real formats) covers inv-44:
  - green: equal, lower, docs only, a manifest edit that hides nothing;
  - red: up, new, one rule down and another up, an added suppression, a parse error, a `.gitignore` entry over a file, a nested `.gitignore`, a `package.json` ignore entry, an edited config (Biome's or `ratchet.json`), a nested `biome.json`, a crash at the head or the base, unparsable output, a timeout, a missing binary, a version other than the pin, no merge base, no config, a bad config, a missing tool config, a symlinked parent;
  - merge base against tip, both ways and after merging main into the branch;
  - worktrees and temp folders are removed afterwards.
- `real-biome.test.ts`: the same key cases with the workspace's Biome 2.6.9.
- `real-jscpd.test.ts`: run locally with jscpd 5.4.3 installed in a scratch folder; all 4 passed.
- `automerge.test.ts`:
  - one test per blocker (a test checks that the list is complete);
  - inv-42 as an exhaustive sweep: 108 fact sets times 6 verify outcomes, the blocker set always contains the `pass` set, extra green statuses change nothing, and a missing verify status blocks;
  - inv-46 table: missing, pending, neutral, failure and garbage;
  - `dependency-manifest` under `paths: ['**']`, and scenario (bb).
- `interplay.test.ts`: the gate's verdict feeds the report as the `code-health` status. A dependency added to `package.json` gives a green gate and the report still blocks on `dependency-manifest`.

## Formats recorded (fixtures)
- `fixtures/biome-2.6.9.json`: real output of `biome lint --reporter=json` (2.6.9, the workspace pin; durations zeroed).
- `fixtures/jscpd-5.4.3.json`: real `jscpd-report.json` from jscpd 5.4.3 (MIT, `npm view jscpd`, installed with `--ignore-scripts` in a scratch folder, not in the workspace).

## Known limits (for the owner, CH-1)
- **Moving code into an excluded path** that the merge base already ignores (base `.gitignore` or base tool config) lowers the gated count. Catching this needs per-file accounting; not done.
- **Old merge base, stricter main.** A branch cut before a stricter config was merged is judged by the older config, because config comes from the merge base, as the plan says. Its findings then become base for later PRs. Taking config from the base tip instead would close this; the plan says merge base.
- **jscpd skips files over its size limit**, so padding a file could hide clones. Clones are report-only; set `maxSize` in the base `.jscpd.json` when they become a gate. Biome reports oversize files as a diagnostic, so they are counted.
- **Suppressions are text-matched**: a string that contains `biome-ignore lint/x` counts. This can only cause a false red, never a hidden suppression.
- **`git merge-base` takes git's single best merge base** for criss-cross histories.
- **Run time on a large repo is CH-1's question.** A run takes 3 tool runs per tool (base, head, and head-as-is only when a protected file changed). The fixture repos run in under a second each.
- **Not built here:** the workflow template, `compare.mjs` bundling (V5-10), onboarding gap codes (V5-8), and heartbeat number 8 (V5-9).

## Checks
- `tsc -b packages/code-health`: ok.
- `pnpm run lint` (Biome + shellcheck): ok.
- `pnpm run depcruise`: ok, 0 violations.
- `vitest --project @asf/code-health`: 161 passed, 0 failed, with `ASF_JSCPD_BIN` set; 157 passed and 4 skipped without it.
- Workspace changes outside the package: the `pnpm-lock.yaml` importer entry only.
