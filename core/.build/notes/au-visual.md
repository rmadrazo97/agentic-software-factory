# AU-19: visual pack (Mermaid and HTML visuals)

Agent J, tag `visual`. Builds on D2's AU-8 (`claude/upbeat-clarke-9lexc9`, merged in).

## What is built

- **Pack `packs/visual/`**: `pack.yaml` plus three portable Agent Skills (`flow`, `mock`, `status`),
  frontmatter `name` and `description` only, each with an `## Output contract` (kind, name, file
  name, limits, refused constructs, an example that passes the service's checks). Not a workspace
  package; published and pinned like new-product.
- **api** `src/visuals.ts`: `Visual`/`VisualsSchema`, `VISUAL_LIMITS` (3 per step, 6 per item,
  Mermaid 16 KiB / 200 lines, HTML 60 KiB), `visualProblem(v)` (the sanitizer: refuses `<script`,
  `on*=`, `javascript:` (entity-decoded), external `src`/`href`/`action`/`srcset` (`http:`, `https:`,
  `//`), `<iframe`/`<object`/`<embed`/`<link`/`<meta`/`<base`/`<form`, `@import`, `url(` to anything
  but `data:image/`; Mermaid: known diagram type, no HTML, `click`, URLs, `%%{init}`, frontmatter),
  `visualOutputJsonSchema(kind)`, `splitVisuals`, `VISUAL_HTML_CSP`, `VISUAL_RAW_HEADERS`,
  `VisualStore`, `ItemVisualsView`, `mermaidBlockFor(item)`, `visualMermaidBlock(v)`.
  `ADD_ON_PACKS` gains `visual`; `EffectiveConfig.addOnPacks.visual`.
- **spec**: the pin is resolved like new-product (both or neither of factory.yaml and the lock, same
  git and ref, URL in `packs.allow`). `apps.<app>.skills` (AU-8) accepts `visual:<flow|mock|status>`
  only while `packs.visual` is declared (`app-skill.pack` otherwise). `appSkillRefsFor` drops
  `visual:` refs so AU-8's own steps never see them.
- **store**: migration `20261209000000010_visual.sql` (`item_visuals`: per item and name, pointing at
  a `run_text` row of kind `report` with `ON DELETE CASCADE`, so it expires with run text, 30 days).
  `visualStore(db)` on `PgStore.visuals` (`put` trims to 6 per item; `list` reads unexpired only).
- **service**: `PackSource.loadVisual` (allow, commit, hash; cached); apply refuses a version whose
  pin does not load (`pack.visual-<check>`). The executor, for `triage` and `spec` of an app that
  lists visual skills, appends the skill bodies to the kit and launches with the schema plus an
  optional `visuals` (`visualsOffered: true` on the result). Triage and spec split `visuals` off
  before the strict parse; `recordVisuals` checks, masks, re-checks and stores, and never fails the
  brief or spec (`visual.stored` / `visual.dropped` / `visual.unstored` / `visual.store_failed`).
- **HTTP**: `GET /v1/items/<key>/visuals` (JSON, nosniff, no-store) and `GET
  /v1/items/<key>/visuals/<name>` (raw body; `text/html` or `text/plain`; CSP `default-src 'none';
  style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox`, nosniff,
  no-referrer, CORP same-origin). Same guards as every route (loopback, Host, no Origin, door
  token, `status` permission). Not found while unpinned; hidden like the brief (`mayShowBrief`).
- **Docs**: `docs/getting-started/07-optional-modules.md`, section "VIS" and a row in "At a glance",
  fenced `AU-19`, with the console follow-up.

## The switch

Off unless **both**: `packs.visual` pinned (factory.yaml and lock), and the app lists
`visual:<name>` in `apps.<app>.skills`. Absent, nothing is read, the schemas and kit text are
byte-identical, the routes read as not found, and the X-1 default-install snapshot is unchanged.

## For B (status comments)

- `mermaidBlockFor(item: {state, reason?})` from `@asf/api`: pure, fixed text, a fenced
  ```` ```mermaid ```` flowchart from Asked to Shipped with the current status marked (`:::now`) and a
  failed/cancelled stop. Always safe to post.
- `visualMermaidBlock(v)` fences a stored Mermaid visual. Model text: post only with
  `tracker.updates: detailed`, never for a private item, and only from `ctx.visuals.list`.

## Tests

- api `visuals.test.ts`: each sanitizer construct (one case each, plus entity and case tricks), size
  and count caps, Mermaid rules, `splitVisuals`, the output schema, headers, `mermaidBlockFor`.
- spec `pack/visual.test.ts`: the shipped pack loads (and only 4 files ship), output contracts,
  portability, the examples pass `visualProblem`, a switch key is refused, the pin through
  validate, attachment via `apps.<app>.skills`.
- service `packs/visual.test.ts` (attach rules; off reads nothing; fail closed), `visuals/visuals.test.ts`
  (pure checks; on the real store: stored masked, expiry, unoffered `visuals` still fails the item,
  bad list never fails the brief), `visuals/http.test.ts` (JSON, raw with CSP, refusals, unpinned 404,
  not bound without the option).
- Updated (additive, commented): `v1x-wave23.test.ts` `ADD_ON_PACKS` list; store
  `initial-migration.test.ts` table list.

## Open calls

- Attachment is per app on purpose (the owner's "modular"): a pin with no app listing does nothing.
- A pinned pack that fails to load refuses `triage`/`spec` starts for attached apps (`preflight:
  visual-pack`), matching new-product's fail-closed choice.
- The GET routes are bound whenever the service has a store; they 404 unless pinned.
- No visuals on status moves themselves yet: B posts `mermaidBlockFor` per move; HTML mocks are
  re-made at `spec`. The console board (asf-gui) is a follow-up: Mermaid rendered by the console
  (`securityLevel: 'strict'`), HTML only in `<iframe sandbox="">`.

## Gate

Run on a machine shared by five agents (load average 25 to 35 on 4 CPUs), so many 5 s test
timeouts and fixed-port clashes came from other agents' runs, not from this change.

- `pnpm run check`: green (tsc build; biome over 1,813 files; lint-sh; depcruise, 1,515 modules and
  no violations; licence gate ok).
- Full vitest under dev-pg: 10,268 passed, 89 failed, 41 skipped (10,398). Seven failures were
  real: the store tests that list every migration (`*-migration.test.ts` counts, `launch` and
  `v1x-wave2` lists). They are updated additively and fenced AU-19, and now pass. The other 82 were
  60 timeouts at 5 s, 11 `EADDRINUSE` on the e2e fixed ports, 1 `ENOTEMPTY` in temp cleanup and 1
  digest clock tick ("1m12s" vs "1m13s"). Every failing file was rerun: with a diagnostic
  `--testTimeout=180000` and the ports free, all pass (24 files with 213 tests, 21 files with 378
  tests, and the last 2 files with 5 tests). No test or config was changed for this.
- Seat e2e (`ASF_E2E_ROUTE=seat`, project `@asf/e2e`, 76 files): 178 passed, 28 failed, 2 skipped.
  The failures were 20 timeouts, 7 `EADDRINUSE` and 1 digest tick; all of those files pass on the
  rerun above. `x1-default-install.test.ts` passed, with its snapshot unchanged (no file under
  `e2e/` changed).
- Targeted AU-19 runs: api 70, spec 744 (the visual file 18), service visual files 21; all pass.

The coordinator should rerun the full suite and the seat e2e on a quiet machine after merging.
Other AU migrations will touch the same migration-list lines; each adds `+ 1` and one name.
