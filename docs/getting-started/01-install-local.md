# 01. Install the factory on your machine

> **In short**
> - **You get:** the factory running on your machine in local mode, and a control repo whose `.factory/` the service has applied.
> - **The one command:** `./scripts/poc-setup.sh` in `~/asf/core` (or `/factory-setup` in Claude Code to be walked through it).
> - **Done when:** `factory status` answers `mode LOCAL MODE …` then `ok · …`, and `factory status --detail` shows `ok` on every check.
> - **Next:** [04. Your first request](04-first-request.md).

You run `main` in local mode (`deploy.mode: local`, decision 80). Reference: [core/README.md](../../core/README.md) §1, §2, §5.6 and §10.

**What runs where.** Your machine runs the service, Postgres, the GitHub App key and the API tokens. One Lima VM named `asf` runs every agent step. The VM holds only your `claude` login and the run folders, and it cannot connect to your machine. Local mode sets aside three protections a cloud install has: no microVM per run, open egress (no run proxy), and your login in the same VM as the agent's commands (decision 66). Every door says so.

## 0. Before you start

**Accounts.**

| You need | Why |
|---|---|
| A Claude plan (Pro or Max) | Runs use your own seat (route `seat`, decisions 47 and 69). Own machine, own repositories, own work only |
| Extra usage **off** on that plan (claude.ai → Settings → Usage) | A run that hits the plan limit then stops instead of spending money. Setup asks you to confirm |
| A GitHub account, admin on the repositories the factory will work on | The factory works only on your own repositories (local mode refuses any other) |
| A private repository of yours for the tracker (for example `factory-tracker`) | Local mode keeps work items as GitHub Issues there (`deploy.tracker`) |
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
git clone <your private URL of this repository> ~/asf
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

**Why.** One script does the one-time work: tools, VM, Postgres, the two GitHub Apps, the `claude` login, Slack, telemetry, the service config.

Run it **in your own terminal**, not through an agent: it asks questions and reads secrets without showing them.

```sh
./scripts/poc-setup.sh          # --no-slack skips Slack; --no-telemetry skips Langfuse; --no-oauth skips the MCP door's sign-in
```

You can run it again at any time. A finished step says `ok` and is skipped. The end lists what is still to do. The first run always lists the control repo (step 5 below).

Setup does not write the `deploy` block: until you add it, setup warns `no deploy block` and lists adding it as still to do; step 6 adds the local block by hand. Setup rewrites `service.yaml` on every run but **keeps your `deploy` block** as you wrote it, and then says `local mode` instead of the warning.

| Setup step | What you do | Success |
|---|---|---|
| 1 Tools | Nothing. It links `factory` into `~/.local/bin` | `ok` lines. If it says so, add `~/.local/bin` to your `PATH` |
| 2 VM | Wait. It creates the VM `asf` and pins the latest Claude Code (`--claude-version <x.y.z>` to choose) | `provisioned; claude <version> pinned` |
| 3 Postgres | Nothing. Private Postgres on a unix socket, no TCP port | `database 'asf' migrated` |
| 4 GitHub Apps | Create two Apps in your browser (below) and paste IDs | `App <id>`, `identity App` |
| 5 MCP door sign-in | Nothing, if the identity App has its callback URLs | `issuer https://github.com/login/oauth` |
| 6 `claude` login | Sign in inside the VM (below) | `the run user has a claude login` |
| 7 Extra usage | Check claude.ai → Settings → Usage, type `off` | `confirmed on <date>` |
| 8 Slack (optional) | Create the Slack app (below) | `test message sent to your DM` |
| 9 Telemetry (optional) | Paste the Langfuse host and two keys into setup's prompts | `the endpoint accepted an empty request` |
| 10 Service config | Nothing; written once nothing is missing | `the service accepts it` |
| 11 User service (optional) | Answer `y` to start the factory at login | `installed` |
| 12 `factory status` | Read it | See step 6 below |

### The factory App (setup step 4)

**Why.** The service acts on GitHub as this App: it pushes `factory/**` branches, opens pull requests, sets `factory/verify` and merges after your approval.

Setup opens GitHub's "new App" page with the permissions filled in. Check them:

| Permission | Level |
|---|---|
| Contents | Read and write |
| Pull requests | Read and write |
| Commit statuses | Read and write |
| Checks | Read |
| Metadata | Read |
| Issues | Read and write (the tracker repo only: install the App there too, step 6) |
| Administration, Workflows, Secrets, Actions | **No access** |
| Webhook | Inactive |

On the page:
1. Type a name (App names are global, for example `asf-<your login>`).
2. Leave **Enable Device Flow** unticked. Nobody signs in with this App: its user token could approve and merge as you.
3. Choose "Only on this account". Create the App.
4. Note the App ID and the Client ID. Click "Generate a private key": a `.pem` file downloads.
5. "Install App" → only select repositories → the repositories the factory will work on. Add the pack repository later (step 4 below).

Paste the App ID, the Client ID and the **path** of the `.pem` file into setup's prompts. Setup copies the key to `~/.config/asf/github-app.pem` (0600). Then delete the download.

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

## 4. Publish the core pack

**Why.** The factory's agents, skills, kit text and onboarding scripts come from the core pack, pinned by tag and locked by hash. With no valid lock, every run fails start check `lock`.

From your `main` checkout, so the pack matches the service:

```sh
cd ~/asf
gh repo create <you>/asf-pack-core --private
pack="$(mktemp -d)"
git archive HEAD:packs/core pack.yaml agents skills kit | tar -x -C "$pack"
factory validate "$pack"                      # prints "<folder>: valid (pack)"
cd "$pack" && git init -q -b main && git add -A && git commit -qm "core pack v0.8.0"
git tag v0.8.0 && git push https://github.com/<you>/asf-pack-core main v0.8.0
```

Then install the factory App on `asf-pack-core` too (GitHub → Settings → Applications → Installed GitHub Apps → your App → Configure). Never move a tag you have locked; publish a new one instead.

**Success:** `factory validate` printed `valid (pack)`, and the tag `v0.8.0` is on GitHub. (Any new tag name works; publish a new one whenever `main`'s pack changes.)

## 5. Prepare the control repo

**Why.** The control repo holds `.factory/`: the factory's whole configuration. The service applies it only from the protected default branch, after you merge it.

**Which repo?** The first repo you prepare becomes the control repo, and it is also your first app (`apps.<name>: { repo: . }`, trigger `request`). The simplest start is a small real repo of yours. Every later repo is onboarded from here (guide 02).

The factory App must be installed on it (step 3).

```sh
cd ~/asf/core
./scripts/poc-setup.sh --init-repo ~/src/my-app                       # a local checkout
# or: ./scripts/poc-setup.sh --init-repo https://github.com/<you>/my-app --push
```

It asks for:
- **The session lane number** (default 2): how many of your ready session pull requests get a review brief at a time. 0 to 3.
- **The model ID** for `tier/coding-mid` (default `claude-opus-5-5`). Write-once.
- **The core pack** URL and tag (default URL `https://github.com/<you>/asf-pack-core`; type the tag you published, `v0.8.0`).
- **Confirmation** before it applies the three rulesets (`core/github/rulesets/`) through your own `gh`.
- **Confirmation** before it pushes the branch `asf-init`.

`asf-init` holds `.factory/` (`factory.yaml`, `policies/local.yaml`, `models.yaml` with `plan: seat`, `factory.lock`), `CODEOWNERS` (`* @you`), an `AGENTS.md` stub, and a read-only `permissions` block on each workflow that has none. Your working tree and current branch are not touched.

Open the pull request (setup prints the link), read it, and **merge it yourself as repository admin**.

**Success:** setup ends with `the service accepts it` for `service.yaml`; after the merge, the CI credential check passes in `factory status`.

Fill the `AGENTS.md` stub in an ordinary pull request: install, build and test commands, conventions, risks. Runs and your own sessions read it. `/factory-onboard-repo` can help you draft it.

## 6. Turn on local mode

**Why.** Without a `deploy` block, `main` is a cloud install and refuses to start (it needs the E2B microVM, Envoy and the seat box). `mode: local` wires the Lima VM instead, on your seat, for your own repos.

1. Create the tracker repo (private, in your own account) and install the factory App on it, with **Issues: Read and write** in the App's permissions (GitHub → Settings → Developer settings → your App → Permissions; then accept the new permission on the installation):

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
runs today 0/10 · no live step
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
daily runs   0/10
live step    none
```

If it refuses with `start refused (config): local mode: …`, the text names each field to fix ([troubleshooting](troubleshooting.md)).

`scripts/poc.sh status` shows which local processes run. Logs: `~/.local/share/asf/logs/service.log` and `slack.log`.

## 8. Optional: your own agent on the MCP door

**Why.** Your own `claude` can then call every factory action except `accept`.

```sh
claude mcp add --transport http factory http://127.0.0.1:7462/mcp
claude              # then /mcp → factory → Authenticate (GitHub asks you to authorize the sign-in App)
```

Whether this sign-in works is spike S3-2 (not yet run). If it fails, it fails closed; the CLI and Slack still work.

## Before the first real run

The first real runs are also the owner runbook's rung v0.1 (spike S0 and the v0.1 exit). Record results in `core/spikes/<spike>/RESULTS.md` as the [owner runbook](../poc/owner-runbook.md) says, and tick [core/README.md](../../core/README.md) §14.

Next: [04. Your first request](04-first-request.md), or [02. Onboard an existing repo](02-onboard-existing-repo.md).
