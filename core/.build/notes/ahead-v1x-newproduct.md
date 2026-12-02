# ahead-v1x-newproduct: the new-product pack (plan v1.x, module NPR)

Owned: `packs/new-product/**`. State: `tsc -b` passes; Biome passes; dependency-cruiser passes; `pnpm --filter @asf/pack-new-product lint:pack` prints `pack lint: ok`; tests 75 (lint.test.ts and pack.test.ts). No new npm dependency (api, yaml, zod from the catalog). No contract change.

## Where it sits, and the switch
- The plan's card puts the skill at `packs/core/skills/new-product/`. This build is a separate pack, `packs/new-product/` (`@asf/pack-new-product`, `pack.yaml` name `new-product`), as the task asked: it is off unless `.factory/factory.lock` pins the alias `new-product` (plan §8 call 8's alternative; inv-X-3: a core-pack update cannot switch it on). The skill's full name is therefore `new-product:new-product`, not the design's `core:new-product`. The coordinator or owner picks one; moving the folder into core is a copy plus dropping `pack.ts`'s switch.
- `newProductPackFor(lock, root?)`: null when the lock has no own `new-product` key (no file is read; a test mocks `node:fs` and sees zero reads on import and on an unpinned lock). A present key that is not a `LockedPack` (tag or full SHA ref, 40-hex commit, `sha256:` content hash, https source, no extra keys) throws `PinError`; pinned text the lint would refuse throws `PackError` (inv-X-4: on and misconfigured fails closed and names itself). Unlike `@asf/pack-core`, nothing loads at import.
- `root` is where the pinned tree was installed. Fetching the tree at `commit` and checking `contentHash` is the general packs mechanism of a later rung, not this pack's job.

## Content (skills/new-product/)
- `SKILL.md`: the path (pitch, accounts, scaffold, onboard, skeleton, baseline, go-live) with its human gates, the pitch interview with the twelve fixed lines, screening, loading `references/stack-<id>.md` from the first word of the `Stack` line, specs 1 and 2, and "what a run never does".
- `templates/pitch.md`: the twelve design lines as `- <Line>: <prompt>`; `templates/HANDOVER.md`: accounts and owners, plans and prices against the ceiling, deploy, rollback and restore, exit (one line per bought service), open items.
- `references/stack-nextjs.md`: Next.js + TypeScript + Postgres, Render by default (committed Dockerfile and `render.yaml`, auto-deploy off and the client's CI calls the deploy hook, previews with expiry, skeleton shape, baseline notes, rollback pauses auto-deploy, `pg_dump`/`pg_restore` into a new instance, vendor knowledge as doc links).
- `checklists/baseline.md` and `checklists/go-live.md`: the design's items; every go-live item is marked `(person)` or `(run)`.

## Lint rules (one line each)
- Every skill file: hidden text, control characters, model/harness vendor names, placeholders (`{{`, `${`, TODO...; template prompts are `<like this>`), 16 KiB cap, as in the core pack (re-implemented: pack-core does not export its text rules).
- `vendor-installer`: package-runner skills/wizard/tool-server packages (`npx skills ...`, `npx @x/wizard`, `pnpm dlx ...`), `<vendor> agent setup|install|init`, `skills add|install`, `plugin add|install`, download piped into a shell. Refused anywhere, even inside a "do not" sentence: the skill states the ban in words.
- `tool-server`: any `mcp` token (`MCP`, `.mcp.json`, `mcpServers`, `x-mcp`), "Model Context Protocol", `context_servers`. The skill text never needs the word; registration is service config.
- `stack-name` (NPR-1, decision 29) on `SKILL.md` only: frameworks, languages, databases, platforms, bought services; ordinary-word names (`Render`, `React`, `Rails`, `Fly`...) only as capitalised, so `SKILL.md` avoids them at a sentence start. Forge names also banned in `SKILL.md` only.
- Drift checks: `SKILL.md` names every pitch line in backticks and every checklist and template path (`pitch-lines`, `skill-files`); the pitch template holds exactly the twelve lines, all unanswered; each reference has the eight `##` sections and `stack:` equal to its file id; each checklist covers the design's terms and has only `- [ ] ` items; the handover template has its six sections; only known files may sit in the skill folder (`unknown-file`), and the pack has one skill.
- Goldens: `golden/pitch/<case>/{pitch.md,expected.json}`, 11 cases, at least one per outcome (`standard`, `questions`, `off-path`, `off-list`, `invalid`), compared with `screenPitch`. Screening order: invalid, then off-path (a `yes` on regulated or mobile stops before any question), then questions (any unanswered line), then off-list (no reference for the stack's first word), then standard. A test shows a second stack is one file: adding `stack-rails.md` moves only the off-list golden.

## Workspace wiring outside the folder (needed for the package to build and test)
- `core/pnpm-workspace.yaml`, `core/vitest.workspace.ts`, `core/tsconfig.json`: add `../packs/new-product`. `core/package.json`: `lint`, `lint:fix`, `depcruise` cover it. `core/.dependency-cruiser.cjs`: `FIRST_PARTY` and the dist exclude match `packs/(core|new-product)`. `core/pnpm-lock.yaml`: the new importer only. See `requests/ahead-v1x-newproduct.md`.

## Not done / manual
- CI: `.github/workflows/core.yml` runs `lint:pack` for the core pack only; a person adds the same step for this pack (always-human path).
- `E-NPR-a` (onboard skips history on a scaffolded fixture; a skeleton spec opens a pull request) needs `core:onboard` and v0.3's Spec route: not here. The existing rules it reruns (no run before `Policy.apps`, no push under `.github/**`) are the service's; a test here only asserts the api still classes `.github/**` and `CODEOWNERS` as forbidden.
- Stack reference claims about Render (deploy hooks, Blueprint export, preview expiry, rollback pausing auto-deploy) follow the design's S-383 and the public docs as known; the owner's dry run checks them.
