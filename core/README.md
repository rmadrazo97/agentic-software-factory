# Factory Core PoC: runbook (v0.1, v0.2)

How to set up and run the factory on your own machine (macOS or Linux), following
[the PoC plan](../docs/poc/plan.md) §1 and [the v0.2 attended plan](../docs/poc/plan-v0.2.md). The code
is in `packages/`. This page covers setup, daily use, working in your own sessions (takeover,
hand-over, review slots), the files setup writes, troubleshooting, and the checks that only you
can run.

The factory runs on your machine and works only on your own GitHub repositories. Every agent run
happens inside one Lima VM. That VM holds only the `claude` login and the run folders. The
service, Postgres, the GitHub App key and the API token stay on your host, and the VM cannot
connect to the host.

## 1. Before you start

| Tool | macOS | Linux |
|---|---|---|
| Node.js ≥ 22.22, with corepack | `brew install node@22` | nodejs.org or your distro |
| Lima ≥ 1.0 | `brew install lima` | release tarball from github.com/lima-vm/lima; needs `qemu-system-x86_64` (or `-aarch64`) and access to `/dev/kvm` |
| PostgreSQL 16 binaries (no server needs to run) | `brew install postgresql@16` | `postgresql-16` (Debian/Ubuntu), or set `PG_BIN` |
| GitHub CLI, logged in | `brew install gh && gh auth login` | cli.github.com, then `gh auth login` |
| git, ssh, curl | included | your distro |

You also need a Claude plan for the `claude` login, and admin rights on the repositories the
factory will work on. Rulesets on a **private repository of a personal account need a paid
GitHub plan** (Pro); setup tells you if GitHub refuses them.

## 2. Once (target: under 60 minutes)

```sh
git clone <private repo> asf && cd asf/core
corepack enable && pnpm install --frozen-lockfile && pnpm build
./scripts/poc-setup.sh
```

Setup prints each step. You can run it again at any time: a finished step says `ok` and is
skipped, and the end of the output lists what is still to do.

1. **Tools.** Checks the tools above and links `factory` into `~/.local/bin` (add that folder to
   your `PATH` if setup says so). Creates the API token and the VM key.
2. **VM.** Creates the Lima VM `asf` from `vm/lima.yaml` (no host folders, no port forwarding)
   and runs `vm/provision.sh` inside it. It installs the users `asf-run` and `asf-ctl`, the
   root-owned runner, the sudoers line, the sshd rules, the nftables rule, and the pinned `claude`
   under `/opt/asf/harness/<version>/`. The first time, it pins the latest Claude Code. Use
   `--claude-version <x.y.z>` to choose a version.
3. **Postgres.** Starts a private PostgreSQL 16 in `~/.local/share/asf/pg`. It listens on a unix
   socket in a 0700 folder and has no TCP port. Setup migrates it and creates the service's role.
4. **GitHub Apps (two).** First the **factory App**: setup opens GitHub's "new App" page with the
   permissions already filled in. On that page you:
   - type a name;
   - leave **Enable Device Flow** unticked (nobody signs in with this App: its user token would
     carry its write permissions, so it could approve and merge as you);
   - create the App, generate a private key, and install the App on your repositories.

   Then paste the App ID, the client ID and the path of the downloaded `.pem` file. Setup copies
   the key to `~/.config/asf/github-app.pem` (0600). After that, delete the download.

   Then the **identity App**, used only by `factory accept` to prove who you are (device flow).
   Setup opens a second "new App" page (`github/identity-app-url.txt`) with **no permissions**:
   - type a name, tick **Enable Device Flow**, keep "Expire user authorization tokens" ticked;
   - leave every permission at "No access"; do not install it; it needs no private key.

   Paste its client ID. Its token can call `GET /user` and nothing else, so the cached
   `user-token` cannot approve, merge or push. The service accepts only a token GitHub names as
   this client (`x-oauth-client-id`, required) with no OAuth scope, and refuses the factory App's
   own client. An OAuth App asked for no scope also works (`identityApp.kind: oauth-app` in
   `service.yaml`), but its tokens do not expire.
5. **claude login.** Run the command setup prints, sign in, check `/status`, and exit:
   `limactl shell asf sudo -iu asf-run claude`
6. **Extra usage.** Check claude.ai → Settings → Usage and type `off` to confirm that extra
   usage is off. Setup stores the date. Until you confirm, no run starts.
7. **Slack** (optional, about 5 minutes; `--no-slack` skips it). Paste the printed manifest into
   Slack ("Create New App" → "From an app manifest") and install the app. Create an app-level
   token with the scope `connections:write`. Then give setup the bot token, the app-level token
   and your member ID (the tokens are read without echo). Setup reads the workspace from Slack,
   writes `~/.config/asf/slack.yaml` (0600) and sends a test message to your DM.
8. **Service config.** Writes `~/.config/asf/service.yaml` (0600) once nothing is missing, and
   checks it with the service's own loader. The control repo is set by `--init-repo`, so the
   first full run asks you to do that.
9. **User service** (optional). Installs a launchd agent (macOS) or a `systemd --user` unit
   (Linux), so the factory starts when you log in.
10. **`factory status`.** Shows the factory's health.

Then prepare each repository:

```sh
./scripts/poc-setup.sh --init-repo ~/src/my-app
```

- **Rulesets.** It shows the three rulesets (`github/rulesets/`) and, after you confirm, applies
  them through your own `gh` session. Running it again updates them in place.
- **Branch `asf-init`.** It writes the branch from the default branch on origin, using git
  plumbing only, so your working tree and your current branch are not touched. The branch holds:
  - `.factory/` (three files, validated with `factory validate` first), with the session lane
    number you choose (see below);
  - `CODEOWNERS` (`* @you`);
  - an `AGENTS.md` stub;
  - a read-only `permissions` block on each workflow that has none.

  An existing `.factory/` or `AGENTS.md` is left as it is. The first repository you prepare
  becomes the control repo.
- **CI credential check.** It runs the check of plan §11 with the service's own code and prints
  `file:line rule fix` for each failure. The CODEOWNERS and workflow failures clear once
  `asf-init` is merged.
- **Push.** It asks whether to push `asf-init` (`--push` pushes without asking). Open the pull
  request and merge it yourself as repository admin. Ruleset 1 lets an admin bypass in
  pull-request mode.

The model ID for `tier/coding-mid` is asked once (default `claude-opus-5-5`) and is write-once
afterwards. You can set it with `--model-id`.

The **session lane number** is asked when setup writes `.factory/` (default 2). It is how many of
your ready session pull requests get a review brief at a time (`lanes.attended.maxOpenPRs`; §4.4).
It must be a whole number from 0 to the policy's ceiling (`ceilings.maxOpenPRs`, which setup writes
as 3); setup asks again on any other answer. 0 means no session pull request ever gets a review
brief. `--lane-number <n>` (or `ASF_LANE_NUMBER`) sets it without asking; without a terminal the
default is used. Running `--init-repo` again before `asf-init` is merged keeps the number you gave
last time. An existing `.factory/` is left as it is: change the number there by a pull request (§6).

## 3. Every day

```sh
factory up                 # Postgres, VM, service on 127.0.0.1, Slack door if set up (or the user service)
factory status             # applied .factory commit, harness pin, VM probe, CI check: all "ok"
cd ~/src/my-app
factory request --wait "Add a --json flag to the export command"
factory status ASF-1 --watch
factory needs-you
factory start ASF-2 --agent claude                     # your own session on the item (§4)
factory start ASF-4 --agent claude --reviewed <sha>    # take over a killed run's commit you read (§4.2)
factory retry ASF-3 · factory kill ASF-3 · factory pause · factory resume
```

The CLI command `factory up` runs `scripts/poc.sh up`. The script itself has more commands:
- `scripts/poc.sh down` stops the service and the Slack door; `down --all` also stops Postgres
  and the VM.
- `scripts/poc.sh status` shows which local processes are running.
- `scripts/poc.sh install-service` and `uninstall-service` add or remove the user service.

The logs are `~/.local/share/asf/logs/service.log` and `slack.log`. The service and the door
start with a clean environment: `HOME`, `PATH`, `LANG`, `USER`, `LOGNAME` and `TMPDIR` only.
Nothing else from your shell (such as `GITHUB_TOKEN` or `ANTHROPIC_API_KEY`) reaches them.

## 4. Working in your own session (attended lane, v0.2)

Some work you do yourself, with your own `claude`, on a branch `session/<key>`. The factory never
works on that branch: it only reads it. Work moves between you and the factory in two
directions, and both have a check: a **takeover** (a run's work to you) and a **hand-over** (your
work to a run). Your ready session pull requests also get a **review brief**, within the lane
number.

### 4.1 `factory start`

```sh
cd ~/src/my-app
factory start ASF-7 --agent claude
```

`start` needs an item with an accepted brief. It opens a worktree `../my-app-ASF-7` on branch
`session/ASF-7` and starts `claude` there, connected to the factory's MCP tool `get_step_input`
(the brief is never in a prompt or a file). Where the branch comes from:

| What exists | `start` does |
|---|---|
| `session/ASF-7` here or on GitHub | Reuses it. No takeover, even if a run failed since |
| No session branch; the item's latest run is `failed` or `cancelled` and its branch is still on GitHub | Takeover (§4.2) |
| Neither | New `session/ASF-7` from the default branch |

Every start prints your counts: `Your unreviewed session pull requests: 2 · waiting for a slot: 1
(review slots: 2)`, with a warning from 2 open pull requests. `start` never stops, resumes or
writes to a run: while a run is live it refuses and tells you to `factory kill ASF-7` first.

Work as the session kit asks: plan first, one item per branch and worktree, the pull request a
draft while you iterate (§4.4).

### 4.2 Taking over a run (`--reviewed`)

A run's commits were written by an unattended agent. Files that your `claude` reads on open
(`AGENTS.md`, `CLAUDE.md` and what it imports with `@path`, `.claude/**`, `.mcp.json`) or that run
code (dependency manifests, lockfiles, CI) could steer it or run on your machine. So before
anything is checked out, the launcher fetches the run branch into a private ref
(`refs/asf/takeover/<key>`), diffs it against the merge base with no working tree, and checks
every changed path against security's list. Matching ignores case and Unicode form (your disk may
too); a path with hidden characters, a gitlink, `.gitmodules`, two paths that fold to one name and
a file an instruction file imports all count. So does any changed file that your project settings
run by themselves (a hook's script, the status line command, an `apiKeyHelper`, the `Makefile` of a
`make` hook, or a script those name in turn, read from `.claude/settings*.json` and `.mcp.json`).

A takeover opens `claude` with `--setting-sources user`: the worktree's project settings, and
their hooks and status line, are not loaded in that session. Git LFS content is not downloaded on
that checkout (`GIT_LFS_SKIP_SMUDGE=1`); run `git lfs pull` after reading `.lfsconfig`. The
session reads the item's accepted brief, though the item is `failed` or `cancelled`, until a new
run starts (`retry`) or the item merges; a plain `factory start` of a failed or cancelled item
gets no brief.

- **Clean.** `start` opens `session/ASF-7` at the run's head and prints its SHA and
  `Close pull request #n`: close the run's pull request, it is superseded by your session.
- **Hits.** `start` prints the commit and one `path  class` line per hit, creates nothing and exits
  **3**. Read each listed file on GitHub at that commit
  (`https://github.com/<owner>/<repo>/blob/<sha>/<path>`). If you accept them:

  ```sh
  factory start ASF-7 --agent claude --reviewed <the full 40-hex SHA start printed>
  ```

  `--reviewed` takes a full SHA only, which must be the run branch's head or an earlier commit
  of it after the merge base. The launcher prints the hits at that commit again and opens exactly
  that commit, even if the branch has moved since. Commits after it are not in your branch.
- **Head moved.** If the branch on GitHub is not the commit the service last published, `start`
  prints both and stops. Read the extra commits, then use `--reviewed`.

Never merge, check out or cherry-pick a `factory/**` branch by hand: that skips the check.

### 4.3 Handing over to a run, and back

**To a run.** Push your commits to `session/ASF-7`, keep its pull request open (draft or ready),
and write in its description what is done and what is left: the run reads the accepted brief, not
your notes. Then:

```sh
factory retry ASF-7      # the item is failed or cancelled (after a kill)
```

(`factory accept` does the same for a new brief.) The run starts from your session pull request's
head, on a new branch `factory/ASF-7-<run>`; `factory status ASF-7` shows `started from your session
pull request head`. Only a session pull request you opened, on `session/ASF-7` in the app's own
repository, counts; otherwise the run starts from the default branch. The hand-over is refused,
and no run is created, when the session diff touches a guardrail path (`.factory/`, `.github/`,
`CODEOWNERS`, agent and harness settings, submodules), holds hidden text, or cannot be read. Merge
that part yourself first (or drop it from the branch), then repeat. A session branch that is behind
a `.claude/**` or `.mcp.json` change on the default branch makes the run fail with `preflight`:
rebase it, push, and `retry` again. After the run starts, close your session pull request; left
open, it keeps its review slot.

**Back to you.** If that run fails or you `kill` it, `start` would reuse your old `session/ASF-7`
and say that the run is not taken over. To take the run's work instead, delete the old branch
first: `git branch -D session/ASF-7`, `git push origin --delete session/ASF-7`, then
`factory start ASF-7 --agent claude` again.

Work you begin yourself: `factory accept ASF-7`, `factory kill ASF-7`, then `factory start` (an
accept always starts a run).

### 4.4 Review slots and review briefs

The lane number (`lanes.attended.maxOpenPRs`, set at `--init-repo`) is how many of your session
pull requests are reviewed at a time. The service works it out from GitHub on every tick and stores
nothing:

1. Take your open, non-draft pull requests in the app's repository, by number (oldest first).
   Drafts never count; nor do branches without a pull request.
2. The first *lane number* of them hold a review slot; the rest wait.
3. A slot frees when its pull request is merged, closed or set back to draft. An approved, unmerged
   pull request keeps it.

A slotted pull request on `session/<key>`, whose item has an accepted brief, gets a **review brief**:
once its checks have finished and its head is at least 2 minutes old, the service runs the `verify`
step on that head (read-only; your branch's `.claude/**` and `.mcp.json` are replaced with the
default branch's), posts a comment naming the commit, its checks, size, tier and never-auto-merge
hits, and sets `factory/verify`. Each new push to a ready pull request is a new head and a new
review, at most two attempts per head, and every attempt counts in the daily run cap (10). Keep the
pull request a draft while you iterate. A slotted pull request on any other branch holds its slot
but gets no brief. The service never merges a session pull request: you merge your own.

**The `factory/review-slot` status.** The service sets it on each lane pull request's head:

| State | Description | Means |
|---|---|---|
| `success` | `in review` | It holds a slot: a review brief follows when the head is ready |
| `pending` | `waiting for a review slot, n ahead (lane number m)` | n pull requests come before it; nothing is reviewed until one clears |
| `pending` | `waiting: no session lane number in .factory/factory.yaml` | The lane number is 0 or missing: nothing is reviewed (§6) |

No ruleset requires `factory/review-slot`, so a pending status never blocks a merge, and the
factory's own checks ignore it. `factory needs-you` shows the same: `waiting for a review slot (1
ahead, lane of 2)` or `review slot held` on your rows, the brief's verdict and link, a section
`Session pull requests to review`, and a `Session lane` block with the counts per app. Slack shows
these rows when asked but never posts about them.

## 5. Files

| Path | What | Mode |
|---|---|---|
| `~/.config/asf/service.yaml` | Service config: names files, never holds a secret | 0600 |
| `~/.config/asf/api-token` | Loopback API bearer token of the CLI door (CLI, launcher) | 0600 |
| `~/.config/asf/api-token-slack` | The Slack door's own API token: the service knows a door by the token it sends, never by a header | 0600 |
| `~/.config/asf/github-app.pem` | GitHub App private key | 0600 |
| `~/.config/asf/user-token` | 8-hour token of the identity App (no permissions) from device flow (CLI only) | 0600 |
| `~/.config/asf/slack.yaml` | Slack workspace ID, member ID, bot and app-level tokens | 0600 |
| `~/.config/asf/vm_ed25519`, `vm_known_hosts`, `ssh_config` | The service's runner login to the VM (`ssh -F ssh_config`, `vm.sshConfigPath`) | 0600 |
| `~/.config/asf/setup/` | Setup's answers, one value per file (App ID, client IDs, key path, owner, control repo, harness version, model ID, extra-usage date) | 0600 |
| `~/.local/share/asf/pg/` | Postgres data and socket (`run/`) | 0700 |
| `~/.local/share/asf/mirrors/` | The service's bare mirrors | 0700 |

Every reader opens these files with `O_NOFOLLOW`, then checks on the open file that it is a
regular file of yours with mode 0600 or narrower, in a folder of yours that nobody else can
write. Setup never edits your `~/.ssh/config` (an `Include` line an earlier setup added can go).

Environment overrides: `ASF_PG_DIR`, `ASF_PG_PORT` (it names the socket only), `PG_BIN`,
`ASF_API_PORT`, `ASF_MCP_PORT`, `ASF_DAILY_RUN_CAP`. Set them when you run setup; setup records
them.

## 6. Changing things

- **Upgrade `claude`.** Run `./scripts/poc-setup.sh --claude-version <x.y.z>`. Then change
  `runners.default.harness.version` in the control repo's `.factory/factory.yaml` and merge that
  pull request yourself. Runs refuse until the two match (invariant 4).
- **Rotate the Slack tokens.** Create new ones in Slack, then run `./scripts/poc-setup.sh --redo slack`.
- **Other GitHub App, new key, other identity App.** Run `./scripts/poc-setup.sh --redo github`.
- **Sign out of GitHub.** `factory logout` drops the cached identity token. To revoke it at
  GitHub too: Settings → Applications → Authorized GitHub Apps → the identity App → Revoke.
- **Re-provision the VM** (for example after editing `vm/`): `--redo vm`. To start over:
  `limactl delete asf`, then run setup.
- **Change the session lane number.** Edit `lanes.attended.maxOpenPRs` in the control repo's
  `.factory/factory.yaml`, check it with `factory validate .` in that repo, and merge the pull
  request yourself. It may not exceed `ceilings.maxOpenPRs` in `.factory/policies/local.yaml`
  (raise both in one pull request if you need more). The service uses the number at the default
  branch's head, from its next tick; slots and statuses follow.

## 7. Troubleshooting

| Symptom | Fix |
|---|---|
| `core is not built` | `pnpm install --frozen-lockfile && pnpm build` in `core/` |
| `PostgreSQL 16 binaries not found` | Install them, or `export PG_BIN=/path/to/pg16/bin` |
| `Postgres did not start` | Read `~/.local/share/asf/pg/postgres.log`. A stale `postmaster.pid` after a crash: `scripts/poc.sh down --all`, then `factory up` |
| `limactl create failed` | Read `~/.local/share/asf/run/limactl-create.log`. Linux: check that `qemu-system-*` is installed and that you can open `/dev/kvm` |
| `provisioning failed` | Read `~/.local/share/asf/run/provision.log`. The VM needs internet access for apt and npm |
| `ssh -F ~/.config/asf/ssh_config asf-ctl@asf-vm list` fails | Check that `~/.config/asf/ssh_config` exists (`factory up` rewrites it). Add `-v` to see the step that fails |
| `factory accept`: "needs a person at a terminal" | Run it yourself in a terminal: accept never reads the key from a pipe, and refuses inside an agent's shell (`CLAUDECODE` set) |
| Accept refused with `bad-token` | `service.yaml` needs `identityApp` (setup's GitHub step); the token must come from that App, not the factory App |
| `factory status`: VM probe `host-reachable` | The nftables rule is not loaded in the VM: `limactl shell asf sudo systemctl status asf-nftables`. No run starts until the probe passes |
| `factory status`: pin mismatch | The VM's `claude` and `.factory/factory.yaml` disagree; see "Upgrade `claude`" |
| Rulesets refused (403/422) | A private repository of a personal account needs GitHub Pro; or you are not an admin |
| CI check `branch-app-bypass` or `probe-ref-created` | Run `--init-repo` again to re-apply the rulesets |
| `branch asf-init exists with commits setup did not write` | Rename or delete your own `asf-init` branch, then run again |
| Slack door does not start | `~/.local/share/asf/logs/slack.log` has a one-line reason (file mode, a token for another workspace) |
| `cannot reach the factory service` | `factory up`; then read `service.log` |
| `--init-repo`: `the session lane number must be a whole number from 0 to 3` | Answer with a number within the policy's ceiling, or pass `--lane-number <n>`. For more, raise `ceilings.maxOpenPRs` by a pull request after `asf-init` is merged (§6) |
| `factory validate`: `guardrail.ceiling-max-open-prs` | A lane's `maxOpenPRs` is above the policy's `ceilings.maxOpenPRs`: lower the number or raise the ceiling in the same pull request |
| `start` exits 3 and lists `path  class` lines | Takeover hits (§4.2). Read each file on GitHub at the printed commit, then `factory start <key> --agent claude --reviewed <sha>`. Nothing was created |
| `start`: `the service published <sha>` / `but the forge now has <sha>` | Someone pushed to the run branch after the service. Read the extra commits, then use `--reviewed` with the commit you read |
| `start`: `--reviewed` refused (not on the branch, or not after the merge base) | Use a full SHA that `start` printed, or an earlier commit of the run branch after its merge base. Abbreviated SHAs are refused |
| `start`: `<run branch> has no merge base with <default branch>` | The run branch cannot be checked; take nothing over. Create `session/<key>` from your default branch yourself and start again |
| `start`: `<key> has a run that is <state>; factory start stops nothing` | `start` stops nothing: `factory kill <key>` first |
| `start`: `session/<key> exists, so it is reused` | A second takeover after a hand-over: delete the branch here and on GitHub (the printed `git branch -D` and `git push origin --delete`), then start again (§4.3) |
| `--reviewed` refused: no failed or cancelled run, or `session/<key>` exists | `--reviewed` applies only to a takeover; plain `factory start <key>` reuses your branch |
| `retry`/`accept` refused: `session-head-forbidden-path` or `session-head-hidden-text` | Your session diff touches a guardrail path or holds hidden text. Merge that part yourself (or drop it from the branch), then repeat. No run was created |
| `retry`/`accept` refused: `session-head-unreadable` | GitHub could not be read, or `session/<key>` is at another commit than its pull request's head (a push in flight). Try again |
| `retry` refused: `no-accepted-brief` | The item's draft was never accepted (declined or expired): request it again |
| A handed-over run fails with `preflight` | Your session branch is behind a `.claude/**` or `.mcp.json` change on the default branch: rebase, push, `retry` |
| `factory/review-slot` pending: `waiting: no session lane number` | The lane number is 0 or missing in `.factory/factory.yaml`: set it (§6) |
| A ready pull request shows `in review` but gets no review brief | Its checks are still running; its head is under 2 minutes old (restarting the service restarts the wait); both attempts on this head are used (push again); the daily run cap is reached (`factory status`); the factory is paused; extra usage is not confirmed or the CI credential check fails; or it is not on `session/<key>` or its item has no accepted brief |

## 8. What spike S0 checks, and what setup assumes until then

Spike S0 (plan §5) runs by hand on your machine before the build. Until its results are in
`spikes/s0/RESULTS.md`, setup takes the safer choice:

| S0 question | Setup assumes | If S0 says otherwise |
|---|---|---|
| 1. Headless permission mode | `dontAsk`, never `bypassPermissions` | Stop the project |
| 3. Auto-update switch, login keep-list | `DISABLE_AUTOUPDATER=1` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` in `vm/skel`. The harness is root-owned, so `claude` cannot update itself. The login check looks for `~/.claude/.credentials.json` | Edit `vm/skel` and the runner's keep-list, then `--redo vm` |
| 4. Host closed from the VM; `ssh -R` carries MCP | `plain: true`, `mounts: []` and the nftables rule. DNS goes only through the VM's local resolver (127.0.0.53) | Fix `vm/lima.yaml` or `vm/nftables.conf` before wave 3 |
| 5. Rulesets, admin bypass, device flow | The shapes in `github/rulesets/`. GitHub names the identity client on `GET /user` (`x-oauth-client-id`); accept fails closed without it | Adjust ruleset 1; if the header is absent, check the token with `POST /applications/{client_id}/token` instead |

**Known residual risk (review m4).** Contents write lets whoever holds the App key create a
GitHub Release for an existing tag. That creates no ref, so ruleset 3 never runs, and workflows
triggered `on: release` run with their secrets. The service never calls the releases API and its
tokens are narrowed per call, but the key itself can mint a full token. Keep `release` workflows
behind a protected `environment` with required reviewers. The CI check refuses an App holding
Actions or Secrets, so the App cannot dispatch or re-run a workflow.

## 9. Manual acceptance (only on your machine)

CI runs `poc-setup.sh --no-github` twice in a job that has no Lima and no GitHub. Only you can
check the rest:

- [ ] A clean run of §2 on **macOS** and on **Linux**, each ending with `factory status` all
      `ok`, in under 60 minutes.
- [ ] Setup run a second time changes nothing and reports every step `ok`.
- [ ] `--init-repo` on a throwaway repository: the three rulesets appear under Settings → Rules.
      You merge `asf-init` as admin. The CI credential check then passes in `factory status`.
- [ ] From the VM, the host's ports do not answer. Run
      `limactl shell asf sudo -u asf-run curl -m 3 http://192.168.5.2:7461` (it must fail), and
      `factory status` must show the VM probe `ok`.
- [ ] A search of the VM finds no forge token and no Slack token. Run
      `limactl shell asf sudo grep -rIl -e ghs_ -e ghu_ -e xoxb- -e xapp- / --exclude-dir=proc --exclude-dir=sys`;
      it must print nothing.
- [ ] A file planted in `/home/asf-run` is gone at the next step, and `kill` leaves no `asf-run`
      process (`limactl shell asf pgrep -u asf-run` prints nothing).
- [ ] `factory up` with the user service installed starts the service after a logout and login.
- [ ] Slack: the test message arrives. A `request` from your DM reaches its merge post, with
      accept done on the CLI. A message to the app in a channel does nothing.
- [ ] Your sheet has the exception rows for decisions 47 and 55, with the plan, the date and
      "extra usage off".

v0.2 (the attended lane; [plan-v0.2](../docs/poc/plan-v0.2.md) §10), on ring 0 with the real VM,
GitHub and `claude`:

- [ ] The lane number in ring 0's `.factory/factory.yaml` was set through `--init-repo` or a
      pull request you merged.
- [ ] A run whose step writes `AGENTS.md` is killed: `factory start` lists `AGENTS.md  instruction`,
      exits 3 and leaves no `session/<key>` branch or worktree. `--reviewed <sha>` then opens only
      that commit, also after a later push to the run branch.
- [ ] With more ready session pull requests than the lane number, the extra ones show
      `factory/review-slot` pending and get no review brief until one is merged, closed or set to
      draft.
- [ ] `factory retry` on an item with your open `session/<key>` pull request starts the run from
      that head (`factory status <key>`: started from your session pull request head).
