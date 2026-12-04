# v1.x: onboarding secret-scan fixtures (issue #24), X-1 snapshot update

`core/e2e/src/x1-default-install.test.ts` pins what the default install serves (inv-X-1). Issue #24
changes the core pack's onboard text and adds a golden case on purpose, so one of its snapshots was
re-recorded, deliberately and alone:

- Updated: "the core pack's text for v0.8's step kinds, and its goldens" (`vitest -u -t "the core
  pack"`, seat route). The diff is three lines:
  - `stdin.onboard`: new hash. The onboard skill text (`packs/core/skills/onboard/SKILL.md`) now says
    what a `fixture` line is and that `secretFindings` counts `findings` only.
  - `goldens`: two new entries, `golden/onboard/fixture-hit/input.json` and
    `golden/onboard/fixture-hit/output.json`.
- Not updated: "each served action's input and output schema, and each MCP tool's listed schema".
  It matches unchanged. The onboard step input gained no field: the declared fixtures reach the
  sandbox only as the service-written `secret-fixtures` file beside the scripts, and the decision is
  the service's own scan.

Changed pack files (issue #24):
- `packs/core/skills/onboard/SKILL.md`
- `packs/core/skills/onboard/scripts/secret-scan` (prints `fixture` lines; not part of this snapshot)
- `packs/core/golden/onboard/fixture-hit/input.json` (new)
- `packs/core/golden/onboard/fixture-hit/output.json` (new)
- `packs/core/src/scripts.test.ts` (tests only)
