# Quickstart

This page takes you from a clone to a local factory that has shipped one change. It names every prerequisite and every step you do by hand.

```mermaid
flowchart TD
  A["1 Build<br/>pnpm install, pnpm build"] --> B["2 Setup<br/>poc-setup.sh: VM, Postgres, GitHub Apps, claude login"]
  B --> C["3 Control repo<br/>--init-repo opens the asf-init branch"]
  C --> D["4 Deploy block<br/>tracker repo, service.yaml, x-asf.deployment, merge"]
  D --> E["5 Start and check<br/>factory up, factory status"]
  E --> F["6 First request<br/>request, accept, approve, merged"]
  E -.->|"something missing: rerun setup,<br/>finished steps print ok and are skipped"| B
```

**What you get.** The factory service runs on your Mac. A Lima VM runs every agent step. A repo of yours holds the factory's configuration, and the factory has merged one pull request in it after your approval.

**What it costs.** About 15 minutes of commands, plus the account steps: two GitHub Apps, a private tracker repo, and a `claude` login inside the VM. Budget an hour the first time.

## Before you start

| You need | Version | Why |
|---|---|---|
| macOS | with 4 CPUs, 6 GiB memory and 40 GiB disk free for the VM | The only tested host. Linux is untested |
| Lima | 1.0+ | Runs the VM where every agent step runs |
| Node.js | 24, from 24.11 | Runs the service and the CLI. Setup refuses older versions |
| pnpm, through corepack | 10.28+ | Installs the workspace |
| PostgreSQL 16 binaries | 16 | The factory's private database. No server needs to run |
| GitHub CLI (`gh`), signed in | any | Setup applies rulesets with your own `gh` |
| git, ssh, curl | git 2.38+ | Older git works, but merge conflicts then go to you |
| A Claude plan, extra usage off | any | Agent steps run on your own `claude` login |
| A GitHub account, admin on your repos | | The factory works only on repos in your own account |
| GitHub Pro | if your repos are private | Rulesets on private personal repos need it |

On macOS: `brew install lima postgresql@16 gh node@24`. Homebrew keeps `node@24` off your `PATH`: add `$(brew --prefix node@24)/bin`. Use Node 24: Node 25 and later do not ship corepack, which step 1 needs. Setup finds PostgreSQL 16 in Homebrew's folder, or set `PG_BIN`.

**Already run a factory on this Mac?** Read [a second factory on this Mac](#a-second-factory-on-this-mac) before step 2.

> [!WARNING]
> **Local mode is for your own repos only.** It runs with three protections off: no microVM per run (every run shares one VM), open internet egress (no run proxy), and your `claude` login in the same VM as the agent's commands. A prompt-injected agent could read that login. The service refuses to start local mode for client work or for repos outside your account. Read the [security model](security-model.md) before you point it at anything you care about.

## 1. Build

Fork the repo on GitHub (you need read access to it: today it is private, so ask the owner to share it), then clone your fork's default branch. The service reads the core [pack](architecture.md#packs) from your fork, through the factory App you create in step 2. Setup pins the core pack to the commit you run, so that commit must be on your fork.

```sh
git clone https://github.com/<you>/agentic-software-factory.git
cd agentic-software-factory/core
corepack enable
pnpm install --frozen-lockfile
pnpm build
```

Check the build without any account, from `core/`:

```sh
pnpm run validate:examples       # ends with: validate-examples: startup: valid, as expected
node packages/cli/dist/bin.js --help   # Usage: factory [options] [command]
```

The `multi-app` example prints refusals on purpose; the script still exits 0. `pnpm install` warns `Failed to create bin at .../node_modules/.bin/factory` (once or twice): the workspace links the `factory` command before `pnpm build` has made it. It is harmless, and setup links `factory` for you in step 2.

## 2. Setup

Run setup **in your own terminal, not through an agent**. It asks for secrets and reads them without showing them. Pick your app repo (step 3) first: the factory App must be installed on it.

```sh
./scripts/poc-setup.sh            # from core/
```

| Setup step | What you do |
|---|---|
| 1 Tools | Nothing. It links `factory` into `~/.local/bin`; add that folder to your `PATH` if it asks |
| 2 VM | Wait. It creates the VM `asf` and pins Claude Code |
| 3 Postgres | Nothing. Unix socket only, no TCP port |
| 4 GitHub Apps: factory App | Create it in the page setup opens; the permissions are filled in, Issues included. Paste its App ID, Client ID and the path of its downloaded `.pem`. Install it on your fork and your app repo |
| 4 GitHub Apps: sign-in App | Create it in the page setup opens. Tick Enable Device Flow, keep the two callback URLs the page fills in, and paste only its Client ID. Install it nowhere |
| 5 MCP door sign-in | Nothing, if the sign-in App kept `http://127.0.0.1/callback` and `http://localhost/callback` |
| 6 `claude` login | Sign in with your own account: `limactl shell asf sudo -iu asf-run claude` (instance `trial`: VM `asf-trial`), check `/status`, exit |
| 7 Extra usage | Check claude.ai settings, type `off` |
| 8 Slack, 9 Langfuse | Optional. `--no-slack`, `--no-telemetry` skip them |
| 10 Service config | Nothing. Writes `service.yaml`. Warns `no deploy block` until step 4 |
| 11 User service | Nothing on a first run: setup says `not yet` until `service.yaml` has its deploy block (step 4). To start the factory at login, run `./scripts/poc.sh install-service` after step 4 |
| 12 Status | Read it. The service is not running yet |

A finished step prints `ok` and is skipped on the next run. The [install guide](getting-started/01-install-local.md#3-run-setup) shows each App's permissions.

## 3. Control repo

Pick a small repo of your own with CI (the service merges only on green CI), and clone it to `~/src/my-app`. It becomes the control repo, which holds the factory's configuration. It is also your first app: a repo the factory changes.

```sh
./scripts/poc-setup.sh --init-repo ~/src/my-app --push     # from core/
```

It asks for a session lane number (how many of your own session pull requests get a review at once), a model ID, and whether to turn on autopilot (low-risk requests start without your accept). Press Enter for the defaults. It then asks before it applies three rulesets and before it pushes. It pushes a branch `asf-init` with `.factory/`, `CODEOWNERS`, an `AGENTS.md` stub and a read-only `permissions` block in each workflow that lacks one. It then checks the CI credentials. Setup does not touch your working tree. **Do not merge it yet.**

## 4. The deploy block

Setup does not write this. Without it, the service refuses to start.

1. Create the tracker repo: `gh repo create <you>/factory-tracker --private`.
2. Install the factory App on `factory-tracker` (GitHub → Settings → Developer settings → GitHub Apps → your App → Install App). The App needs **Issues: Read and write**. Setup's App page asks for it. An App you made with an older setup lacks it: add it under the App's Permissions & events, then accept the new permission on the installation.
3. Add this to the end of `~/.config/asf/service.yaml`:

   ```yaml
   deploy:
     mode: local
     clientWork: false          # must be literally false
     tracker:
       adapter: github-issues
       repo: { owner: <you>, name: factory-tracker }
       label: factory
       keyPrefix: GH
   ```

4. Add the same values to `.factory/factory.yaml` on the `asf-init` branch, named `deployment`, not `deploy`. The file already ends with the top-level `x-asf:` key: paste this at the end, as a new key under it. Do not add a second `x-asf:` line.

   ```sh
   cd ~/src/my-app
   git fetch origin asf-init && git switch asf-init
   ```

   ```yaml
     deployment:                    # a new key under x-asf:, which is already there
       mode: local
       clientWork: false
       tracker:
         adapter: github-issues
         repo: { owner: <you>, name: factory-tracker }
         label: factory
         keyPrefix: GH
   ```

   Check the file with `factory validate .`. It must print `valid`; a refusal names the line and the fix. Then commit and `git push origin asf-init`.
5. Open the pull request from `asf-init` (setup printed the link), read it, and merge it. The rulesets let a repo admin merge without a second reviewer.

## 5. Start and check

```sh
factory up
factory status
```

The first start applies the control repo, then needs one restart to read its new host file. The service log (`~/.local/share/asf/logs/service.log`) has a `config.restart_needed` line naming `host.yaml`. Restart once, from `core/`:

```sh
./scripts/poc.sh restart
factory status
```

With an instance: `./scripts/poc.sh --instance trial restart`, then `factory-trial status`.

A healthy factory answers:

```text
mode LOCAL MODE (seat route; owner's own repos only; off: no microVM: every run shares one Lima VM (poc-vm); open egress: no run proxy; the claude login is in the same VM as agent commands)
ok · no open items
runs today 0/1000 · no live step
more: factory status --detail
```

The `mode` line always names the protections that are off.

## 6. First request

From your app's checkout (its `origin` picks the app):

```sh
cd ~/src/my-app
factory request --wait "Fix a typo in the README"
```

1. The service creates an item (one piece of requested work) such as `GH-1`, and an issue in the tracker. Triage drafts a plan.
2. `--wait` prints the whole plan and signs you in to GitHub with a device code. You type the key to accept. An agent cannot accept for you.
3. One agent step builds the change in the VM. The service, not the agent, pushes a `factory/` branch and opens the pull request.
4. CI runs. A read-only verify step posts a review comment.
5. You approve the pull request on GitHub. The service merges it.

Follow it with `factory status GH-1 --watch` until it says `merged`.

> [!NOTE]
> **The service merges only on green CI.** In a repo without CI, verify starts after 10 minutes and always fails, and the service never merges. You review and merge by hand.

## If it fails

| Symptom | Cause | Fix |
|---|---|---|
| `Node.js >= 24.11 is required` | Node too old | Install Node 24, check `node -v` |
| Service log: `start refused (deploy)`, naming `deploy.sandbox` | No `deploy` block | Step 4 |
| `poc.sh` or `factory up`: `... has no deploy block` | No `deploy` block in `service.yaml` | Step 4.3 |
| `--instance is given twice` | Two different instance names on one line | Give one |
| `no API token at …: run scripts/poc-setup.sh first` | Setup has not finished | Rerun setup |
| `factory validate`: `duplicate-key` | A second `x-asf:` line in `factory.yaml` | Step 4.4: one `x-asf:` key, `deployment:` under it |

`factory doctor` checks the sign-in App's files on this host, read-only. Everything else: [troubleshooting](getting-started/troubleshooting.md).

## A second factory on this Mac

Give a trial factory its own instance from the first setup command. It gets its own VM, folders, services and ports, and needs its own control repo and tracker repo. Use `factory-trial` wherever this page says `factory`, and add `--instance trial` to every `poc-setup.sh` and `poc.sh` command. The flag may stand before or after the command; two different names on one line are refused.

| Thing | Default | With `--instance trial` |
|---|---|---|
| Setup | `./scripts/poc-setup.sh` | `./scripts/poc-setup.sh --instance trial` |
| Restart | `./scripts/poc.sh restart` | `./scripts/poc.sh --instance trial restart`; the same for `install-service` |
| Control repo | `./scripts/poc-setup.sh --init-repo ~/src/my-app --push` | `./scripts/poc-setup.sh --instance trial --init-repo ~/src/trial-app --push` |
| CLI | `factory` | `factory-trial` (or `factory --instance trial`); your `factory` stays as it was |
| VM | `asf` | `asf-trial` |
| Ports | 7461 (API), 7462 (MCP) | the first free block from 7471 |
| `service.yaml` | `~/.config/asf/service.yaml` | `~/.config/asf/instances/trial/service.yaml` |
| Service log | `~/.local/share/asf/logs/service.log` | `~/.local/share/asf/instances/trial/logs/service.log` |

## Read next

- [How it works](how-it-works.md): what happened between your request and the merge.
- [Using it](using-it.md): every way to talk to the factory.
- [Configuration as code](configuration.md): what you can change and how.
