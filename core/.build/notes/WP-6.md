# WP-6 Core pack: notes

Owned: `packs/core/**` except `package.json` (unchanged) and `tsconfig.json` (unchanged).
State: `tsc -b` passes; Biome passes; dependency-cruiser passes; `pnpm --filter @asf/pack-core lint:pack` prints `pack lint: ok`; tests 41 (pack 10, lint 31).

## Layout
- `pack.yaml` (kind Pack), `agents/implementer.md` (Agent frontmatter + 30-line role card), `skills/{triage,verify}/SKILL.md` (Agent Skills frontmatter `name`, `description`), `kit/{triage,run,change,fix,session}.md`, `kit/stdin.yaml`, `golden/<kind>/<case>/` (not shipped).
- `src/index.ts` exports `corePack: CorePack` plus `loadCorePack(root?)`, `lintPack(root)`, `PACK_ROOT`, `PackError`, `PackProblem`, `formatPackProblem`, `PACK_RULES`.

## Choices (one line each)
- Text lives in Markdown/YAML files read at import (from `src/` or `dist/`, both one level below the pack root), not in TS strings, so the shipped files are what the lint checks.
- `loadCorePack` runs every shipped-file check of the lint and throws `PackError` on any problem: the service fails closed on a bad pack instead of sending it to runs. Golden cases are lint-only.
- `kitText` composition (`src/layout.ts` `KIT_COMPOSITION`): triage = triage kit + triage skill; build = run + change + role card; fix = run + change + fix + role card; verify = run + verify skill. `sessionKitText` = session kit only (no role card: the person drives).
- `PackAgent.card` and `PackSkill.body` are the Markdown bodies without frontmatter.
- `triageStdin(req)` = fixed two-line prefix ending in `----- REQUEST -----`, then the request verbatim to the end of input. No closing delimiter, so text inside the request cannot close it early.
- Vendor names: model/harness/model-vendor names are banned in all pack text (the kit is shared by every harness type); forge names (`github`…) are banned only in the role card and skills. Kit text therefore says "agent or harness settings folder" instead of naming `.claude/`; the lint checks the change kit lists every other `FORBIDDEN_PATHS` entry.
- Role card lint also requires the five design sections as `##` headings and refuses `spec.tools` (tools are per deployment).
- Skill drift check: each skill must name every field of its output shape (nested too) in backticks, and each ```json example in it must parse against `STEP_OUTPUT_SCHEMAS`.
- Golden verify pairs are also checked against the verify skill's own rules (one row per criterion, in order, copied exactly; `pass` needs all `yes`, no truncation, no failed/pending check; any `no` means `fail`).
- Session kit tells the person's agent to write done/next in the pull request description, not "into the brief" (attended design): v0.1's session token is read-only.
- Golden outputs are hand-written (no model run here), including a prompt-injection triage case and an injected-diff verify case.

## Not done / for the coordinator
- Request `requests/WP-6.md`: add `pack.yaml` to `packs/core/package.json` `files` (the loader reads it).
