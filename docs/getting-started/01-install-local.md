# 01. Install the factory on your machine

> For the short path, read the [quickstart](../quickstart.md). This guide is the long form, with each App permission.

> **In short**
> - **You get:** the factory running on your machine in local mode, and a control repo whose `.factory/` the service has applied.
> - **The one command:** `./scripts/poc-setup.sh` in `~/asf/core` (or `/factory-setup` in Claude Code to be walked through it).
> - **Done when:** `factory status` answers `mode LOCAL MODE …` then `ok · …`, and `factory status --detail` shows `ok` on every check.
> - **Next:** [04. Your first request](04-first-request.md).

You run `main` in local mode (`x-asf.deployment.mode: local` in the control repo, decision 80). Reference: [core/README.md](../../core/README.md) §1, §2, §5.6 and §10.

**What runs where.** Your machine runs the service, Postgres, the GitHub App key and the API tokens. One Lima VM named `asf` runs every agent step. The VM holds only your `claude` login and the run folders, and it cannot connect to your machine. Local mode sets aside three protections a cloud install has: no microVM per run, open egress (no run proxy), and your login in the same VM as the agent's commands (decision 66). Every door says so.

## 0. Before you start

**Accounts.**

| You need | Why |
|---|---|
| A Claude plan (Pro or Max) | Runs use your own seat (route `seat`, decisions 47 and 69). Own machine, own repositories, own work only |
| Extra usage **off** on that plan (claude.ai → Settings → Usage) | A run that hits the plan limit then stops instead of spending money. Setup asks you to confirm |
| A GitHub account, admin on the repositories the factory will work on | The factory works only on your own repositories (local mode refuses any other) |
| A private repository of yours for the tracker (for example `factory-tracker`) | Local mode keeps work items as GitHub Issues there (`x-asf.deployment.tracker`) |
| GitHub Pro, if those repositories are private and personal | Rulesets on a private repository of a personal account need a paid plan |
| Optional: a Slack workspace | A DM door to the factory |
| Optional: a Langfuse Cloud project (EU, Hobby) | Traces with fixed fields, never text |

**Machine.** The VM takes 4 CPUs, 6 GiB of memory and 40 GiB of disk (`core/vm/lima.yaml`).

**Tools.** Check first, install only what is missing.

| Tool | Check | Install (macOS) |
|---|---|---|
| Node.js ≥ 24.11 | `node -v` | `brew install node@24`, then follow brew's note to put it on your `PATH` |
| pnpm, through corepack | `corepack --version` | Comes with Node 24. `corepack enable` (step 2) |
| Lima ≥ 1.0 | `limactl --version` | `brew install lima` |
| PostgreSQL 16 binaries (no server needs to run) | `"$(brew --prefix postgresql@16)/bin/postgres" --version` | `brew install postgresql@16` |
| GitHub CLI, logged in | `gh auth status` | `brew install gh && gh auth login` |
| git, ssh, curl | `git --version` | Included in macOS |

Linux: Lima from its release tarball, plus `qemu-system-x86_64` (or `-aarch64`) and access to `/dev/kvm`; `postgresql-16` from your distro, or set `PG_BIN`.

## 1. Get the code

**Why.** `main` holds the code, the docs, these guides and the agent commands. It runs locally in local mode (step 6).

```sh
git clone https://github.com/rmadrazo97/agentic-software-factory.git ~/asf   # or your fork's URL
```

**Success:** `ls ~/asf/core/scripts/poc-setup.sh` exists. From here on, every `core/` command runs in `~/asf/core`.

## 2. Build

**Why.** Setup and the `factory` command run the built packages.

```sh
cd ~/asf/core
corepack enable
pnpm install --frozen-lockfile
pnpm build
```

**Success:** no errors, and `packages/cli/dist/bin.js` exists.

## 3. Run setup

**Why.** One script does the one-time work: tools, VM, Postgres, the two GitHub Apps, the `claude` login, Slack, telemetry, and the host files (`service.yaml`, and `host.yaml` on an OFS install).

Run it **in your own terminal**, not through an agent: it asks questions and reads secrets without showing them.

```sh
./scripts/poc-setup.sh          # --no-slack skips Slack; --no-telemetry skips Langfuse; --no-oauth skips the MCP door's sign-in
```

You can run it again at any time. A finished step says `ok` and is skipped. The end lists what is still to do. The first run always lists the control repo (step 5 below).

Setup keeps each value as soon as it is valid. If you stop it, or a value is wrong, run it again: it asks only for what is still missing, never for a value it already holds. A wrong answer is asked again (three tries) instead of ending setup.

Setup does not write the `deploy` block of `service.yaml`: until you add it, setup warns `no deploy block` and lists adding it as still to do; step 6 adds the local block by hand. Setup rewrites `service.yaml` on every run but **keeps your `deploy` block** as you wrote it, and then says `local mode` instead of the warning.

On an OFS install (one whose control repo holds an OFS tree, step 5), setup also writes `~/.config/asf/host.yaml` (0600) beside `service.yaml`: only bindings, trust anchors and secret bindings, never a setting. It rewrites the keys it owns (the GitHub Apps, Postgres, the VM, ports, the door token bindings, `oauth`) and keeps every other key and binding you added. It does not keep comments. It checks the file with the service's own loader and says `the service accepts it (read at start once the applied factory is an OFS tree)`. A legacy install never gets a `host.yaml`.


| Setup step | What you do | Success |
|---|---|---|
| 1 Tools | Nothing. It links `factory` into `~/.local/bin` and picks the instance's ports | `ok` lines. If it says so, add `~/.local/bin` to your `PATH` |
| 2 VM | Wait. It creates the VM `asf` and pins the latest Claude Code (`--claude-version <x.y.z>` to choose) | `provisioned; claude <version> pinned` |
| 3 Postgres | Nothing. Private Postgres on a unix socket, no TCP port | `database 'asf' migrated` |
| 4 GitHub Apps | Create two Apps in your browser (below) and paste IDs | `App <id>`, `identity App` |
| 5 MCP door sign-in | Nothing, if the identity App has its callback URLs | `issuer https://github.com/login/oauth` |
| 6 `claude` login | Sign in inside the VM (below) | `the run user has a claude login` |
| 7 Extra usage | Check claude.ai → Settings → Usage, type `off` | `confirmed on <date>` |
| 8 Slack (optional) | Create the Slack app (below) | `test message sent to your DM` |
| 9 Telemetry (optional) | Paste the Langfuse host and two keys into setup's prompts | `the endpoint accepted an empty request` |
| 10 Service config | Nothing; written once nothing is missing. On an OFS install, `host.yaml` too | `the service accepts it` |
| 11 User service (optional) | Nothing on a first run: it waits for the deploy block (step 6) | `not yet: ...`; after step 6, `./scripts/poc.sh install-service` |
| 12 `factory status` | Read it | See step 6 below |

### The factory App (setup step 4)

**Why.** The service acts on GitHub as this App: it pushes `factory/**` branches, opens pull requests, sets `factory/verify` and merges after your approval.

Setup opens GitHub's "new App" page with the permissions filled in. Check them:

| Permission | Level |
|---|---|
| Contents | Read and write |
| Pull requests | Read and write |
| Commit statuses | Read and write |
| Issues | Read and write (the tracker repo, [step 6](#6-turn-on-local-mode)) |
| Checks | Read |
| Metadata | Read |
| Administration, Workflows, Secrets, Actions | **No access** |
| Webhook | Inactive |

An App made with an older setup lacks **Issues: Read and write**, which local mode needs for the tracker repo. Add it in the App's Permissions & events, then accept it on the installation ([step 6](#6-turn-on-local-mode)).

On the page:
1. Type a name (App names are global, for example `asf-<your login>`).
2. Leave **Enable Device Flow** unticked. Nobody signs in with this App: its user token could approve and merge as you.
3. Choose "Only on this account". Create the App.
4. Note the App ID and the Client ID. Click "Generate a private key": a `.pem` file downloads.
5. "Install App" → only select repositories → the repositories the factory will work on, **and the factory repository you cloned in step 1** (your fork): the service reads the core pack from it (step 4).

Paste the App ID, the Client ID and the **path** of the `.pem` file into setup's prompts. Setup copies the key to `~/.config/asf/github-app.pem` (0600). Then delete the download.

Setup saves the App ID and the Client ID as soon as you type them. The key path may start with `~`, carry quotes, or be dragged in from Finder. A path with no private key in it is asked again (three tries). If you stop there, the next run says `Using App <id>` and asks only for the key; it does not open the "new App" page again. `--redo github` starts over with a new App. The identity App below works the same way.

The CI credential check refuses an App that holds Administration, Workflows, Secrets or Actions. The App can never write under `.github/`.

### The identity App (setup step 4, continued)

**Why.** `factory accept` signs you in with it (device flow) to prove it is you. It has no permissions, so its token can read who you are and nothing else.

Setup opens a second "new App" page:
1. Type a name (for example `asf-signin-<your login>`).
2. Tick **Enable Device Flow**. Keep "Expire user authorization tokens" ticked.
3. Keep the two callback URLs the page fills in: `http://127.0.0.1/callback` and `http://localhost/callback`. Your own agent's sign-in to the MCP door returns there.
4. Leave every permission at "No access". Webhook inactive. "Only on this account".
5. Create it and paste its Client ID into setup. Do not install it. It needs no private key.

### The `claude` login in the VM (setup step 6)

**Why.** Runs start your unmodified `claude` headless inside the VM, as the user `asf-run`. The factory never reads, stores or forwards the login.

```sh
limactl shell asf sudo -iu asf-run claude
```

Sign in with your own account, check `/status` (it shows your plan), then exit. Use your own seat only: never a shared login, never a `setup-token`, never for client work.

### Slack (setup step 8, optional, about 5 minutes)

**Why.** A DM door: `request`, `status`, `needs-you`, `kill`, `pause` and more from your phone. `accept` still happens only in your terminal.

1. Slack → "Create New App" → "From an app manifest" → your workspace. Paste the manifest setup prints (it is `core/slack/manifest.yaml`: Socket Mode, DM only, scopes `chat:write`, `im:history`, `im:write`).
2. "Install to Workspace". The bot token (`xoxb-…`) is on the OAuth page.
3. Basic Information → App-Level Tokens → generate one with the scope `connections:write` (`xapp-…`). A manifest cannot request it.
4. Your member ID: your Slack profile → ⋮ → "Copy member ID".
5. Type the two tokens into setup's prompts (not shown) and the member ID. Never paste them anywhere else.

Setup writes `~/.config/asf/slack.yaml` (0600) and sends a test message to your DM.

For a client team later (decision 71), the client's own Slack admin creates their own app from the same manifest and installs it; their tokens never reach us. For your local PoC, it is your own workspace and your own DM.

## 4. The core pack (nothing to publish)

<!-- AU-11 (#4): the core pack comes from the factory checkout itself; no pack repo, no tag. -->

**Why.** The factory's agents, skills, kit text and onboarding scripts come from the core pack, locked by commit and hash. With no valid lock, every run fails start check `lock`.

Nothing to do here. Step 5 pins the core pack from the factory repository you cloned: its `packs/core` folder, at the commit your checkout runs (its `vX.Y.Z` tag when it has one, for example `v0.9.0`), from its GitHub `origin`. `factory init` fetches that commit with your own git, copies the pack's files into `.factory/` (`workers/`, `stages/`, `skills/core-*`, `x-asf/kit/` and `x-asf/packs/core/`), and writes `factory.lock` (lock v2: the commit and a hash of every copied file). These copied files are the pack: do not edit them by hand. `factory install --update` rewrites them when you move the pin. Two conditions:

- The factory App is installed on that repository (step 3). With an upstream `origin` you cannot install it on, work from your own fork.
- That commit is on GitHub. If your checkout is ahead of `origin`, setup pins the newest commit `origin` has and says so.

To pin a pack repository of your own instead (as before), pass `--pack-url <https URL> --pack-ref <vX.Y.Z or commit>` to `--init-repo`, and `--pack-path <folder>` if the pack is not at its root. A pack must ship the `ofs/` output (`ofs/pack.ofs.yaml`); a tag ref must equal the pack's version.

**Success:** `factory init` prints `.factory: <n> files written; .factory/factory.lock written (core <ref> at <commit>)`. If it refuses the pin, setup says `factory init refused (above): asf-init goes without .factory/` and lists what to fix.


## 5. Prepare the control repo

**Why.** The control repo holds `.factory/`: the factory's whole configuration. The service applies it only from the protected default branch, after you merge it.

**Which repo?** The first repo you prepare becomes the control repo, and it is also your first app (an entry under `repositories[].x-asf.apps` for the control repo itself, trigger `request`). The simplest start is a small real repo of yours. Every later repo is onboarded from here (guide 02).

The factory App must be installed on it (step 3).

```sh
cd ~/asf/core
./scripts/poc-setup.sh --init-repo ~/src/my-app                       # a local checkout
# or: ./scripts/poc-setup.sh --init-repo https://github.com/<you>/my-app --push
```

It asks for:
- **The session lane number** (default 2): how many of your ready session pull requests get a review brief at a time. 0 to 3. It becomes `maxOpenPRs` of `automations/attended/automation.md`.
- **The model ID** for `tier/coding-mid` (default `claude-opus-5-5`). Write-once.
- Nothing for **the core pack**: the factory's own `packs/core` (step 4).
- **Confirmation** before it applies the three rulesets (`core/github/rulesets/`) through your own `gh`. First it checks your GitHub plan: on a private repository of a free personal account, rulesets need GitHub Pro (or a public repository), so setup says so, skips them and lists them as still to do, instead of failing later.
- **Confirmation** before it pushes the branch `asf-init`.

`asf-init` holds `.factory/` as an [OFS profile-1 tree](../factory-as-code/README.md), written by `factory init` and checked with `factory validate`, plus `CODEOWNERS` (`* @you`), an `AGENTS.md` stub, and a read-only `permissions` block on each workflow that has none. Your working tree and current branch are not touched. The tree looks like [examples/hello-world](../factory-as-code/examples/hello-world/.factory):

```text
.factory/
  factory.yaml                        # the factory: repositories and apps, workerDefaults, blueprint, x-asf
  factory.lock                        # lock v2: the pinned packs and a hash of every copied file
  automations/development/automation.md   # requests start at triage
  automations/attended/automation.md      # your own sessions (the session lane number)
  runners/sandbox.yaml                # the Lima VM
  workers/  stages/  skills/core-*/  x-asf/kit/  x-asf/packs/core/   # copied from the core pack
```

Your answers that are settings go into `factory.yaml`, so into this pull request: the model ID (`x-asf.models.tiers`), the core pack pin (`x-asf.packs.core`), autopilot, your daily run cap (`x-asf.operations.dailyRunCap`), your live steps (`x-asf.operations.liveSteps`), your `deploy.mode` and `deploy.clientWork` from `service.yaml` (`x-asf.deployment`), and the extra-usage date (`x-asf.models.seat.extraUsageOffConfirmedAt`). Read them in the pull request. Add the tracker block of step 6 to `x-asf.deployment` on the branch before you merge, or in a follow-up pull request.

With `--no-github`, setup writes no `.factory/` (init must fetch the pack) and a to-do says how to finish. A control repo that already has a `.factory/` is left as it is; if that tree is OFS, setup marks the install OFS and writes `host.yaml`.


Open the pull request (setup prints the link), read it, and **merge it yourself as repository admin**.

**Success:** setup ends with `the service accepts it` for `service.yaml`; after the merge, the CI credential check passes in `factory status`.

Fill the `AGENTS.md` stub in an ordinary pull request: install, build and test commands, conventions, risks. Runs and your own sessions read it. `/factory-onboard-repo` can help you draft it.

## 6. Turn on local mode

**Why.** Without `mode: local`, `main` is a cloud install and refuses to start (it needs the E2B microVM, Envoy and the seat box). `mode: local` wires the Lima VM instead, on your seat, for your own repos.

**Where it lives in R1.** Until the control repo's OFS tree has applied once, the service starts from `service.yaml` in full, so it needs the `deploy` block there. Once the OFS tree has applied, start reads `host.yaml` and the applied code instead, and the same values must be in `x-asf.deployment` in `.factory/factory.yaml`. Write both.

1. Create the tracker repo (private, in your own account) and install the factory App on it. The App needs **Issues: Read and write**: setup's App page asks for it; an App made with an older setup gets it under GitHub → Settings → Developer settings → your App → Permissions & events (then accept the new permission on the installation):

   ```sh
   gh repo create <you>/factory-tracker --private
   ```

2. Add this block at the end of `~/.config/asf/service.yaml` (the file stays 0600; it names no secret):

   ```yaml
   deploy:
     mode: local
     clientWork: false              # required, literally false: local mode is never for client work
     tracker:
       adapter: github-issues
       repo: { owner: <you>, name: factory-tracker }
       label: factory
       keyPrefix: GH
   ```

   Do not add `sandbox`, `proxy`, `seatBox`, `modelKey` or `organisation`: local mode refuses each and says which. [README](README.md#which-code-you-run-locally) lists every refusal.

3. The same block in the control repo, `.factory/factory.yaml`, by a pull request you merge (or on the `asf-init` branch before you merge it). Paste it at the end, under the file's existing top-level `x-asf:` key: a second `x-asf:` line is refused as `duplicate-key`. Check with `factory validate .`.

   ```yaml
     deployment:                    # a new key under x-asf:, which is already there
       mode: local
       clientWork: false
       tracker:
         adapter: github-issues
         repo: { owner: octo-owner, name: factory-tracker }
         label: factory
         keyPrefix: GH
   ```

   `x-asf.deployment` takes effect at the next service start. After the apply, `service.log` has a `config.restart_needed` line naming the keys. Restart safely ([§10](#restart-safely)): `factory pause`, wait until `factory status` lists no item `running`, `./scripts/poc.sh restart`, `factory resume`.

   On a legacy install, step 2 is all: there is no `x-asf` block.

**Success:** step 7's `factory up` starts, and `service.log` has a `startup.local_mode` line (`microVm: false`, `egressProxy: false`, `loginSeparated: false`).

## 7. Start the service and check health

```sh
factory up          # Postgres, the VM, the service on 127.0.0.1, the Slack door if set up
factory status
```

**Success** looks like this (values differ). `factory status` answers top-down:

```
mode LOCAL MODE (seat route; owner's own repos only; off: …)
ok · no open items
runs today 0/1000 · no live step
more: factory status --detail
```

`factory status --detail` (or `-v`) shows every check:

```
mode         LOCAL MODE (seat route; owner's own repos only; off: no microVM: every run shares one Lima VM (poc-vm); open egress: no run proxy; the claude login is in the same VM as agent commands)
postgres     ok
vm           ok
harness pin  ok  pinned 2.x.y, found 2.x.y
config       ok  applied 1a2b3c4d5e6f
ci check     ok  my-app
extra usage  off, confirmed 2026-12-01
export       off
factory      running
daily runs   0/1000
live step    none
```

If it refuses with `start refused (config): local mode: …`, the text names each field to fix ([troubleshooting](troubleshooting.md)).

**The daily run cap.** Local mode starts at most 1000 runs a day: a safety net against a runaway loop on your own seat, not a budget. A cloud install keeps 10. The one place to change it is `x-asf.operations.dailyRunCap` in `.factory/factory.yaml` (0 to 1000; 0 stops new runs), by a pull request you merge. Remove it to go back to the default. It takes effect when the merged commit applies. To have the factory open that pull request for you:

```sh
factory settings propose dailyRunCap=500 --reason "Fewer runs while I am away"
```

It prints the pull request; you review and merge it on GitHub. The service never merges it.


On a legacy install, the cap is `dailyRunCap` in `~/.config/asf/service.yaml`: setup keeps the line on every rerun, `ASF_DAILY_RUN_CAP=<n> ./scripts/poc-setup.sh` writes it, and it takes effect at restart.

**Steps at once.** The factory runs one step at a time by default. To run two at once (triage, builds and fixes on different items overlap), each step needs its own slot VM, built exactly like the first one ([decision 93](../decisions/drafts/parallel-live-steps.md)):

1. `./scripts/poc-setup.sh --slots 2` creates and provisions the slot-2 VM (`asf-2`; `asf-2-<name>` for a named instance), with its own key, and writes `vm.slots` in `service.yaml` (and in `host.yaml` on an OFS install: slot VMs are a binding). Rerunning it changes nothing that is already there.
2. `./scripts/poc.sh copy-login 2` copies slot 1's Claude login into slot 2 inside one pipe: nothing lands on the Mac and nothing is printed. If slot 2's steps then fail on the login (`factory status` shows `login BROKEN` on the `slot 2` line), sign in there yourself with `./scripts/poc.sh login 2` and exit `claude` when done. The copy may stop working if the seat's login tokens rotate; this is not verified yet.
3. Set `x-asf.operations.liveSteps: 2` in `.factory/factory.yaml` by a pull request you merge (or `factory settings propose liveSteps=2 --reason "two live steps"`). It needs `x-asf.deployment.mode: local`.
4. Live steps take effect at the next start (`service.log` has `config.restart_needed` after the apply). Restart safely ([§10](#restart-safely)), then `factory status` shows one `slot` line per slot VM.


On a legacy install, step 3 is a `run:` block in `~/.config/asf/service.yaml` (`run: { maxLiveSteps: 2 }`; setup keeps it on every rerun).

A live-step count above 1 plus the slot VMs bound in `host.yaml` (`vm.slots`) is refused at apply (`slots`); the last valid config stays. On a legacy install it is refused at setup and at start (`start refused (invalid): service config invalid: run.maxLiveSteps is more than the slot VMs …`). A value above 1 outside local mode is refused too. All slots share one seat, so its usage limits are reached faster. The file is read strictly, so an older version of the service refuses a `run:` block or `vm.slots`: delete them before you go back to an older version.

`scripts/poc.sh status` shows which local processes run. Logs: `~/.local/share/asf/logs/service.log` and `slack.log`.

## 8. Optional: your own agent on the MCP door

**Why.** Your own `claude` can then call every factory action except `accept`.

```sh
claude mcp add --transport http factory http://127.0.0.1:7462/mcp
claude              # then /mcp → factory → Authenticate (GitHub asks you to authorize the sign-in App)
```

Whether this sign-in works is spike S3-2 (not yet run). If it fails, it fails closed; the CLI and Slack still work.

## 9. Optional: several factories on one machine

<!-- AU-11 (#18): named instances. -->

**Why.** One factory per client or per experiment, side by side, each with its own configuration, data, VM and service.

```sh
./scripts/poc-setup.sh --instance acme          # then --init-repo as in step 5, also with --instance acme
factory --instance acme up                      # or: ASF_INSTANCE=acme factory up; or factory-acme up
factory instances                               # every instance, its ports and whether it runs
```

Your first install is the instance `default`: nothing about it changes. A named instance (lower case, at most 16 characters) gets its own folders (`~/.config/asf/instances/<name>`, `~/.local/share/asf/instances/<name>`), its own VM `asf-<name>`, its own services, and the next free block of ten ports (API, MCP, accept page, then the Postgres socket number), for example 7471, 7472, 7473 and 7474. A port another instance claims is refused with that instance named. Setup links `factory-<name>` into `~/.local/bin`. Each instance needs its own local-mode block (step 6), its own control repo and its own tracker repo. A named instance's host file is `~/.config/asf/instances/<name>/host.yaml`. If you turn on the accept page on a legacy install ([07](07-optional-modules.md)), set its `deploy.accept.listen.port` to the block's third port: without it the page would take 7463, the first install's, and `up` refuses to start. `factory status` names the instance on its first line when there is more than one.

**Success:** `factory instances` lists both, each `running` after its `up`.

## 10. Move a legacy install to OFS

**Why.** In R1 the service reads a legacy control repo (`apiVersion: asf.dev/v1alpha1` in `.factory/factory.yaml`) or an OFS tree (`schemaVersion: "0.1"`). The legacy format is removed in a later release, so move each control repo while both work. A new install from step 5 is OFS already.

**Before you start.**
- **It is one way.** Once an OFS commit has applied, a later legacy tree is refused (`legacy-format-downgrade`) and the last valid config stays. Merging the old tree back does not undo it.
- **Some installs cannot move yet in R1.** `migrate` refuses, with the reason, an install that uses the accept page's sign-in client (`deploy.pages.<page>.client.file`), the Slack door (`deploy.chat`), webhook alert sources (`deploy.hooks.sources`, the log watch) or the key route (`plan: api`). Keep those installs on the legacy format for now ([07](07-optional-modules.md#where-each-switch-lives)).
- **Move the pack pins first. This is required.** Migrate vendors the packs from the pinned commit, and a pin with no `ofs/pack.ofs.yaml` (any tag before `v0.9.0`) is refused with `lock-pack-manifest`. Set `spec.packs.core.ref` (and each add-on pack's) to `v0.9.0`, or to a full 40-character commit SHA of main before the tag exists. Run `factory install --update`, and merge that pull request first ([the R1 notes](../releases/r1-v0.9.0.md#move-the-pack-pins-to-v090)).

`factory migrate` runs on your machine with your own git. It never talks to the service. In a checkout of the control repo:

```sh
factory migrate .                 # the plan: prints what moves where; writes nothing
factory migrate . --write         # writes the OFS tree, host.yaml (0600) and migrate-report.md
```

- It reads the checkout's `.factory/`, and `service.yaml` and setup's state beside the host file. The host file is `~/.config/asf/host.yaml` by default. For a named instance, add `--instance <name>` (or set `ASF_INSTANCE`), or give `--host <path>`. `--control-repo <owner/name>` names the control repo when the checkout's `origin` does not.
- It writes only when the new tree gives the service exactly the same config as the legacy one. Any difference is listed path by path, and nothing is written.
- It scans every source for secret values first. A hit names the path, never the value, and nothing is written.
- `--write` moves the legacy tree to `.factory-legacy-<time>/` beside the new `.factory/`, and writes `migrate-report.md` there too. It keeps `service.yaml` and setup's state, so a restart before your merge still runs the legacy tree.
- On a tree that is OFS already, it prints `already OFS` and does nothing.

Then:
1. Commit only `.factory/` on a branch. Do not commit `.factory-legacy-<time>/` or `migrate-report.md`. Open the pull request and merge it yourself.
2. After the merged commit applies, `service.log` has `config.restart_needed` (key `host.yaml`), and `factory status` shows `restart      needed: host.yaml`. Restart safely (below), so the service starts from `host.yaml`.
3. Once the service runs well on the OFS tree, delete `.factory-legacy-<time>/`.

### Restart safely

A restart in the middle of a step ends that step: the run is requeued and spends one of its attempts. So:
1. `factory pause`. No new step starts; a live step runs on.
2. Wait until `factory status` lists no item `running`.
3. `./scripts/poc.sh restart`, in your checkout's `core/`.
4. `factory resume`.

On an OFS install, `factory pause` also opens a stop pull request. Leave it unmerged: `factory resume` closes it. If you merged it, `resume` opens a resume pull request, and runs start again once you merge it.

## Before the first real run

The first real runs are also the owner runbook's rung v0.1 (spike S0 and the v0.1 exit). Record results in `core/spikes/<spike>/RESULTS.md` as the [owner runbook](../poc/owner-runbook.md) says, and tick [core/README.md](../../core/README.md) §14.

Next: [04. Your first request](04-first-request.md), or [02. Onboard an existing repo](02-onboard-existing-repo.md).
