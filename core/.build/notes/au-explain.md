# AU-20: feature explainer ("AI by Hand" style)

Agent K, tag `explain`. Builds on AU-8 (`claude/upbeat-clarke-9lexc9`, merged in) and AU-19's
visual pack and store.

## What is built

- **Skill `packs/visual/skills/explain/SKILL.md`**: portable Agent Skill (frontmatter `name`,
  `description`). The agent writes data only, `explain.json`: `{version: 1, title, summary ≤300,
  root}`; a node is `{id slug, label ≤40, kind block|step|join|io|store|external, explain ≤600,
  detail? ≤1200, refs? [{file, start, end}], children?, flow? [{from, to, label?}]}`; ≤80 nodes,
  depth ≤5; no refs at triage/spec, refs after the build.
- **api `src/explain.ts`**: zod schemas (depth-unrolled, so the JSON Schema has no `$ref`),
  `EXPLAIN_LIMITS`, `explainProblem(raw, {prFiles})` returning `{rule, at}` (rules: `unknown-field`,
  `too-long`, `too-deep`, `too-many-nodes`, `html`, `markdown-link`, `url`, `mention`,
  `unsafe-char`, `line-break`, `duplicate-id`, `flow-endpoint` (siblings only), `flow-self`,
  `flow-duplicate`, `too-many-refs`, `ref-path`, `ref-range`, `ref-without-pr`, `ref-not-in-pr`, …),
  `withExplainOutput`/`explainOutputJsonSchema`, `splitExplain`, `embedJson` (escapes `<`, `>`, `&`,
  U+2028/9), `StoredExplainSchema`, `ExplainViewSchema`. `visuals.ts` (AU-20 block): stored kinds
  gain `explain`, step kinds gain `verify`. `app-skills.ts`: `visual:explain` attachable.
  `client.ts`: optional `explainPage(key)`.
- **store**: migration `20261209000000014_explain.sql` widens `item_visuals` checks (`kind`
  `explain`, `step_kind` `verify`, bytes ≤160 KiB) and adds `item_visuals_verify_explain` (verify
  rows are explain only). The VisualStore refuses non-explain kinds at verify.
- **service `src/visuals/explain.ts`**: `explainKitFor` (skill body + where-to-write text; verify also
  lists the PR's changed files); `recordExplain` (never throws: check, mask, re-check, read the code
  from the forge at the PR head with `readPathsAt`, 3 lines of context, 64 KiB cap, hidden characters
  marked on their line, store as visual `explain`); `itemExplain` (re-validated read, hidden like the
  brief); the viewer (`explainViewer`, `renderExplainPage`, `explainPageHeaders`). Executor offers
  `explain` (`explainOffered: true`) to triage, spec and verify (not the review agent, not replays).
  Triage, spec and verify split it off before their strict parse.
- **HTTP**: `GET /v1/items/<key>/explain.json` (JSON, nosniff, no-store) and
  `GET /v1/items/<key>/explain` (page; CSP `default-src 'none'; script-src 'sha256-…'; style-src
  'sha256-…'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox
  allow-scripts`, nosniff). Same guards as every route.
- **CLI**: `factory explain-feature <key> [--open]` writes the page to a new 0600 temp file, prints
  the path, `--open` opens the browser (no shell).
- **Viewer**: `packs/visual/viewer/explain.html` (canonical) and the byte-identical
  `core/packages/service/static/explain.html` (served; a test enforces equality). Vanilla JS, inline
  SVG/CSS, no external URLs, all strings via textContent. Nested boxes with longest-path layering,
  arrows (back edges in right lanes), joins, expand in place, zoom −/100%/+/Fit, "↵ Enter to open"
  hint, breadcrumbs, "Details for engineers", keyboard (Enter/Space/Esc/arrows/+/−/0), light/dark,
  stacks at ≤820px. Biome-clean.
- **Demo**: `packs/visual/viewer/render.mjs <explain.json> [--code-root <dir>] > out.html` (same
  hashing and embedding as the service); `packs/visual/examples/autonomy.explain.json` (30 nodes,
  real refs into `core/packages/service/src`) and the rendered `autonomy.explain.html`;
  `packs/visual/viewer/explain.schema.json` (generated).
- **Docs**: guide 07, section "EXP" and a row in "At a glance", fenced `AU-20`.

## The switch

Off unless both: `packs.visual` pinned and `visual:explain` in `apps.<app>.skills`. Absent: no
schema or kit change, routes not found, X-1 snapshot unchanged.

## Open calls

- **Verify writes the built explainer**, not the review agent (kept independent) nor session
  reviews: verify already reads the diff at the head, runs once per head, read-only.
- The service serves its own copy of the viewer, never script from a pinned pack.
- Console embedding (asf-gui) not done: the page is standalone; an iframe would need
  `sandbox="allow-scripts"` only.
- Migration count tests count from the folder; counts not bumped.

## Tests

- api `explain.test.ts` (49): each schema refusal, caps, ids, flow siblings, refs outside PR files,
  ranges, `embedJson`.
- service `visuals/explain.test.ts` (21, DB): offer only with the switch, checks and masking, code
  read from the FakeForge at head (not agent text), hidden-character marking, viewer file equality,
  CSP hash equals the shipped script/style, escaping string check, `render.mjs` equals the service,
  triage end to end on the real store.
- service `visuals/explain-http.test.ts` (5): routes, guards, headers; Chromium (Playwright): a
  hostile label renders as text, nothing runs under the CSP, expand in place, highlighted lines.
- cli `explain-feature.test.ts` (3); spec `pack/explain.test.ts` and `pack/visual.test.ts` (pack
  ships the skill and viewer files).

## Gate

- `pnpm run check`: green (build, Biome incl. the viewer HTML, lint-sh, depcruise 1,588 modules no
  violations, licence gate ok).
- Full vitest under dev-pg (`pnpm test`): 10,939 passed, 5 failed, 41 skipped (10,985). Two were
  real and fixed additively (fenced AU-20): the CLI catalogue's list of local commands
  (`explain-feature`) and the launch-migration ordering list (migration 014). One was a 5 s
  timeout in `replay.test.ts` under load. A rerun of those three files passes (73 tests).
- Seat e2e under dev-pg: 204 passed, 2 failed, 2 skipped (208). The two are X-1 (served output
  hashes of `status`, `digest`, `needsYou`, `getStepInput`, and the core pack's `fix` kit text).
  **Inherited, not from AU-20:** with the package sources reverted to the base commit the same
  two cases fail with byte-identical hashes (AU-4's open item 1 plus later kit-text changes). AU-20
  changes no X-1 hash. The snapshot was not updated (that is the coordinator's call).
- Screenshots (Chromium, deviceScaleFactor 1): `shot-3-fix.png` (main), `shot-4-accept.png`,
  `shot-5-phone.png`, `shot-6-dark.png` in the session scratchpad; no console errors.
