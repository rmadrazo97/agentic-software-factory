# v1.x close-out (modules built ahead, each off until switched on)

2026-12-02. Plan: `docs/poc/plan-v1.x.md`. Waves: `core/.build/notes/v1x-wave1.md`, `v1x-cht-cur.md`,
`v1x-map-npr.md`, `v1x-shd-prs.md`. Reviews: `core/.build/review/v1x-security.md`, `v1x-correctness.md` (wave 1),
`v1x-w23-security.md` (1 medium, 4 low, 3 info), `v1x-w23-correctness.md` (4 medium, 3 low). Fixes:
`v1x-fix-map-cur.md`, `v1x-fix-cht-shd.md`.

## Result
- On main at dd3cb05. Gate (Node 24): `tsc -b`, Biome, dependency-cruiser, licence gate, lint-sh and the kit tests
  are clean. Full suite on Postgres 16: **10049 passed, 41 skipped, 0 failed**. Seat-route e2e: **206 passed,
  2 skipped**. The X-1 default-install snapshot is unchanged from v0.8.
- GitHub CI is green on main with waves 1-3 (cb21794, 4/4 checks).
- Flaky tests fixed on the way: the e2e services now pick ports below the ephemeral range, one slice per Vitest
  worker, and the digest test ignores the backlog age ticking between the reply and the post.

## What is built, and its switch
| Module | Switch (absent = off, nothing loaded) | Notes |
|---|---|---|
| ACC accept screen | `DeployConfig.accept` | Owner-only page; loopback sessions use a per-port cookie plus a path key |
| TRG schedules | `DeployConfig.schedules` + a `schedule` lane + the app trigger | At most hourly, one live run per app and lane, no catch-up burst |
| ASK | `DeployConfig.ask` + the locked core pack's `core:answer` | Raises from `ask` are always private |
| CMP campaigns | skill half only | One PR per run until owner call 10 |
| CHT team chat | `DeployConfig.chat` (needs `accept`) | Per-client Slack app (71); history per decision 65/73; the team door gets its own narrow token |
| CUR curator | a `schedule` lane naming `core:context-review` | Deterministic removals only; never auto-merges; never re-opens a closed proposal |
| MAP multi-app | `apps.*.path` / `readers` | Deny paths match from the repo root and under each app root; `environment` stays refused |
| NPR new-product | pin in `factory.yaml` and the lock | Strict pin; reaches `spec` steps only |
| SEC scheduled scan | the security pack's scanner on a schedule lane | Raise forced private, no PR, no page |
| SHD shadowing | sheet block + written consent | Session and text only (call 7); signed take record |
| PRS Presidio | `DeployConfig.redactor` | Internal host only; fails closed at start |
| ORT OpenRouter | stays refused until spike OR-1 | Nothing new built |

Held per decision 70: TMS, CLD, K8S, BAO, SPR.

## Exit check (plan §6)
1. Acceptance and invariants are green in CI, and the v0.1-v0.8 scenarios still pass: **done**.
2. The default-install snapshot is unchanged since v0.8: **done**.
3. Each module switched on in ring 0 by a merged pull request and used once: **owner item**. This needs a real
   install (`/factory-setup`, then local mode).
4. Each design's values check re-read against what was built: **done in the reviews**. The open calls are below.
5. Decisions 29, 30, 39 and 40 recorded as closed, and the build-ahead line in the log: **owner item** (call 1).
   It was not recorded on the owner's behalf.

## Open owner calls (each built in its safe or off form)
- Plan calls not yet answered: 1 (build-ahead line in the log), 4, 5, 7 (built as recommended: text only),
  8 (skills kept in core), 9 (built as recommended), 10 (CMP multi-PR rule; one PR per run meanwhile).
- CHT: let level-authorized members accept on the page (today the owner accepts). The person's forge login is
  kept in memory, so a team `ask` after a restart needs one sign-in. The team door is not started by
  `factory up` yet. Drop the pinned DM door in team mode? Service egress to slack.com.
- CUR: wire the model step for written proposals, or keep it deterministic. Remember declined proposals beyond
  the branch.
- MAP: cross-app items (decision 21) not wired; `apps.*.environment` needs a sandbox that boots a devcontainer;
  reader mounts are not yet mentioned in the kit text; `security` pin strictness to match `new-product`.
- PRS: host-to-internal-network reachability on the client's Docker; the Analyzer image digest; refuse vs
  queue when down at start; a health or digest line (would change the served schemas).
- SHD spikes: local speech-to-text and OCR (media stays off), the drafting session's permission config.
