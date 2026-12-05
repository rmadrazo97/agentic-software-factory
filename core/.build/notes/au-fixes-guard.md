# Autonomy review fixes: guard, maskers, tracker comments, visuals, learn (agent Y)

Base: `claude/upbeat-clarke-9lexc9` (098cbb1) merged into this worktree. Items: S-M2, S-L1, S-L2,
S-L3, S-L4, S-L5, S-L7, C-M3, C-L2. The merge gate (S-M1, C-M2, S-L6, C-L1, C-L3, C-L4, C-L5) is
agent X's. No migration. The only edit in X's files: `review/agent.ts` passes `pr.files` to
`recordReviewFindings` (one line, fenced `AU fixes S-L7 (agent Y)`).

## What each item became

- **S-M2 check-weakening bypasses.** `api/src/review-agent.ts` `SUPPRESSION_PATTERNS`: `skipIf`/
  `runIf`, `.todo(` after any chain, `.fails(` (`test-fails`), `//go:build ignore` and
  `// +build ignore` (`go-build-ignore`), `#[cfg(any())]`/`#[cfg(not(all()))]` (`rust-cfg-off`),
  `# nosec`/`#nosec`/`NOSONAR` (`nosec`), `shellcheck disable=`, `@SuppressWarnings`/`@SuppressLint`/
  `[SuppressMessage` (`java-suppress`), `#pragma warning disable` and GCC/clang `diagnostic ignored`
  (`pragma-disable`), `noqa` and `type: ignore` with or without `#`, `istanbul`/`c8`/`v8` `ignore`
  with `-` or spaces. `api/src/paths.ts` `CHECK_CONFIG_PATHS`: `vite.config.*`, `__snapshots__`,
  `*.snap`, `.shellcheckrc`, `.trivyignore`, `.gitleaks*`, `.semgrep*`, `.prettierignore`,
  `turbo.json`, `nx.json`, `scripts/*test*`, `scripts/*verify*`, `bin/test` (the rest of the list
  was already there). Script patterns stay anchored like `scripts/ci*` (an existing test holds
  `src/scripts/ci.ts` out); they also match at the app root (`appFiles`). `pyproject.toml` is
  `check-config` only when a changed line sits in `[tool.pytest|coverage|ruff|mypy…]`: the scan
  tracks TOML table headers in the hunk (and a hunk header's trailing context); a changed line whose
  table the diff does not show is flagged `unknown-table` (fail closed; the file is a dependency
  manifest, so full review already). New kind `weakened-test`: a test file (not deleted) whose
  removed lines hold an assertion or test declaration (`ASSERTION_LINE_RE`: `expect(`, `assert…`,
  `#[test]`, `it(`/`test(`, `@Test`, `def test_`, `func Test`) or whose removed lines outnumber
  added ones. The diff parser now reads headers only before a file's first hunk (a removed `-- x`
  line is no longer taken for a `---` header). Review brief text for the new kind in
  `review/render.ts`. Agent-reviewed: any flag still refuses (unchanged).
- **S-L1.** `&` -> `&amp;` first in `review/render.ts` `inline` (review brief, agent review, `code`)
  and `items/updates.ts` `plainWords`. Other forge writers checked: the PR body keeps model text in
  code fences; the tracker adapter writes fixed fields only.
- **S-L2.** `picked-up`: `detailed` lists the questions; `brief` lists them only when the issue's
  repo is private (`forge.installation(repo).private === true`; unreadable = public) or the forge's
  author of the issue is the item's requester (`requesterId`, else `forgeIdOf(requester)`);
  otherwise "Before we start, we have N questions: see `factory status <key>` or the console."
  The issue's repo: the app's tracker repo when the key has its prefix (`appTrackerRefs`), else
  `deploy.tracker.repo`. `UpdatesDeps` gains optional `forge` (absent: public). The rule accept line
  no longer carries the control-repo commit (status and the review brief keep it).
- **S-L3.** `tracker-github/src/mapping.ts` `parseAcceptSignals`: a `labeled` `factory:accept` is
  dropped when an `unlabeled` of that label follows (later, or same second and later in the list;
  anyone's removal; an unreadable removal time drops all). Binding: `TrackerUpdateStore`
  gains `updateClaimedAt` (reads `tracker_updates.posted_at`); `intake/auto-accept.ts`
  `announcedAtOf` and `trackerAcceptFor({ announcedAt })`: with `tracker.updates` on, a signal must be
  at or after the claim of the current version's `picked-up` comment (`v<version>`), else
  `no-owner-signal`; not announced yet = `not-announced` (refused). Off: the draft time binds as
  before.
- **S-L4.** `api/src/visuals.ts`: references (numeric, and a fixed list of named ones incl. the
  URL-punctuation names) and CSS escapes decoded (twice) before the scan; `image-set(` refused
  (`html-image-set`); every URL attribute refused whatever its value (`html-external-url`:
  `src`, `href`, `srcset`, `xlink:href`, `action`, `formaction`, `poster`, `background`, `data`,
  `ping`, `cite`, `longdesc`, `manifest`, `codebase`, `usemap`, `lowsrc`, `dynsrc`, `imagesrcset`);
  an unknown named reference refused (`html-entity`); tag and attribute allowlists
  (`html-tag`, `html-attribute`; `aria-*`/`data-*` allowed; `xmlns` only the SVG namespace on
  `svg`; `<?`, CDATA and any `<!` but a comment opener and `<!doctype html>` refused; no `use`,
  `image`, `foreignObject`, `animate`). `<base`, `<meta`, `<form` were refused already. A
  numeric reference too long for `parseInt` no longer throws. `visualProblem`'s doc and
  `docs/getting-started/07` say every rendering surface must send `VISUAL_HTML_CSP` in a sandboxed
  iframe. `packs/visual/skills/mock/SKILL.md` updated (no `href="#"`, no `<img src>`; allowlists).
- **S-L5.** `APT_PACKAGE_RE` = `^[a-z0-9][a-z0-9+.-]{0,61}[a-z0-9]$` in `api/src/toolchains.ts`,
  `vm/toolchain.sh` and the factory JSON schema (no generated type holds patterns).
- **S-L7.** `lessonArea(path, appRoot, changed?)`: with `changed`, a top folder is kept only when a
  changed path (app-relative) has it, else `other`. `recordReviewFindings(d, run, findings,
  changed = [])` passes it (absent = no folder kept, fail closed); `review/agent.ts` passes
  `pr.files`.
- **C-M3.** `REVIEW_FINDING_CATEGORIES` and optional `category` on `ReviewFindingSchema`;
  `findingCategoryOf` (api `learn.ts`): the named category, else from the file's path class
  (`check-config` -> `check-weakening`, test path -> `tests`, dependency manifest -> `dependencies`,
  Markdown/text or `docs/` -> `docs`, else `other`); learn uses it. `packs/core/skills/review/SKILL.md`
  output contract and example carry `category`. A test holds the two category lists equal.
- **C-L2.** `items/updates.ts` EVENTS gain `conflict.needs_you` ("This change clashes with newer work
  and needs someone to sort it out", ref `conflict:<head12>`) and `followup.created` (hand-over,
  run cancelled: "The changes you asked for go on in a new request, KEY", ref
  `handover-<pr>-<head12>`). Their claims reuse the store's kinds `needs-you` and `failed`
  (`claimKindOf`), so no migration.

## Tests (each fix has a regression test)

- `service/src/gates/check-weakening.test.ts` (new): every new marker, path, pyproject case and
  weakened-test case; ordinary lines/paths stay unflagged.
- `service/src/items/updates.test.ts`: `&` escaping; rule line without commit; unposted questions
  text; `updateOf` question rules (public/CLI-filed, unreadable visibility, other author, private,
  requester = author, detailed); issue repo routing; conflict and hand-over updates and claims.
- `service/src/review/render.test.ts`: `inline` escapes `&` first.
- `tracker-github/src/accept-signals.test.ts`: unlabel withdraws (fake server and parser cases).
- `store/src/tracker-updates.test.ts`: `updateClaimedAt` (pg).
- `service/src/intake/auto-accept.test.ts`: `announcedAt` binding, `not-announced`, off as before,
  `announcedAtOf`.
- `api/src/visuals.test.ts`: 29 new refusals, allowlisted page kept, huge reference does not throw.
  The fixture page lost its `href="#paid"` and `<img src="data:…">` (now refused cases).
- `service/src/learn/learn.test.ts`: area bound by changed paths, fail closed without them,
  derived categories, category schema. The existing findings case now passes the changed paths.
- `api/src/toolchains.test.ts`: package-name ending; script and API regex equal.

## Gate

- `tsc -b`: clean. Biome: clean after `lint:fix` (formatting only).
- Under dev-pg: `@asf/api`, `@asf/service`, `@asf/store`, `@asf/spec`, `@asf/cli`: 5260 passed,
  1 skipped, 1 failed: `replay/replay.test.ts` "the fix passes 3 of 3" timed out at 5 s under load
  average 11 (four agents); alone with a longer timeout it passes in ~7 s. It touches none of this.
  `tracker-github` + `seams`: 294 passed, 2 skipped. Kit: 118 pass, 2 skipped.
- `pnpm run check`: ok (build, Biome, lint-sh 26 files, depcruise 1581 modules, licence gate).

## Open calls

- S-L5 as written refuses `g++` and `libstdc++…` (a trailing `+`): `build-essential` covers `g++`.
  If the owner wants `+` endings back, only a trailing `-` (apt's "remove") must stay refused.
- S-L3: with `tracker.updates` on, a draft whose "picked up" comment was never posted (updates
  switched on after the 24 h sweep window, or a post that keeps failing) cannot be accepted from
  the tracker; the CLI accept still works.
- S-L2: an app tracker in a private repo lists questions in `brief`; a public control tracker with a
  CLI-filed issue shows the count only (the requester reads them in `factory status`).
- S-M2: the pyproject table is read from the diff only; a change far below its table header is
  flagged `unknown-table` (noise on a file that is full review anyway).
