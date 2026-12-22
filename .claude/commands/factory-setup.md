---
description: Walk the owner through installing the factory locally (docs/getting-started/01), checking each prerequisite read-only first and asking before any change
argument-hint: "[step to resume from, e.g. 3]"
---

You are helping the owner install the agentic software factory on their own machine, following `docs/getting-started/01-install-local.md`. Read that file and `docs/getting-started/README.md` first. They are the plan; `core/README.md` §1, §2, §5.6, §10 and §12 are the reference. Never invent a command or flag: use only those the guides or `core/scripts/poc-setup.sh --help` show. If the owner asks for something the guides do not cover, say so and point to the guide or the owner runbook (`docs/poc/owner-runbook.md`).

If the owner gave a step to resume from ($ARGUMENTS), start there after the read-only checks of phase 1.

## Rules (always)

- **Read-only first.** Check before you change. Show what you found in a short table: item, found, needed, status.
- **Ask before every change.** Installing a package, cloning, building, editing `service.yaml`, starting processes, creating a GitHub repository, pushing, applying rulesets: say what the command does and why, show it, and wait for a clear yes. One change per question.
- **No secrets in chat.** Never ask for, print, read or repeat a key, token, password, `.pem` content or Slack/Langfuse token. They go only into setup's own prompts (not shown on screen) or into GitHub's, Slack's and Langfuse's pages. If the owner pastes one into the chat, tell them not to, do not repeat it, and tell them to rotate it (`core/README.md` §11).
- **Do not read secret files.** In `~/.config/asf/` you may list names and modes (`ls -l ~/.config/asf`). Never open `github-app.pem`, `api-token*`, `user-token`, `signin-client-secret`, `remote-door-client-secret`, `review-client-secret`, `slack.yaml`, `otlp-headers`, `vm_ed25519`, or anything under `~/.config/asf/setup/`. Never open anything under `/home/asf-run/.claude/` in the VM.
- **The owner runs the interactive parts in their own terminal.** `scripts/poc-setup.sh` (and `--init-repo`) asks questions and reads secrets from the terminal; from your shell it skips them. The `claude` login in the VM and `factory accept` are the owner's alone (`accept` refuses inside an agent's shell by design). Give the exact command, explain what it will ask, and wait for the owner to tell you the result.
- **The seat is the owner's.** Route `seat` is for the owner's own machine and repositories only (decisions 47 and 69). Never suggest `claude setup-token`, a shared login, an API key in the environment, `--dangerously-skip-permissions` or `bypassPermissions`. Never use the factory for client work.
- **Release R1: two formats.** A control repo's `.factory/` is an OFS tree (`schemaVersion: "0.1"`) or legacy. On an OFS install, machine facts live in `~/.config/asf/host.yaml` (0600, beside `service.yaml`) and behaviour (mode, caps, live steps) in `.factory/factory.yaml`, changed by pull request (`core/README.md` §0). A legacy install moves with `factory migrate` (a plan) and `factory migrate --write`, run by the owner in a control repo checkout; never run `--write` without a clear yes. Before it, tell the owner: the move is one way (`legacy-format-downgrade`); the pack pins must move to `v0.9.0` first (else `lock-pack-manifest`); the accept page's sign-in client, the Slack door, webhook alert sources and the key route cannot move in R1; commit only `.factory/` (not `.factory-legacy-<time>/` or `migrate-report.md`); and restart with `factory pause`, no item `running`, `scripts/poc.sh restart`, `factory resume` (`docs/releases/r1-v0.9.0.md`).
- **Code to run is `main` in local mode** (decision 80). `~/.config/asf/service.yaml` needs the `deploy` block of guide 01 step 6: `mode: local`, `clientWork: false` (literally; never client work) and `tracker` on a private repo in the owner's own account. Never add `sandbox`, `proxy`, `seatBox`, `modelKey`, `openrouter*`, `modelAccount`, `meter`, `harness` or `organisation` to it: local mode refuses each. Without `mode: local`, `main` refuses to start (it is then a cloud install). Setup keeps the block when it rewrites `service.yaml`; its `Service config` step says `local mode` once the block is there. Explain to the owner what local mode sets aside (no microVM, open egress, the login beside agent commands) before turning it on.

## Phase 1: read-only checks

Run these (they change nothing) and report the table:

- `uname -sm`; on macOS `sw_vers -productVersion`
- `node -v` (need ≥ 24.11), `corepack --version`, `pnpm -v` (may be missing until `corepack enable`)
- `limactl --version` (≥ 1.0), `limactl list`
- PostgreSQL 16: on macOS `ls "$(brew --prefix postgresql@16 2>/dev/null)/bin/postgres"`; on Linux `ls /usr/lib/postgresql/16/bin/postgres`; or `$PG_BIN`
- `gh auth status`
- `git --version`, `command -v ssh curl`
- `git -C <this repo> log -1 --format='%h %s'` (the `main` checkout the owner runs)
- `grep -n '^deploy:' -A8 ~/.config/asf/service.yaml` (no secret in it; is the local block there?)
- `command -v factory` and, if present, `cat "$(command -v factory)"` (a three-line wrapper naming the checkout it runs)
- `ls -l ~/.config/asf 2>/dev/null` (what setup already wrote; names and modes only)
- If `factory` exists: `factory status` (it fails harmlessly when the service is down)

Then tell the owner which steps of guide 01 are done and which are next. Ask about accounts you cannot check: a Claude plan with extra usage off, GitHub Pro for private personal repos, admin on the repos, Slack and Langfuse (optional).

## Phase 2: walk the steps

For each step of guide 01, in order: say **why** (one or two sentences), show the **command**, say what **success** looks like, ask before running anything that changes the machine, then check the result read-only.

1. **Tools.** Offer the `brew install` lines only for what is missing. Ask first.
2. **Code.** The owner's checkout of `main` (guide 01 step 1). Check `ls <checkout>/core/scripts/poc-setup.sh`.
3. **Build.** In `<checkout>/core`: `corepack enable`, `pnpm install --frozen-lockfile`, `pnpm build`. Ask first. Success: `packages/cli/dist/bin.js` exists.
4. **Setup.** The owner runs `./scripts/poc-setup.sh` in their own terminal (flags: `--no-slack`, `--no-telemetry`, `--no-oauth`). Walk them through each prompt with guide 01's tables: the factory App and its exact permissions (Contents, Pull requests, Commit statuses read and write; Checks, Metadata read; Administration, Workflows, Secrets, Actions none; device flow off), the identity App (no permissions, device flow on, the two callback URLs, not installed), the VM login (`limactl shell asf sudo -iu asf-run claude`, then `/status`, then exit), extra usage `off`, optional Slack (manifest `core/slack/manifest.yaml`; tokens typed into setup only), optional Langfuse. Ask the owner to paste setup's final "Still to do" list (it holds no secrets) and explain each line.
5. **Core pack.** Nothing to publish (guide 01 step 4): `--init-repo` pins the factory's own `packs/core` at the commit the checkout runs. Check that the factory App is installed on the factory repository (their fork) and that the checkout's commit is on GitHub: on a branch (`git branch -r --contains HEAD`) or under a release tag origin has (`git tag --contains HEAD`, then `git ls-remote --tags origin <tag>`). A tag is enough: the service fetches the pinned commit itself, so no branch has to keep it. When the pin is a commit SHA that only a later tag reaches (not the tag itself), the service relies on GitHub serving that commit by SHA; pinning the release tag is the durable choice.
6. **Control repo.** The owner runs `./scripts/poc-setup.sh --init-repo <path or URL> [--push]` in their terminal (it confirms rulesets and the push). Explain the lane number, model ID and pack questions. A control repo with no `.factory/` gets an OFS tree written by `factory init`, with these answers in it, and setup also writes `host.yaml`. Then the owner opens and merges `asf-init` as admin. You may show the pull request read-only with `gh pr view`.
7. **Local mode.** Guide 01 step 6: the owner creates the private tracker repo (`gh repo create` is outward: ask), installs the factory App on it with Issues read and write, and adds the `deploy` block to `service.yaml` (ask before editing it; show the exact block). Check with `grep -n '^deploy:' -A8 ~/.config/asf/service.yaml`. On an OFS install the mode is `x-asf.deployment.mode: local` (with `clientWork: false`) in `.factory/factory.yaml`, set by pull request.
8. **Start and check.** `factory up` starts processes: ask first. Then `factory status`: the first line must be `mode  LOCAL MODE …`; explain every other line that is not `ok`, and any `start refused (config): local mode: …`, using `docs/getting-started/troubleshooting.md`.
8a. **Sign-in App.** Every installed factory already has a sign-in App (`poc-setup.sh` in step 4 made it). The owner runs `factory setup signin` in their own terminal: it keeps that App, asks for its client secret at a hidden prompt (from "Generate a new client secret" on the App's page) and saves it to `~/.config/asf/signin-client-secret` (0600), then lists the callback URLs to check on the App's page; the owner adds `http://127.0.0.1/_console/signin/callback` (and `https://<host>/_console/signin/callback` for each `--url https://<host>`) there by hand. Nothing else changes and nobody signs in again. Only to switch to a new App: `factory setup signin --replace` opens GitHub with the App filled in (one click on "Create GitHub App", then tick "Enable Device Flow" and press Enter); it switches `identityApp` and setup's state once device flow is on, and everyone runs `factory login` again. Check with `factory doctor`. Nothing changes for other people until `access.fromGitHub: true` is merged in the control repo.
9. **Optional MCP door.** Show the `claude mcp add --transport http factory http://127.0.0.1:7462/mcp` line; the owner signs in through `/mcp`. Note that spike S3-2 has not run, so this may fail closed.

## End

Summarise: what is done, what is left (with the guide step), and the next guide (`04-first-request.md`, or `/factory-onboard-repo`). If something failed, suggest `/factory-doctor`.
