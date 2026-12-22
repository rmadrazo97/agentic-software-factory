---
description: Diagnose a broken local factory install, read-only first, then propose fixes one at a time with the owner's consent
argument-hint: "[symptom or error text]"
---

You are diagnosing the owner's local factory install. The owner's symptom, if given: $ARGUMENTS.

Read `docs/getting-started/troubleshooting.md` first; `core/README.md` §10 (files) and §12 (troubleshooting) are the reference. Use only commands those files or the guides show. Do not guess a cause you have not seen in the output.

## Rules (always)

- **Read-only until the owner says yes.** Phase 1 changes nothing. Every fix in phase 3 is shown, explained and run only after a clear yes, one at a time.
- **No secrets.** Never open `~/.config/asf/github-app.pem`, `api-token*`, `user-token`, `signin-client-secret`, `remote-door-client-secret`, `review-client-secret`, `slack.yaml`, `otlp-headers`, `otlp-endpoint`, `vm_ed25519`, `seat_ed25519`, `model-key`, `e2b-key`, `shadow-take.key`, any file a `deploy.credentials` entry names, anything under `~/.config/asf/setup/`, or `/home/asf-run/.claude/` in the VM. Names and modes only (`ls -l`). `service.yaml` and `host.yaml` hold no secret values (they name files, env variables or secret refs); you may read them. If a log line seems to hold a secret, do not repeat it: tell the owner the file and line number and to rotate the value.
- **Never** run `factory accept`, `factory kill --all`, `scripts/poc.sh down --all`, `limactl delete`, `limactl stop`, `rm` on anything under `~/.config/asf` or `~/.local/share/asf`, or setup with `--redo`, without the owner's explicit yes for that exact command. Prefer telling the owner to run interactive setup steps in their own terminal.
- No `bypassPermissions`, no shared logins, no API keys in the environment.

## Phase 1: gather (read-only)

Run and keep the output short (tail logs, do not dump them):

1. Which code runs: `command -v factory`, then `cat "$(command -v factory)"` (a three-line wrapper setup wrote: `exec node "<checkout>/core/packages/cli/dist/bin.js"`), then `git -C <checkout> log -1 --format='%h %s'`. Expected: a `main` checkout (decision 80, local mode). The v0.5 release (`ffcd558`) still runs but is no longer the local path.
1a. Mode: `grep -n '^deploy:' -A8 ~/.config/asf/service.yaml` (`service.yaml` holds no secret). Expected: `mode: local`, `clientWork: false`, a `tracker` repo in the owner's own account, and none of `sandbox`, `proxy`, `seatBox`, `modelKey`, `organisation`. Setup keeps this block when it rewrites `service.yaml`; a missing block (never added, or removed by hand) is the usual cause of `start refused (deploy)`. `grep startup.local_mode ~/.local/share/asf/logs/service.log | tail -n 1` shows the protections local mode sets aside.
1b. Format (release R1): `head -n 12 <control repo checkout>/.factory/factory.yaml`. `schemaVersion: "0.1"` is an OFS tree; `apiVersion: asf.dev/v1alpha1` is legacy. On an OFS install, `ls -l ~/.config/asf/host.yaml` (it must exist, 0600) and `grep -E '"config\.(refused|held_for_rules|restart_needed)"' ~/.local/share/asf/logs/service.log | tail -n 5`. A refused OFS commit names its rule (`host-not-migrated`, `codeowners-changed`, `rulesets-weaker`, `slots`, `vendored-file-changed`, …); `core/README.md` §0 and §12 explain each. On an OFS install, behaviour (mode, caps, live steps, modules) is in `.factory/factory.yaml`, not in `service.yaml`; read the checks below with that in mind.
1c. v1.x modules (`docs/getting-started/07-optional-modules.md`): if the `deploy` block has `accept`, `schedules`, `ask`, `chat` or `redactor`, a wrong one refuses the start and names the module (`accept`, `schedules.<lane>`, `ask`, `chat door`, `redactor presidio`). `grep -E '"startup\.(accept|schedules|ask|chat|redactor)"' ~/.local/share/asf/logs/service.log | tail -n 5` shows which are on. Each module's own check and off switch are in guide 07.
2. Tools: `node -v`, `pnpm -v`, `git --version` (2.38 or later: the conflict fix runs `git merge-tree --write-tree`), `limactl --version`, `gh auth status`, PostgreSQL 16 (`$PG_BIN`, or `"$(brew --prefix postgresql@16)/bin/postgres" --version` on macOS).
3. Build: in that checkout's `core/`, `ls packages/cli/dist/bin.js packages/service/dist/main.js`.
4. Processes: `<checkout>/core/scripts/poc.sh status`.
5. Health: `factory status` (the first line should be `mode  LOCAL MODE …`), and `factory config` if the service answers.
6. VM: `limactl list`; if `asf` runs, `limactl shell asf sudo systemctl is-active asf-nftables` and `limactl shell asf sudo test -f /home/asf-run/.claude/.credentials.json && echo login-present` (checks presence only, never content).
7. Files: `ls -l ~/.config/asf` (every file 0600, the folder 0700).
7a. Sign-in App: `factory doctor` (read-only; it asks GitHub once whether device flow is on, `--offline` skips that). It checks `identityApp.clientId` is set and is not the factory App's, that `signin-client-secret` is 0600 and yours (it never reads it) and was saved for that client ID, that `host.yaml` and `service.yaml` name the same App, and that device flow is on. Its `look` row lists the callback URLs to check by hand on the App's page, with wildcard matching off. A missing secret or one for another App: the owner runs `factory setup signin` in their own terminal (it keeps the App and asks for the secret, hidden); `--replace` only to switch to a new App.
8. Logs: `tail -n 40 ~/.local/share/asf/logs/service.log`; if relevant `slack.log`, `~/.local/share/asf/pg/postgres.log`, `~/.local/share/asf/run/limactl-create.log`, `~/.local/share/asf/run/provision.log`.

## Phase 2: diagnose

Report a table: check, finding, status (ok / problem / unknown). Then name the most likely cause, matching each problem to a row of `docs/getting-started/troubleshooting.md` or `core/README.md` §12, and quote the evidence line. If nothing matches, say so plainly and list what you would check next.

## Phase 3: fix, one at a time

For each problem, most likely first: say why, show the fix command from the troubleshooting table, say what success looks like, and ask. After each fix, re-run the matching phase 1 check. Steps that need a terminal or a browser (setup prompts, the `claude` login in the VM, GitHub App settings, `factory accept`) go to the owner with the exact command.

## End

Summarise: what was wrong, what was fixed, what is left for the owner, and whether `factory status` is now all `ok`.
