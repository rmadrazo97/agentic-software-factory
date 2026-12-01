# Getting started guides and agent commands (decision 79)

2026-12-01. Docs and agent instructions only; no product code changed.

## Written
- `docs/getting-started/`: `README.md` (index), `01-install-local.md`, `02-onboard-existing-repo.md`,
  `03-start-new-project.md`, `04-first-request.md`, `05-daily-use.md`, `troubleshooting.md`.
- `.claude/commands/`: `factory-setup.md`, `factory-onboard-repo.md`, `factory-new-project.md`, `factory-doctor.md`.
- One line each in the root `README.md` (status) and at the top of `core/README.md`.

## Ground truth used
- CLI: `core/packages/cli/src/program.ts` on `main` and at `ffcd558` (v0.5 lacks `replay`, `credential`, `login`,
  `kill --app`, `resume --app`). Setup flags: `core/scripts/poc-setup.sh` (both versions; nearly identical).
- Onboarding: `packs/core/skills/onboard/**`, `core/packages/service/src/onboard/**` (`levels.ts`, `drafts.ts`,
  `control.ts`), `@asf/api` `LEVEL_TRIGGERS`, `ONBOARD_GAP_CODES`.
- New product: `docs/new-product/README.md`; v1.x pack via `git show v1x-wave23:packs/new-product/...` (marked v1.x).

## Gaps (written as manual steps in the guides)
1. **`main` cannot run locally.** The v0.8 service refuses to start without `deploy.sandbox`, `deploy.proxy` and
   `deploy.seatBox` (`service/src/wiring.ts`, `NO_DEPLOY_MESSAGE`), and `request` refuses without `deploy.tracker`.
   Decision 79's local path is therefore the v0.5 release `ffcd558` in a git worktree, as the owner runbook and
   the v0.8 close-out say. A local mode on `main` would need code (re-wiring the PoC VM adapter reverses review M3 /
   V6-11): an owner call. There is no git tag for the v0.5 release; the guides use the full SHA. Suggest a tag.
2. **Stale Node line.** `core/README.md` §1 says Node ≥ 22.22 / `brew install node@22`; `main` requires ≥ 24.11
   (`MIN_NODE`, `engines`). Guides say Node 24 (fits both). The `core/README.md` title still says "v0.1 to v0.7".
3. **Stale runbook line.** `docs/poc/owner-runbook.md` §2 says decision 55 is still proposed; it was accepted as 66.
4. **No new-product skill** in v0.5 or v0.8. Pitch, stack reference, checklists and the product `HANDOVER.md`
   template exist only on `v1x-wave23` (unmerged). The guide and `/factory-new-project` do them by hand.
5. **Two `HANDOVER.md` files.** v0.8 onboarding drafts a control-repo `HANDOVER.md` (four exit checks); the v1.x
   product template is a different document (accounts, deploy, rollback, exit). Same name, same intent area: needs
   a path decision before v1.x merges.
6. **No route choice.** A new project's skeleton cannot be requested as Spec or Program; triage picks.
7. **No owner-side check that the App is installed** on a repo; preflight asks the owner to look in GitHub, and
   `factory onboard` refuses `repo-not-installed`.
8. **Setup has no check-only mode.** Its prompts read `/dev/tty`, so an agent cannot drive them; the commands hand
   every interactive step to the owner. A `poc-setup.sh --check` (read-only, prints step states) would help.
9. **Editing the onboarding `AGENTS.md` pull request before merge** is not documented (whether "request changes"
   gives an onboarding run a fix step is not stated). Guides say: merge when accurate, improve in a follow-up PR,
   never check out the agent-written branch locally.
10. **Control repo layout.** The first repo prepared is both control repo and an app (`apps.<name>: { repo: . }`).
    A control-only repo is not a documented layout; the guides do not recommend it.
11. **Spikes not run.** S0 (headless mode) and S3-2 (MCP sign-in) are open; the guides say the MCP door may fail
    closed and that the first local runs are rung v0.1 of the owner runbook.
12. **Per-client Slack app (decision 71)** has no separate manifest; `core/slack/manifest.yaml` is the owner's DM
    door. The guide notes the client-admin route for later.
13. **Pack publish** must run from the v0.5 worktree (`git archive HEAD:packs/core`) so the pack matches the
    service; `main`'s pack against the v0.5 service is untested.
14. Time estimates in the index are estimates; only "under 60 minutes" for setup comes from `core/README.md`.
