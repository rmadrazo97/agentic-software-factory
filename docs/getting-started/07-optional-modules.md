# 07. Optional modules (v1.x)

> **In short**
> - **You get:** how to switch on, check and switch off each optional module; each is off until you do.
> - **The one command:** per module, a key or a file in the control repo's `.factory/` (by a pull request you merge), sometimes with a secret binding in `~/.config/asf/host.yaml`.
> - **Next:** nothing here is needed for daily use; do guides 01 to 05 first.

> 2026-12-02. The v1.x modules are built on `main` and tested on fakes. Each is **off** until you switch it on. This page says how to switch on each one on your local install (`deploy.mode: local`, decision 80), how to check it, and how to switch it off. Sources: the [v1.x plan](../poc/plan-v1.x.md) and the build notes in `core/.build/notes/` (`v1x-closeout.md`, `v1x-wave1.md`, `v1x-cht-cur.md`, `v1x-map-npr.md`, `v1x-shd-prs.md`, `v1x-fix-*.md`). Every key below was checked against the code on `main`.

> 2026-12-15, release R1. Each switch is now code in `.factory/` (an [OFS profile-1 tree](../factory-as-code/README.md)), and the host keeps only bindings in `host.yaml`. [Where each switch lives](#where-each-switch-lives) maps every legacy key to its new home. A legacy install keeps the old homes (`service.yaml` `deploy`, `.factory/policies/local.yaml`, `spec` in `factory.yaml`) through R1.

None of this is needed for daily use. Do guides 01 to 05 first.

## How the switches work

- **Absent is off.** With a module's key or file absent, nothing of it is loaded, bound, listed or ticked. Your install behaves as v0.8.
- **Present but wrong refuses.** A wrong module setting in `.factory/` makes apply refuse that version (the last valid one stays), and `service.log` names it (`MAP: …`, `pack.new-product-…`). A wrong value the start reads refuses the start and names the module: `start refused (config): accept: …`, `schedules.<lane>: …`, `ask …`, `chat door: …`, `redactor presidio: …`.
- **Everything is a pull request.** Write the change in `.factory/`, run `factory validate .`, open a pull request on the control repo and merge it yourself. The service never merges a `.factory/` change.
- **When it takes effect.** At the next apply (once the merge applies): `x-asf.policy`, the apps' settings, skills, packs, `x-asf.operations.dailyRunCap` and pauses. At the next service start (`service.log` has `config.restart_needed` until then; restart safely: `factory pause`, wait until `factory status` lists no item `running`, `scripts/poc.sh restart`, `factory resume`, in your checkout's `core/`, because a restart mid-step ends the step and costs the run an attempt; [01 §10](01-install-local.md#restart-safely)): `x-asf.deployment`, automations (`enabled` and their cron), webhooks, `x-asf.operations.liveSteps` and `sessionPollSeconds`, and anything in `host.yaml`.
- **Secrets stay in files.** Code names a secret (`secretName: ALERT_HOOK_SECRET`); `host.yaml` binds that name to a 0600 file with a declared use. Never a value in code or in chat.
- **Explain in R1.** On an OFS tree, `factory explain` has four targets: `blueprint`, `operations`, `automations` and `deviations`. The `factory explain policy.…`, `factory explain apps.…`, `--diff` and `--would-accept` lines below work on a legacy tree only in this release; on an OFS tree read the value in `factory.yaml` and run `factory validate .`.


On a legacy install: keys in the `deploy` block of `~/.config/asf/service.yaml` take effect when you restart the service; keys in `.factory/` once you merge them.

**Check a start.** After a restart, read the start-up lines:

```sh
grep -E '"startup\.(accept|schedules|ask|chat|redactor)"' ~/.local/share/asf/logs/service.log | tail -n 5
```

## Where each switch lives

| Legacy home | OFS home (R1) |
|---|---|
| `.factory/policies/local.yaml`, `spec.<key>` (`autoAccept`, `reviewAgent`, `mergeTiers`, `ceilings`, `levels`, `onboarding`, `autopilot`, `learn`, …) | `.factory/factory.yaml`, `x-asf.policy.<key>`, the same fields |
| `spec.apps.<app>` in a policy (`triggers`, `readers`, `credentials`, `reviews`) and in `factory.yaml` (`repo`, `path`, `skills`, `toolchains`, `tracker`, `maxParallelRuns`) | one entry `repositories[].x-asf.apps.<app>` under the app's repository (`owner`, `name`) |
| `spec.skills`, `spec.packs` in `factory.yaml` | `x-asf.skills`, `x-asf.packs` |
| `spec.lanes.<lane>` | a file `.factory/automations/<lane>/automation.md` |
| `deploy.schedules.<lane>` | the `schedule.cron` of that automation |
| `deploy.ask` | `.factory/automations/ask/automation.md` (`enabled: false`, or no file, is off) |
| `deploy.hooks.sources` | `.factory/webhooks/<name>.yaml` + a `use: hook` binding in `host.yaml` |
| `deploy.chat` and `spec.chat` | `integrations: [{type: slack, x-asf: {door, history}}]` |
| `deploy.tracker`, `depWatch`, `accept`, `redactor` (minus its URLs), `mode`, `clientWork` | `x-asf.deployment.<key>` |
| `deploy.redactor.url`, `anonymizerUrl` | `host.yaml` `redactor` |
| `dailyRunCap`, `run.maxLiveSteps`, `sessionPollSeconds` in `service.yaml` | `x-asf.operations.dailyRunCap`, `liveSteps`, `sessionPollSeconds` |
| a registry file path (`deploy.credentials[].file`) | `x-asf.deployment.credentials[].secret` + a secret binding in `host.yaml` (`secrets.<NAME>: {file, use}`). Not startable in R1: see below |

**Not on an OFS install in R1.** These cannot start yet from an OFS tree: the service refuses with `this release cannot start with yet`, or the module cannot find its credential, and `factory migrate` refuses an install that uses them. Keep them on a legacy install for now:
- [ACC](#acc-accept-screen), the accept page (its identity client is a credential registry entry the host binding cannot carry yet);
- [CHT](#cht-team-chat), the team chat door;
- webhook alert sources (the log watch, [guide 06](06-security.md));
- a key route (`workerDefaults.harness.auth.source: secret`).

## At a glance

| Module | What it does | Switch (absent = off) | Works in local mode? |
|---|---|---|---|
| [ACC](#acc-accept-screen) | Accept a brief on a web page | `x-asf.deployment.accept` (legacy: `deploy.accept`) | Legacy install only in R1 |
| [TRG](#trg-schedules) | Start a lane's agent on a clock | an automation with a `schedule` trigger + `schedule` in the app's triggers | Yes (tested in local mode) |
| [ASK](#ask) | Answer a question from your context files, with checked quotes | `automations/ask/automation.md`, enabled (legacy: on by itself; off with `deploy.ask: false`) | Yes (tested in local mode) |
| [CHT](#cht-team-chat) | A Slack door for your team, each person as themselves | legacy `deploy.chat` (needs `accept`) + the team door's own token | Legacy install only in R1; on fakes yes, a real Slack install on a loopback page is untried |
| [CUR](#cur-curator) | Propose removals of stale context, one pull request at a time | a schedule automation on stage `context-review` | Yes (tested in local mode) |
| [MAP](#map-multi-app) | Several apps in one repo; read access to other apps | `path` and `readers` of the app in `repositories[].x-asf.apps` | Yes, one-repo apps and readers (tested in local mode). Cross-app items are not built |
| [NPR](#npr-new-product-pack) | The new-product skill in every `spec` step | `x-asf.packs.new-product` and the lock | Yes (tested in local mode) |
| [SEC](#sec-scheduled-scan) | A scheduled security scan that raises a private request | `x-asf.packs.security` + a schedule automation on stage `scan-scanner` | Should: the clock is tested locally, this scenario on the key route only |
| [SHD](#shd-shadowing) | Draft a skill from one recorded task, text only | the sheet's shadowing block + written consent, on your machine | Yes: no service involved |
| [SKL](#skl-skills-per-app) | Give one app's runs (or every app's) your own skills (for example Rust conventions) | the app's `skills`, or `x-asf.skills` | Yes (tested on fakes and the real store) |
| [VIS](#vis-visuals-mermaid-and-html) | Mermaid diagrams and an HTML mock of each feature at triage and spec (AU-19) | `x-asf.packs.visual` + `visual:<name>` in the app's `skills` | Yes (tested on fakes and the real store) |
| [EXP](#exp-feature-explainer) | A clickable block diagram of a feature, with the code behind each box once it is built (AU-20) | `x-asf.packs.visual` + `visual:explain` in the app's `skills` | Yes (tested on fakes, the real store and in Chromium) |
| [PRS](#prs-presidio) | Redact names and the like before triage reads a request | `x-asf.deployment.redactor` + `host.yaml` `redactor.url` | The code yes (tested in local mode with a fake Analyzer); the shipped Compose overlay is not for a Mac |

A good order: ACC, then ASK, then TRG with CUR or SEC. MAP and NPR when a project needs them. CHT, SHD and PRS only when you have the need.

## Shared steps

### A credential registry entry (legacy install)

ACC and CHT name **registry entries**, not secrets. In R1 both run on a legacy install only, so this block is `service.yaml`'s. Each entry is one item of `deploy.credentials`; the secret sits in its own 0600 file.

```yaml
deploy:
  credentials:
    - name: accept-identity          # the name the module refers to: a-z, 0-9, -
      kind: github-app               # github-app | oauth-app | slack-oauth-client | slack-bot-token | slack-app-token
      clientId: <public client ID>   # only for github-app, oauth-app and slack-oauth-client
      file: /Users/<you>/.config/asf/accept-client-secret   # absolute path, 0600 (on Linux /home/<you>/…)
      owner: owner                   # a role, never a person's name
      rotatesOn: on-departure        # or a date, yyyy-mm-dd
      production: false              # always false
```

A name that looks like a token (`xoxb-…`, `xapp-…`, `sk-ant-…`) is refused: a token never goes in this file.

### Pin an add-on pack (NPR, SEC, VIS)

On an OFS install, pin the add-on pack from the factory repository, like the core pack: the same `git` and `ref` as `x-asf.packs.core`, with its own `path`. That URL is already in `x-asf.policy.packs.allow`, and the App is already installed there, so there is nothing to publish:

```yaml
x-asf:
  packs:
    core: { git: https://github.com/<you>/<factory repo>, ref: v0.9.0, path: packs/core }   # as setup wrote it
    security: { git: https://github.com/<you>/<factory repo>, ref: v0.9.0, path: packs/security }
```

Then, in your control repo checkout:

```sh
factory install --update      # copies the pack's files into .factory/, adds its stages to blueprint:, rewrites factory.lock
factory validate .
```

Open the pull request with everything `install` wrote and merge it. Never edit the copied files by hand: with a lock, apply refuses a copied file whose hash differs from it (`vendored-file-changed`). A lock-less tree (`--no-lock`) has no hashes, so an edit there is not caught. The pack's folder must ship the `ofs/` output; `packs/security`, `packs/new-product` and `packs/visual` do. A pack may not ship automations, runners, webhooks or policy (`pack-cannot-govern`): only your own automation turns a pack's stage on.

**On a legacy install**, publish one repo per pack, tagged (the core pack needs none: [01](01-install-local.md) step 4). For the security pack:

```sh
cd ~/asf
gh repo create <you>/asf-pack-security --private
pack="$(mktemp -d)"
git archive HEAD:packs/security pack.yaml agents skills | tar -x -C "$pack"
factory validate "$pack"                      # prints "<folder>: valid (pack)"
cd "$pack" && git init -q -b main && git add -A && git commit -qm "security pack v0.1.0"
git tag v0.1.0 && git push https://github.com/<you>/asf-pack-security main v0.1.0
```

For the new-product pack: `packs/new-product`, archive `pack.yaml skills`, repo `asf-pack-new-product`. Then:

1. Install the factory App on the new pack repo.
2. Add its URL to `packs.allow` in `.factory/policies/local.yaml`. Setup wrote that list with the core pack's URL only:
   ```yaml
   spec:
     packs: { allow: ["https://github.com/<you>/<factory repo>", "https://github.com/<you>/asf-pack-security"] }
   ```
3. Pin it in `.factory/factory.yaml` (`packs.<alias>: { git, ref }`, below), run `factory install --update`, `factory validate .`, and merge the pull request.

`factory validate` checks the pack folder's general shape. The add-on pack's own checks run when the service applies it.

### Turn on agent requests (SEC)

A scan reports by raising a request, so the policy must allow the `raise` tool: `ceilings.tools: [raise]` under `x-asf.policy` in `.factory/factory.yaml` (legacy: `.factory/policies/local.yaml`; [core/README.md](../../core/README.md) §7.1).

---

## ACC: accept screen

**What it does.** A page on `127.0.0.1` where you read a brief and accept it, instead of `factory accept` in your terminal.

**Why.** Hand-overs from your MCP door (and Slack, if set) then carry a link you can click. Only you, the owner, can open a brief or accept on it.

**Legacy install only in R1.** On an OFS install the page's identity client has no home in `host.yaml` yet, so the start cannot bind the page. The steps below are for a legacy install.

**Switch on.** In `~/.config/asf/service.yaml`, inside `deploy`:

```yaml
  credentials:
    - name: accept-identity
      kind: github-app                     # or oauth-app
      clientId: <the identity client's client ID>
      file: /Users/<you>/.config/asf/accept-client-secret
      owner: owner
      rotatesOn: on-departure
      production: false
  accept:
    url: http://127.0.0.1:7463             # the page's origin: links and every Host check use it
    oauthClient: accept-identity           # the registry entry above
    listen: { host: 127.0.0.1, port: 7463 }   # optional; this is the default (host 127.0.0.1 or ::1)
```

**Needs.**
- An identity-only GitHub App (or OAuth app) with **no permissions**, callback URL `http://127.0.0.1:7463/callback`. Never the factory App.
- Its client secret in `~/.config/asf/accept-client-secret`, 0600.
- Optional: `acceptUrl: http://127.0.0.1:7463` in `~/.config/asf/slack.yaml`, so Slack hand-overs link the page (two files, one origin).

**Check.** `scripts/poc.sh restart`; `service.log` has `startup.accept` with the port. Open `http://127.0.0.1:7463`: it shows the GitHub sign-in. A brief's link opens only after you sign in as the owner. `factory accept` still works.

**Off.** Remove `accept` (and `chat`, which needs it) and restart. No page route is bound. The registry entry may stay.

## TRG: schedules

**What it does.** A clock that queues one run of a lane's agent on a cron line, with no item, brief or branch.

**Why.** Recurring checks (SEC, CUR) start without you. It is the clock only: a schedule runs nothing unless its lane names an agent that can run on a schedule.

**Switch on.** Two switches, both needed, in the control repo.

An automation file, `.factory/automations/nightly/automation.md` (one trigger; the body stays empty):

```markdown
---
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: nightly            # the automation's own name
      cron: "17 3 * * *"       # five fields, UTC
stage: scan-scanner            # or context-review (CUR)
x-asf:
  lane: scan
  maxOpenPRs: 1
---
```

And `schedule` in the app's triggers, in `.factory/factory.yaml`:

```yaml
repositories:
  - owner: octo-owner
    name: my-app
    x-asf:
      apps:
        my-app:
          triggers: [request, schedule]
```

The automation takes effect at the next service start after the merge.

On a legacy install it is three switches: `deploy.schedules.<lane>: "<cron>"` in `service.yaml` (restart after), a lane `spec.lanes.<lane>: { triggers: [schedule], agent: security:scanner, maxOpenPRs: 1 }` in `factory.yaml`, and `schedule` in the app's triggers in `policies/local.yaml`.

**Rules.**

| Rule | Value |
|---|---|
| Cron | Five fields in UTC. The minute is one number, so runs are at least an hour apart. No names, `@` macros or seconds |
| Schedules | At most 16. An automation name is `a-z`, `0-9`, `-`, starting with a letter, at most 32 characters |
| First sight | Records the due time only: switching a schedule on starts no burst |
| Missed times | One run per due time; after your Mac slept, the catch-up is one run |
| Live runs | One per app and lane at a time |
| Stages | Only `scan-scanner` (SEC, with the security pack pinned) and `context-review` (CUR); legacy agents `security:scanner` and `core:context-review`. Any other has no agent: on an OFS tree validate refuses it (`guardrail.automation-lane`); on a legacy tree it is logged `schedule.no-agent` and fires nothing |

**Needs.** Nothing else. A scheduled run is read-only, gets no credential and opens no pull request (CUR's is the service's own, below).

**Check.** `service.log` has `startup.schedules` with the lane count. After the next due time: `schedule.fired` (app, lane, run ID). `schedule.live` means a run of that lane is still going.

**Off.** Set `enabled: false` in the automation (or delete it) by a pull request, then restart; `factory settings propose automation.nightly.enabled=false --reason "…"` opens that pull request for you. Or remove `schedule` from the app's triggers. On a legacy install, remove the lane's key from `deploy.schedules` and restart.


## ASK

**What it does.** `ask "<question>"` answers from your context files (`AGENTS.md`, `context/**/*.md`) with quotes the service checks, each with its source, or says "I don't know".

**Why.** A fast, read-only answer that cites the file it came from. It never changes anything.

**Switch on.** On an OFS install, `ask` is on while the tree has an enabled ask automation, `.factory/automations/ask/automation.md`:

```markdown
---
triggers:
  - provider: asf
    event: question_asked
stage: ask
x-asf:
  lane: ask
---
```

The core pack ships the `answer` worker and `stages/ask.md`. With no such file, or `enabled: false`, Ask is off. It takes effect at the next service start after the merge.

On a legacy install, `ask` is on while the **locked core pack** holds the `core:answer` agent (`agents/answer.md`, `skills/answer/`, `kit/ask.md`). A core pack tag published before v1.x does not: pin a newer commit, `factory install --update`, merge. To turn it off there, write `ask: false` under `deploy` in `service.yaml`; an older `ask: {}` line changes nothing and can go.

**Who can ask what.** Any member, from the command line, the console, the MCP door or Slack. The answer holds only text from repos that person can read on GitHub, the control repo included.

**Cost.** Each question is one short model run (at most 12 turns and 3 minutes) on the model tier you set for the runner. It counts towards the month's spend, not towards the daily run cap. With an API key, a question has a small budget of its own ($0.50), recorded like every other budget.

**Needs.** No secret. Built-in caps: 20 questions per person per day, a question of at most 1000 characters; the masked question and cited paths are kept 30 days.

**Check.** `service.log` has `startup.ask` with `on: true`. Then:

```sh
factory ask "Where are the deploy steps written down?"
```

Your own `claude` on the MCP door lists an `ask` tool; the Slack DM door takes `ask <question>`. A question never holds up a request. While every sandbox slot is busy, or the factory is paused, a question is refused with "ask again". A request that needs the slot of a running question takes it: that question ends without an answer. A question counts towards your 20 from the moment the factory starts reading the notes for it, whatever happens next (no free slot after all, a request that took its place, GitHub not answering); one refused before that does not.

**Off.** Set `enabled: false` in `automations/ask/automation.md` (or delete it) by a pull request and restart; on a legacy install write `ask: false` under `deploy` and restart, or pin a core pack without `agents/answer.md`. `factory ask` then says `ask is not enabled on this factory`, and the MCP tool is gone. To keep only some files out, deny their paths (`dataBoundaries.deny`): what only they hold is answered with "I don't know".

## CHT: team chat

**What it does.** A Slack app for your team: each person links their GitHub login once, then uses `/factory request | status | needs-you | ask` in a DM, as themselves.

**Why.** Others can file and follow work without your CLI or your token. Each call runs at the person's own level; they see only their own items.

**Legacy install only in R1.** On an OFS install the door's tokens need credential registry entries the host bindings cannot carry yet, so the service refuses to start with `integrations[type=slack].x-asf.door` in the applied code. The steps below are for a legacy install.

**Switch on.** Needs ACC. In `service.yaml`, inside `deploy`:

```yaml
  credentials:
    - { name: accept-identity, … }                 # ACC's entry
    - { name: slack-client, kind: slack-oauth-client, clientId: <Slack app client ID>,
        file: /Users/<you>/.config/asf/slack-client-secret, owner: owner, rotatesOn: on-departure, production: false }
    - { name: slack-bot, kind: slack-bot-token,
        file: /Users/<you>/.config/asf/slack-bot-token, owner: owner, rotatesOn: on-departure, production: false }
    - { name: slack-app, kind: slack-app-token,
        file: /Users/<you>/.config/asf/slack-app-token, owner: owner, rotatesOn: on-departure, production: false }
  accept: { url: http://127.0.0.1:7463, oauthClient: accept-identity }
  chat:
    kind: slack
    workspace: T0123ABCD                           # the one Slack workspace (its ID)
    install: { oauthClient: slack-client, botToken: slack-bot, appToken: slack-app }
    channels: [C0123ABCD]                          # optional: with history on, only these are read
```

Optional, in `.factory/factory.yaml` under `spec` (decision 65; on an OFS tree: `integrations: [{type: slack, x-asf: {history: false}}]`):

```yaml
  chat: { history: false }     # default. true: the bot may also read mentions in channels it is in
```

**Needs.** The full steps are in [core/packages/chat-team/README.md](../../core/packages/chat-team/README.md). In short:

1. Create a Slack app from `packs/kit/slack/manifest.yaml` (or `manifest-history.yaml` with history on), with `https://factory.example.com` replaced by your `accept.url` (decision 71: your own app).
2. The app's client secret into `slack-client-secret` (0600).
3. An app-level token with the one scope `connections:write`, made by hand in the app's settings, into `slack-app-token` (0600).
4. `slack-bot-token` (0600) holding a placeholder such as `pending-install`. The install writes the real bot token; nobody pastes it.
5. **The team door's own token**, `~/.config/asf/api-token-slack-team` (0600, 32 or more random characters):
   ```sh
   od -An -tx1 -N32 /dev/urandom | tr -d ' \n' > ~/.config/asf/api-token-slack-team && chmod 600 ~/.config/asf/api-token-slack-team
   ```
   It must differ from the CLI's and the DM door's tokens. It is narrow: it reaches only the four team routes (`/v1/chat/request`, `status`, `needs-you`, `ask`) and the three link actions. Every other action and `/healthz` answer 403 `door`, and those seven routes take no other token. With `chat` set and this file missing, the start is refused, naming `chat door`. (`service.yaml` may point elsewhere with the top-level `slackTeamApiTokenPath`; the default is this file.)
6. Restart the service. Open `http://127.0.0.1:7463/chat/install`, signed in as you, and approve.
7. Write `~/.config/asf/slack-team.yaml` (0600; names and paths only): `workspaceId`, `origin` (your `accept.url`), `history`, optional `channels` (comma-separated), `botTokenFile`, `appTokenFile`. Start the team door yourself, beside the service: `node packages/slack/dist/team-main.js` in your checkout's `core/`. `factory up` does not start it yet.
8. Each person: `/factory link` in a DM with the bot, then the code on `http://127.0.0.1:7463/chat/link`.

**Check.** `service.log` has `startup.chat`. The team door prints `not started: …` and exits if a file is missing or wrong. `/factory help` in a DM answers.

**Local mode.** Tested in local mode on fakes. Locally there is no organisation, so levels are the defaults (decision 60): you Ship, the control repo's writers Build, its readers Propose. A GitHub login with no level cannot link. Slack may want an `https` redirect URL; whether it takes `http://127.0.0.1:7463/chat/install/callback` is untried.

**Limits today.** Only you accept briefs, on the page; a member's `accept <key>` says the owner accepts it. A person's GitHub login is kept in memory only, so after a service restart a team `ask` needs them to open the link page once.

**Off.** Remove `chat` and restart; stop the team door process. The team token is no longer read; delete it. Uninstall the Slack app from the workspace.

## CUR: curator

**What it does.** A scheduled run that finds stale context (an orphan file, orphan lines, the losing side of a conflict) and opens **one** pull request that removes it.

**Why.** Context files drift. The curator proposes; you decide. No model call, no item.

**Switch on.** TRG's switches, with the curator's stage. `.factory/automations/context-review/automation.md` (as in [examples/startup](../factory-as-code/examples/startup/.factory/automations/context-review/automation.md)):

```markdown
---
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: context-review
      cron: "41 4 * * 1"       # Mondays 04:41 UTC
stage: context-review
x-asf:
  lane: scan
  maxOpenPRs: 1
---
```

Plus `schedule` in the app's `triggers`. On a legacy install: `deploy.schedules.context: "41 4 * * 1"`, a lane `context: { triggers: [schedule], agent: core:context-review, maxOpenPRs: 1 }`, and `schedule` in the app's triggers.

**Needs.** Nothing else: the curator is part of the core pack (`workers/curator/`), and no pack change is needed. It reads `AGENTS.md`, `**/AGENTS.md` and `context/**/*.md` (with MAP, also each app root's `context/**/*.md`).

**How it behaves.**
- The pull request comes from a branch `factory/context-review/<id>`. It never auto-merges, the service never merges it, and it does not take a development lane slot.
- While one curator pull request is open, no next one is proposed.
- Closing it declines the proposal: it is not proposed again unless the file changes. If you also delete the branch, it can come back once.
- With no ended items yet for the app, it proposes nothing.

**Check.** `schedule.fired` for the lane, then a pull request from `factory/context-review/…`. A proposal that needs written text is held and logged `curator.held needs-text` (not built, below).

**Off.** `enabled: false` in the automation (or delete it), merge and restart; on a legacy install remove the `context` schedule or the lane. Close any open curator pull request.

## MAP: multi-app

**What it does.** Several apps in one repo, each in its own folder, and read-only access from one app's runs to another app.

**Why.** A monorepo works without one app's run touching another's code.

**Switch on.** `.factory/factory.yaml`: each app sits under its repository, with its folder (`path`) and who may read it (`readers`):

```yaml
repositories:
  - owner: octo-owner
    name: storefront
    x-asf:
      apps:
        web:   { triggers: [request], path: apps/web }
        admin: { triggers: [request], path: apps/admin }
  - owner: octo-owner
    name: shared
    x-asf:
      apps:
        shared: { triggers: [request], readers: [web] }   # web's runs may read shared; "*" means all apps
```

On a legacy install, `repo` and `path` go under `spec.apps` in `factory.yaml`, and `triggers` and `readers` under `spec.apps` in `policies/local.yaml`.

**What changes.**
- A run sees its own app root, files under no root, and roots that grant it `readers`. Nothing else.
- A change outside the run's own root publishes nothing (`outside-app`).
- An app in another repo that grants the read is mounted read-only at `readers/<app>/` beside the worktree, from that repo's protected head, less denied paths and harness configs. At most 8 mounts and 400 MB.
- Merge tiers are worked out on app-relative paths. Area paths in a policy are app-relative; one that starts with its app's root is refused (`guardrail.policy-path-app-root`).
- Each `dataBoundaries.deny` entry matches as written **and** under every app root. Adding `path` never un-denies a path.

**Needs.** No secret. In local mode every app repo must be in your own account.

**Check.** `factory validate .` passes; on a legacy tree `factory explain` shows each `apps.<n>.readers` row and where it comes from. A version whose settings break a MAP rule is refused at apply, one `MAP: <code> (app <name>)` line each in `service.log`.

**Off.** Remove `path` and `readers` by a pull request. Two apps on one repo with no `path` are refused (`guardrail.app-repo-duplicate`), so going back means one app per repo.

**Not built.** A devcontainer per app (legacy `apps.<n>.environment`) stays refused; profile 1 has no such field. Cross-app items (decision 21) are not wired: a brief that spans apps is refused at accept (`cross-app-plan`). The agent is not yet told where the reader mounts are. Two apps of one repo that both list an event trigger (`ci-failure`, `dependency-update`) each poll that repo: let one app per repo list event triggers.

## NPR: new-product pack

**What it does.** Every `spec` step also gets the new-product skill: the pitch interview, one stack reference, the baseline and go-live checklists, and the handover template.

**Why.** Helps guide [03](03-start-new-project.md): a new product's first spec starts from a checklist, not a blank page.

**Switch on.** Pin `packs/new-product` ([shared steps](#pin-an-add-on-pack-npr-sec-vis)) in `.factory/factory.yaml`:

```yaml
x-asf:
  packs:
    core: { git: https://github.com/<you>/<factory repo>, ref: v0.9.0, path: packs/core }   # as setup wrote it
    new-product: { git: https://github.com/<you>/<factory repo>, ref: v0.9.0, path: packs/new-product }
```

`factory install --update` copies the pack's files and writes the lock entry; merge everything together. On a legacy install, publish the pack ([shared steps](#pin-an-add-on-pack-npr-sec-vis)) and pin it under `spec.packs`.

**Needs.** The pack's repository with the factory App installed on it, its URL in `packs.allow`.

**Check.** `factory install --frozen` passes. The pin is strict: a lock entry without the `factory.yaml` entry, the reverse, or a git or ref mismatch is `resolve.lock-mismatch`; a URL outside `packs.allow` is `resolve.pack-not-allowed`. A pack that does not load refuses the version (`pack.new-product-<check>`), and no `spec` step starts (`preflight: new-product-pack`). Triage, build, fix and verify are unchanged.

**Off.** Remove `new-product` from `x-asf.packs` (legacy: `packs.new-product`) and run `factory install --update` (it removes the copied files and the lock entry). Merge both in one pull request.

## SEC: scheduled scan

**What it does.** The security pack's `security:scanner` runs on a schedule, reads the app (read-only, no credential), and raises at most one **private** request when it suspects something. No pull request, no page.

**Why.** A regular second look, and nothing happens without you: the raised item waits for you to accept it.

**Switch on.** Pin `packs/security` ([shared steps](#pin-an-add-on-pack-npr-sec-vis)), then:

```yaml
# .factory/factory.yaml
repositories:
  - owner: octo-owner
    name: my-app
    x-asf:
      apps:
        my-app: { triggers: [request, schedule] }
x-asf:
  packs:
    security: { git: https://github.com/<you>/<factory repo>, ref: v0.9.0, path: packs/security }
  policy:
    ceilings: { …, tools: [raise] }
```

Plus TRG's automation, `.factory/automations/nightly/automation.md`, with `stage: scan-scanner`. `factory install --update`, `factory validate .`, merge, then restart (the automation is read at start).

On a legacy install: publish and allow the pack, pin it under `spec.packs`, add the lane `nightly: { triggers: [schedule], agent: security:scanner, maxOpenPRs: 1 }`, `schedule` and `tools: [raise]` in `policies/local.yaml`, and `deploy.schedules.nightly: "17 3 * * *"` in `service.yaml`.

**Needs.** The pack's repository with the factory App on it. No secret.

**Check.** `schedule.fired` for the lane; the run (agent `security:scanner`) ends `done` with no pull request. When it raises, `factory needs-you` shows a private agent-raised item; nothing runs on it until you accept it. `schedule.no-agent` means the security pack is not loaded. On a legacy install, unlike NPR, a security pin that disagrees with `factory.yaml` is silently off (v0.8 behaviour, an open call), so check `factory install --frozen`. On an OFS tree the lock must agree with `x-asf.packs`, or apply refuses (`lock-stale`).

**Local mode.** The clock and the scan step run in local mode (tested). The scheduled-scan scenario itself is tested on the key route only.

**Off.** `enabled: false` in the automation (or delete it), merge and restart. To unpin, remove `security` from `x-asf.packs` and run `factory install --update`. Legacy: remove the lane's schedule or the lane; unpin `packs.security`.

## SHD: shadowing

**What it does.** On your machine, turns one recorded task (an agent session, a terminal cast with no input capture, documents, transcripts, a typed description) into a draft skill and its outcome check. **Text only.** You push the pull request yourself.

**Why.** A way to write down how a task is really done. It is a process gate on a person's machine: no service, door or step is involved.

**Switch on.** Two records, both required, passed on every command:

- `--sheet`: the shadowing block of the compliance sheet, [packs/kit/compliance/shadowing.md](../../packs/kit/compliance/shadowing.md) (`version`, `client`, `size`, `level`, `purposeLimitTerm`, `worksCouncil`, `dpo`, `factoryOwners`, `layout`, `outcomeCheckDir`). Without it: `refused (off)`.
- `--consent`: the shadowed person's **written** consent record, same file (`subjectRef`, `task`, `form: written`, `signedOn`, `documentRef`, `purpose: describe-one-named-task`, `inputs`).

Each take also has a manifest:

```yaml
version: 1
takeId: release-notes-1
task: Write the release notes
goal: Notes a customer can read in two minutes
subjectRef: <opaque ref, the same as the consent's>
onlySubjectAppears: true
inputs:
  - { kind: session, path: /Users/<you>/takes/raw/session.jsonl }
  - { kind: typed-description, path: /Users/<you>/takes/raw/steps.md, author: subject }
```

**Use.** In a terminal (a piped run is refused):

```sh
factory shadow prep --manifest take.yaml --take ~/takes/t1 --sheet sheet.yaml --consent consent.yaml
# open a fresh drafting session on the folder it prints, and only that folder; it writes draft.json
factory shadow bundle --take ~/takes/t1 --sheet sheet.yaml --consent consent.yaml
factory shadow check <draft files> --take ~/takes/t1        # before you push
factory shadow clean ~/takes/t1 --merged                    # or --withdrawn
```

`factory shadow` is hidden from the help. The core pack's `skills/shadow/scripts/prep.sh` runs the same command. The take folder is new and outside the repo.

**Needs.** The two records. The first `prep` makes a take key, `~/.config/asf/shadow-take.key` (0600), that seals each take's record. Keep the drafting session out of `~/.config/asf`.

**Check.** `prep` prints `Prepared take <id>: … no frames` and the folder to open. `check` prints `no hidden text, no raw input path`.

**Self-shadowing.** You can shadow yourself (`level: self-shadowing`), but the gate still wants both records. No code checks that a record is genuine, or that the person at the terminal is the `subjectRef`.

**Off.** Do not pass a sheet: everything refuses `off` and nothing is written. A person withdraws by setting `withdrawnOn` in their consent; then `clean --withdrawn`.

**Not built.** Video, recorder exports and screenshots are refused (`media-off`) by a code constant until the local speech-to-text and OCR spikes pass (call 7). The drafting session's permission config is still a spike.

<!-- AU-8 (issues 14, 29): skills per app. -->
## SKL: skills per app

**What it does.** Attaches skills to one app, or to every app. Their text joins the kit text of that app's `spec`, `build`, `fix`, `verify` and (once it exists) `review` steps, after the fixed rules. Other apps' runs never see an app's own skills. Skills come in three tiers: built in (the core pack's own steps), the factory's own (`x-asf.skills`, every app's; legacy `spec.skills`), and per app (the app's `skills`, added after the factory's; a skill in both loads once). Either list names local skills (`.factory/skills/<name>/SKILL.md` in the control repo), core pack skills (`core:<name>`) or skills of a pinned add-on pack (`security:<name>`, `new-product:<name>`; `visual:<name>` as in VIS). A skill is text only: its frontmatter holds `name` and `description` and nothing else, so it cannot add a tool, a network host or a credential.

**Why.** A Rust project's runs should know your Rust conventions without copying them into the app repo or writing a pack.

**Switch on (a Rust skill in five minutes).** In the control repo, write `.factory/skills/rust-errors/SKILL.md`:

```markdown
---
name: rust-errors
description: How this app handles errors in Rust.
---
# Rust errors

- Library code returns `thiserror` enums; only `main.rs` uses `anyhow`.
- Never `unwrap()` outside tests. Run `cargo clippy -- -D warnings` before you finish.
```

Then list it for the app in `.factory/factory.yaml`:

```yaml
repositories:
  - owner: octo-owner
    name: getrusty
    x-asf:
      apps:
        getrusty:
          triggers: [request]
          skills: [rust-errors, verify-getrusty]   # local names; core:<name> for a core pack skill
```

For every app, list it under `x-asf.skills` instead (`skills: [conventions]`). On a legacy install, the app's `skills` sit under `spec.apps.<app>` and the factory's under `spec.skills`. A local skill name may not start with a pack's name and a dash (`core-`, `security-`, `new-product-`, `visual-`: `reserved-skill-prefix`), and on an OFS tree a local skill folder holds only `SKILL.md`. Onboarding's own drafts (`conventions`, `verify-<app>`) are skills like any other: they load once you list them. Then `factory validate .`, pull request, merge. `.factory/**` is an always-human path: no run can change a skill or the list.

**Check.** `factory validate .` prints one line per skill folder: `skill-loaded … for app getrusty` (or `for every app (spec.skills)`) or `skill-not-loaded … no app lists it` (a notice, never a refusal: the service does not read a folder no app lists). On a legacy tree, `factory explain skills` shows the factory's tier and `factory explain apps.getrusty.skills` the skills each step kind receives, the factory's first (a step whose kit already carries a core skill, such as `verify` and `core:verify`, does not get it twice). Refusals name the skill: `app-skill.missing` (no `SKILL.md`), `app-skill.form` (frontmatter other than `name` and `description`, a name that is not the folder's, hidden text or an HTML comment, an empty body, over 16 KiB), `app-skill.size` (over 48 KiB of skill text per app, both tiers together: local skills at validate, local plus add-on pack skills at apply; core pack skills are not counted), `app-skill.count` (over 8 per app, both tiers together), `app-skill.pack` (a pack that is not `core` or a loaded add-on pack, a pack not pinned and on (`factory.yaml` and the lock agree, the URL in `packs.allow`), or a core skill an app may not attach: only `core:verify`, `core:interview`, `core:spec`, `core:migrate` and `core:review`). When the service applies a version, it loads each add-on pack a list names (allow, commit, content hash) and refuses the version if the pack does not load or does not ship the named skill (`app-skill.pack`); the last valid version stays, so a typo such as `security:scna` never reaches a run. A core skill the locked pack does not ship refuses the step's start (`preflight: app-skill`).

**Off.** Remove `skills` from the app, or from `x-asf` (legacy: `spec`). The folders may stay; they are then not loaded. Merge.

**Not yet.** A third-party skill folder by URL (a pinned source and licence, without writing a pack): copy it into `.factory/skills/<name>/` with its licence in the pull request. (Add-on packs are the factory's own: `security`, `new-product`, `visual`.)

<!-- /AU-8 -->
<!-- AU-19: visual pack. -->
## VIS: visuals (Mermaid and HTML)

**What it does.** When an app's work is triaged or specced, the step may also return up to three visuals: `flow` (a Mermaid flowchart or sequence diagram of the change, at most 25 nodes, plain labels), `mock` (one self-contained HTML page showing what the feature would look like and do) and, at `spec`, `status` (a Mermaid journey of the item's statuses). They come from the `visual` add-on pack's three skills, which are standard `SKILL.md` files: the same folders work in a plain Claude Code session (copy `packs/visual/skills/*` into `.claude/skills/`) and write `flow.mmd`, `mock.html` and `status.mmd` there.

**Why.** People see what a feature would do before they read the brief, on the item and (with AU-2's status comments) on the issue, on the phone too.

**Switch on.** Pin it from the factory checkout you run, like setup's core pack: the same `git` and `ref` as the core pin, with `path: packs/visual` ([shared steps](#pin-an-add-on-pack-npr-sec-vis)). That URL is already in `packs.allow` and the App is already installed there, so there is nothing to publish. Then attach the skills to each app that should get them (as in [examples/startup](../factory-as-code/examples/startup/.factory/factory.yaml)):

```yaml
repositories:
  - owner: octo-owner
    name: getrusty
    x-asf:
      apps:
        getrusty:
          triggers: [request]
          skills: [visual:flow, visual:mock, visual:status]   # any of the three; AU-8's field
x-asf:
  packs:
    core: { git: https://github.com/<you>/<factory repo>, ref: v0.9.0, path: packs/core }     # as setup wrote it
    visual: { git: https://github.com/<you>/<factory repo>, ref: v0.9.0, path: packs/visual } # same repo and ref
```

On a legacy install, the same pins sit under `spec.packs` and the skills under `spec.apps.<app>.skills`.

`factory install --update` writes the lock entry (every pack `factory.yaml` lists, each with its folder); merge everything in one pull request. Pinning alone attaches nothing: only apps that list `visual:<name>` get it.

**Needs.** The pack's repo (the factory checkout, or your own pack repo) with the factory App installed on it and its URL in `packs.allow`.

**Check.**
- `factory validate .`: the pin is strict like NPR's (`resolve.lock-mismatch`, `resolve.pack-not-allowed`); `visual:<name>` without the pin, or a name the pack does not ship, is `app-skill.pack`. A pack that does not load refuses the version (`pack.visual-<check>`) and no attached `triage` or `spec` step starts (`preflight: visual-pack`).
- `service.log`: `visual.stored` (count), `visual.dropped` (name and rule code: `html-script`, `html-handler`, `html-external-url`, `mermaid-html`, …). A dropped visual never fails the brief or the spec.
- The API, with the CLI door token: `curl -H "Authorization: Bearer $(cat <token file>)" http://127.0.0.1:<port>/v1/items/GH-12/visuals` lists them (JSON); `…/visuals/mock` returns the page raw with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; …; sandbox` and `X-Content-Type-Options: nosniff`. Without the pin both read as not found.

**Safety.** A visual is untrusted model text. Mermaid is kept as plain diagram text only (no HTML, `click`, links, URLs, `%%{init}%%` or frontmatter); the console renders it, never the page. An HTML mock is kept only with no `<script`, no `on…=` handler, no `javascript:`, no URL attribute at all (`src`, `href`, `srcset`, `xlink:href`, `action`, `formaction`, `poster`, `background`, …, whatever the value), no `<iframe`/`<object`/`<embed`/`<link`/`<meta`/`<base`/`<form`, no `@import` or `image-set(`, and `url(` only to `data:image/`, all read after character references and CSS escapes are decoded; only an allowlist of plain elements, inline SVG shapes and their attributes, and the common named references; at most 60 KB. Bodies are masked and expire with other run text (30 days). An unaccepted or private agent item's visuals reach the CLI door only, like its brief. The check is one layer: every surface that renders a mock (the API's raw route, the console, anything later) must send `VISUAL_HTML_CSP` (`@asf/api`, as `VISUAL_RAW_HEADERS`) and show it only in `<iframe sandbox="">` <!-- AU fixes S-L4 -->.

**Your own design.** With the pin, a person may send their own static HTML mock with a request: the console's Attach a design, the MCP `request` tool's `design`, or `factory request --app <app> --design mock.html "<text>"` (one UTF-8 page, at most 32 KB; a page saved from a browser usually needs its `<meta>` and `<link>` tags, comments and URL attributes removed first). The service checks it with the HTML mock rules above plus a hidden-text check and refuses the whole request, creating nothing, when it breaks one, or when the `visual` pack is not pinned (`design-unavailable`). It is stored as the item's visual `design`: data, never instructions.

**Off.** Remove the `visual:*` refs from the apps (visuals stop once the merge applies), and remove the `visual` pin with `factory install --update`. Merge. Stored visuals expire on their own.

**Console (follow-up, filed on `asf-gui`).** A board by status with a visual per card: Mermaid rendered by the console itself (`securityLevel: 'strict'`), HTML only in `<iframe sandbox="" srcdoc="…">` (no `allow-scripts`, no `allow-same-origin`) fed from `GET /v1/items/<key>/visuals`.
<!-- /AU-19 -->
<!-- AU-20: feature explainer. -->
## EXP: feature explainer

**What it does.** A page in the style of "AI by Hand": on the left a block diagram of the feature, boxes inside boxes with arrows between them (click a box, or focus it and press Enter, to open it in place; zoom −, 100%, + and Fit); on the right what the selected box does in plain words, a "Details for engineers" disclosure, and the code behind it with line numbers and the lines highlighted. The agent writes only data, `explain.json` (`{version: 1, title, summary, root}`; at most 80 boxes, 5 levels), from the `visual` pack's `explain` skill. At `triage` and `spec` it is the planned design, with no code. After a pull request, `verify` writes the built design with `refs` (file and line range) into the pull request's changed files; the service then reads those lines itself from the forge at the pull request's head (masked, at most 64 KB), never from the agent's text. The same skill folder works in a plain Claude Code session, and `node packs/visual/viewer/render.mjs explain.json --code-root . > out.html` renders the page from a checkout. `packs/visual/examples/autonomy.explain.html` is a rendered example of the factory's own autonomy flow.

**Why verify, not the review agent.** `verify` already reads the diff at the head, runs once per head and writes nothing to the repository. The AU-4 review agent is kept independent of what it reviews, so it never writes an explainer.

**Switch on.** As [VIS](#vis-visuals-mermaid-and-html): the `visual` pack pinned, then add `visual:explain` to each app's `skills`, for example `skills: [visual:flow, visual:explain]`. `factory install --update`, merge. Nothing else: without `visual:explain` on the app no step is offered it.

**Check.**
- `factory explain-feature GH-12 --open` writes the page to a new private temp file, prints its path and opens it in your browser (without `--open` it only prints the path).
- The API, with the CLI door token: `…/v1/items/GH-12/explain.json` (the stored data and code, JSON) and `…/v1/items/GH-12/explain` (the page, with `Content-Security-Policy: default-src 'none'; script-src 'sha256-…'; style-src 'sha256-…'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-scripts` and `X-Content-Type-Options: nosniff`). Without one stored, or without the pin, both read as not found. Anyone who may read the item's status sees the boxes and their text; the code lines are shown only to a person at Build level or above (and to the owner's door token), others see each ref without its lines. AU-19's `…/visuals` routes never return the explainer.
- `service.log`: `explain.stored` (with the number of code ranges), `explain.dropped` (rule code: `unknown-field`, `html`, `markdown-link`, `mention`, `unsafe-char`, `flow-endpoint`, `ref-not-in-pr`, `ref-range`, …). A dropped explainer never fails the brief, the spec or the verify step. A pinned pack that does not load or lacks the skill offers no explainer (`explain.unoffered`, rule `visual-pack`) and the step runs as before; it never refuses the step. The harness gets the `explain` output field loosely typed, so a bad explainer is dropped by the service, never failed by the harness.

**Safety.** The explainer is untrusted model text held to a strict schema: unknown fields, HTML, Markdown links, URLs, @-mentions and control or hidden characters are refused; ids are unique and arrows join siblings only; refs must name changed files of the pull request with sane ranges. No code is shown from a file over 1 MB (its size is checked before it is read) or from a file with a PEM header (`-----BEGIN `) anywhere in it; the whole file is masked before a range is cut from it. The name `explain` is reserved: a VIS visual of that name is dropped (`reserved-name`), and the explainer does not count against VIS's six visuals per item. The viewer is one fixed file shipped with the service (`core/packages/service/static/explain.html`, the same bytes as the pack's copy): vanilla script, no external URLs, the data embedded as JSON with `<`, `>`, `&` and U+2028/9 escaped and every string set as text. Its CSP pins the script and style by hash. Stored with other run text (30 days); private and unaccepted items reach the CLI door only, as for VIS.

**Off.** Remove `visual:explain` from the apps; explainers stop at once. Stored ones expire on their own.
<!-- /AU-20 -->
## PRS: Presidio

**What it does.** A Presidio Analyzer on your own machine finds names, emails and the like in a request's text, and triage reads the redacted text.

**Why.** Less personal data reaches the model. It fails closed: no redaction, no triage.

**Switch on.** Two halves. The behaviour is code, in `.factory/factory.yaml`:

```yaml
x-asf:
  deployment:
    redactor:
      kind: presidio
      fields:
        request.text: { entities: [PERSON, EMAIL_ADDRESS, PHONE_NUMBER] }   # request.text is required
      # optional: timeoutMs (default 5000), maxChars (default 20000; at least 8000)
```

Where the Analyzer runs is a binding, in `~/.config/asf/host.yaml`:

```yaml
redactor:
  url: http://127.0.0.1:3000      # an internal host only: loopback, a private address, one label, or .internal/.local/.localhost/.home.arpa
  # optional: anonymizerUrl
```

Merge, then restart. On a legacy install the whole block, `url` included, goes under `deploy.redactor` in `service.yaml`. The URL takes no credentials, query or fragment. Each field may also set `language` (default `en`) and `scoreThreshold`.

**Needs.** A Presidio Analyzer image, **pinned by digest** (none is shipped; you choose it). The shipped overlay, `core/deploy/compose.presidio.yaml`, is for a Compose install: the Analyzer on an internal network at `172.31.250.2:3000`, no published port, no egress, `ASF_PRESIDIO_ANALYZER_IMAGE` set to the digest. On a Mac, Docker Desktop's containers are not reachable from the host by that address, so locally you would publish it on loopback only, with the overlay's hardening:

```sh
docker run -d --name presidio-analyzer -p 127.0.0.1:3000:3000 -e PORT=3000 -e LOG_LEVEL=CRITICAL \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  mcr.microsoft.com/presidio-analyzer@sha256:<digest>
```

This sets aside one rule of the design (the Analyzer "publishes no port"), which is an open owner call. The code accepts a loopback URL and is tested that way with a fake Analyzer; a real Analyzer on a Mac is untried. Docker is not part of the local setup.

**Check.** At start the service checks the Analyzer's `/health` and the entities; a failure refuses the start, naming `redactor presidio`. `service.log` has `startup.redactor`, then one `redactor.call` line per triage (field, `ok`, span count, time; never text). If the Analyzer goes down later, items stay `created` (`intake.triage.redactor-unavailable`) and triage goes on when it is back.

**Off.** Remove `redactor` (from `x-asf.deployment` by a pull request, and from `host.yaml`) and restart: triage uses the built-in mask only. Stop the container.

<!-- AU-1: standing accept rules and accept from the tracker (plan-autonomy §3, §4; issue #20) -->
## AU-1: standing accept rules and accept from the tracker

**What it does.** Two switches that let a brief start without `factory accept`:

- **Standing rules** (`autoAccept`). A rule names one app, the routes it covers (`direct`, `brief`, `spec`), who may have asked, and an end date. A draft brief that fits a rule is accepted by the service for you on the next intake tick. The run starts as if you had accepted it on the CLI.
- **Accept from the tracker** (`acceptFromTracker`). You comment exactly `/accept` on the item's issue, or add the `factory:accept` label. The service accepts the draft, from the forge's record of who did it. A team member at Build or Ship level may do the same.

**Who may have asked** (`requesters`):

| Value | Meaning |
|---|---|
| `owner` | You: `factory request` in a plain terminal, or an issue you filed |
| `owner-agent` | You, from an agent session (`CLAUDECODE` or `CLAUDE_CODE_ENTRYPOINT` is set) or the MCP door. This is self-reported: an honesty signal, not a gate |
| `raised` | An item an agent raised, with checked evidence |
| `follow-up` | Your `/factory …` comment on an item's issue or pull request (AU-2) |
| `level:ship`, `level:build` | A team member's issue or request (Slack, or the CLI with their own sign-in). The level comes from the people registry (`policy.levels`), read from the forge's record of who asked when the item is made, and again before the accept |

A Propose-level member's request is never accepted by a rule: a Build or Ship person accepts it, on the CLI or with `/accept` on the issue. An unknown author is never accepted by a rule. Comment and issue text never acts: only the forge's record of who commented or labelled counts. The factory App's own acts never count. <!-- R-M4 --> A request through any door is `owner` only when the signed-in person is you; a member is recorded at their level.

<!-- R-L --> **Who accepted, at merge time.** For AU-5's agent-reviewed merge, an accept by you, by a rule, or by a person at Ship level (read again at the merge) counts as yours. A Build member's accept counts only while a rule names `level:build` for that app and brief (its kinds and `maxRisk` included); otherwise you or a Ship person merges it. Your `/accept` counts by your forge ID even if your GitHub login changed; `service.log` then warns `owner.login-mismatch`: update `owner.login` in `host.yaml` (`service.yaml` on a legacy install).

**Never accepted by a rule.** Onboarding, a Program and its children, private items, briefs with open questions, apps below level 2 (no `request` in the app's triggers), cross-app items, expired rules, non-owner authors (and Propose members), event items, gated items, raised items without checked evidence.

**Switch on.** In `.factory/factory.yaml`, under `x-asf.policy` (legacy: `.factory/policies/local.yaml`, under `spec`):

```yaml
  autoAccept:
    - app: my-app
      routes: [direct]
      requesters: [owner, level:ship, level:build]
      expires: 2027-03-01          # the rule stops applying at 00:00 UTC on this date
  acceptFromTracker: true
```

Only your own policy may set them; a pack never can. A wrong value (an unknown app, a `program` route, `level:propose`, a date that does not exist) makes `factory validate .` refuse with a named problem.

**Check.**

```sh
factory validate .
factory explain policy.autoAccept
factory explain --would-accept my-app:direct:owner      # legacy tree only in R1. exit 0: names the rule; exit 1: says why not
factory explain --would-accept my-app:direct:level:propose
```

After a merge, an accepted item's `factory status <key>` says `accepted: accepted by standing rule 0 (policy.autoAccept[0]) at control commit <sha>`, or `accepted on the tracker by a forge-verified person allowed to accept`. The pull request's review brief carries the same line. `service.log` has `intake.auto-accept.accepted` or `intake.tracker-accept.accepted`, and `intake.auto-accept.excluded` (with the reason code) for a draft a rule did not take.

**Off.** Remove `autoAccept` and `acceptFromTracker` and merge. Drafts wait for `factory accept` again. A rule also stops on its `expires` date by itself.
<!-- end AU-1 -->
<!-- autonomy AU-3 to AU-6 (agent C): docs/poc/plan-autonomy.md §3, §4 -->
## Autonomy: fix budget, review agent, agent-reviewed merge (AU-3 to AU-6)

> 2026-12-05. Built on fakes from the [autonomy plan](../poc/plan-autonomy.md); notes in `core/.build/notes/au-review.md`. Every key below is in `.factory/factory.yaml` under `x-asf.policy` (legacy: `.factory/policies/local.yaml` under `spec`), so it takes effect once you merge it in the control repo. A pack can set none of them.

<!-- AU-3 -->
### AU-3: fix budget and hand-over

**What it does.** Red CI and "request changes" each get their own fix budget. A change request after its budget is used either fails the run with reason `review` (not `checks`), or, with `followUpOnExhausted`, hands the change over to a new follow-up item.

**Switch on.**

```yaml
  fixSteps: 3               # per cause, 0 to 5; absent: one shared budget of 2, as before
  followUpOnExhausted: true # optional: a change request past the budget files a follow-up item
```

**What changes.**
- Each cause counts its own fix steps. Red CI past its budget still fails `checks`.
- <!-- S-M5 --> Setting `fixSteps` also turns on conflict fixes (AU-12, below): one step per run, or `conflictSteps` if you set it.
- With `followUpOnExhausted`, a change request past the budget files a follow-up item in the tracker. It is made the same way as AU-2's comment follow-ups (one per review): its body is a fixed line naming the pull request and its head, then your masked review text, and it is linked to the parent. The run is cancelled with reason `review`, the old pull request stays open, and the PR gets a "Handed over" comment. The follow-up goes through triage and accept like any request. Its run starts from the pull request's head while that is open, else from the default branch.

**Needs.** `followUpOnExhausted` needs the tracker (`x-asf.deployment.tracker`; legacy `deploy.tracker`). Without it, the run fails `review` instead.

**Check.** `factory explain` shows `policy.fixSteps` and `policy.followUpOnExhausted`. `factory status <key>` shows the run's `fix.started` rows with their cause, and `followup.created` with the new key.

**Off.** Remove both keys by a pull request. You are back to one shared budget of 2 and the failure reason `checks`.

<!-- AU-4 -->
### AU-4: independent review agent

**What it does.** Once a run waits for your review and you have not acted on its head, a read-only review step runs in its own session with the `core:review` skill. It posts a comment review on the pull request (verdict, summary, findings by severity, file and line). A `request-changes` with a finding of a `fixOn` severity starts a fix step, within the review fix budget.

**Switch on.**

```yaml
  reviewAgent: {}                     # fixOn defaults to [high, medium]
  # reviewAgent: { fixOn: [high] }    # or name the severities that start a fix
```

**What changes.**
- One review per head. A new head (after a fix) gets a new review.
- The review is a COMMENT. It never approves or requests changes on the forge, so it counts for no branch rule. Your approval still merges, and it skips the agent.
- Past the fix budget, the agent's request starts nothing and fails nothing. The run waits for you.
- An output that cannot be read is logged with no verdict, and nothing is approved.
- Skills an app attaches for `review` (the app's `skills`, AU-8) follow the review kit.

**Needs.** The locked core pack must ship the review kit (`skills/review/SKILL.md`). An older pack refuses the step (`preflight: no-kit-text`).

**Check.** The PR shows a review headed "Review agent". `factory status <key>` shows a `review.agent` row per head, with the verdict, the counts per severity, whether it was posted, and whether it started a fix.

**Off.** Remove `reviewAgent` by a pull request.

<!-- AU-5 -->
### AU-5: agent-reviewed auto-merge

**What it does.** `mergeTiers.autoMerge.mode: agent-reviewed` merges by itself only what `low-risk` would, and only when all of these hold: the review agent approved the checked head, `factory/verify` passed, the diff has no check-weakening flag, and the item was accepted by you. Use it on your own repos only (decision 89).

**Switch on.** The same block as `low-risk` (guide 05), with the review agent on:

```yaml
  reviewAgent: {}
  mergeTiers:
    autoMerge:
      paths: ["docs/**", "src/**"]
      maxLines: 200
      require: [ci/test]
      mode: agent-reviewed
```

and `reviews: optional` on the app (`repositories[].x-asf.apps.my-app`; legacy: `apps.my-app` in the policy).

**What changes.**
- Never auto-merged: always-human and never-auto-merge paths, check-weakening flags, onboarding and Program runs, PRs over `maxLines`, and PRs the agent did not approve at the head. Each refusal is a `merge.auto` row naming the mode and the reason (`agent-review-missing`, `check-weakening`, `not-accepted`, or a `low-risk` one).
- Where several policies judge a head, the stricter mode wins: `agent-reviewed` over `low-risk`.

**Needs.** `reviewAgent` in your policy. Without it, validate refuses the mode (`guardrail.automerge-agent-reviewed`). The repo must be marked `reviews: optional`, as for `low-risk`.

**Check.** `factory status` shows `Auto-merge: agent-reviewed (...)`. The digest lists each `merge.auto` row.

**Off.** Set `mode: report-only`, or remove it, by a pull request.

**Not built.** A brief accepted by a standing rule (AU-1) does not count as accepted yet. Only your own accept does, so rule-accepted items are refused `not-accepted` until the two are joined.

<!-- AU-6 -->
### AU-6: check-weakening guard

**What it does.** Always on. Every head's diff is scanned for changes that could weaken a check:
- toolchain pins (`rust-toolchain.toml`, `.nvmrc`, ...)
- CI, lint, format, type-check and test-runner config (`clippy.toml`, `biome.json`, `tsconfig*.json`, `scripts/ci*`, ...)
- new suppressions on added lines (`#[allow`, `#[ignore]`, `eslint-disable`, `@ts-ignore`, `biome-ignore`, `.skip(`, `pytest.mark.skip`, ...)
- deleted test files
- `.gitattributes`, which says what git shows of a file, and so what every diff-based check reads
- a file whose content the diff does not show, because git takes it for binary (a NUL byte). Pictures, fonts, sound, film and PDF pass
- files outside the app's root

A flag makes the tier full review (reason `check-weakening`) and is listed in the review brief. It refuses `agent-reviewed` auto-merge. It never refuses a step or a publish. Every build and fix step's instructions also say never to weaken a check (`kit/checks.md`).

**Switch on.** Nothing to set.

**Check.** A PR that pins a toolchain shows "Check-weakening flags" in its review brief, and `tier.chosen` lists `check-weakening`.

**Off.** It cannot be switched off. It only adds a flag; you can still merge the change yourself.

<!-- S-M5 -->
**Always on, by decision.** This is the one autonomy change a default install (no switch set) sees in how a pull request is judged. It only makes things stricter: a flagged pull request is full review instead of a lighter tier, and `agent-reviewed` auto-merge refuses it. Your own merge is not affected: the service merges on your approval of the head whatever the tier, and a diff it cannot read only makes the tier full review (`data-unavailable`), it never holds the merge.
<!-- end autonomy AU-3 to AU-6 -->

<!-- AU-7 (autonomy wave, agent D1): VM toolchains -->
## AU-7: VM toolchains

**What it does.** Installs what an app needs to build and test inside the local VM: a Node major, an exact Rust release with its components, Postgres for store tests, and Ubuntu packages (the GUI `-dev` libraries an eframe/egui app links against, for example). Every download is checked against the pinned table `core/vm/toolchains.lock` before it is unpacked or run; a version the table does not pin is refused, never fetched unchecked.

**Without it.** Every VM has Node 24 LTS with corepack (pnpm and yarn as `packageManager` pins them), from the official tarball by checksum. Ubuntu's Node 18 is no longer installed. A VM provisioned before this change gets Node 24 with the first `factory vm toolchain sync` (or `scripts/poc-setup.sh --redo vm`).

Every VM also has the pnpm the factory pins (`core/package.json`'s `packageManager`, the `pnpm` line of `core/vm/toolchains.lock`) in a root-owned, read-only corepack cache (`/opt/asf/toolchains/corepack`). The run user's home is reset before every step, so before this each step downloaded pnpm again. Now the home skeleton links that version into `~/.cache/node/corepack`, corepack's own cache folder: `pnpm` starts offline, and a step cannot change the cached copy for the next step. An app that pins another pnpm, or yarn, still works: corepack downloads it into the home, as before, and it goes with the home after the step. The network rule is unchanged. A VM gets the cache with its next `factory vm toolchain sync` or provisioning.

**Switch on.** `.factory/factory.yaml`, on each app (legacy: under `spec.apps.<app>`):

```yaml
repositories:
  - owner: octo-owner
    name: getrusty
    x-asf:
      apps:
        getrusty:
          triggers: [request]
          toolchains:
            rust: 1.91.1                      # an exact release: no "stable", no range
            rustComponents: [clippy, rustfmt]
            packages: [libxkbcommon-dev, libgtk-3-dev, libxcb-render0-dev, libxcb-shape0-dev, libxcb-xfixes0-dev, libssl-dev]
  - owner: octo-owner
    name: web
    x-asf:
      apps:
        web:
          triggers: [request]
          toolchains: { node: 24 }            # 22 or 24, the majors the table pins
          # toolchains: { postgres: 16 }      # Postgres 16 server binaries for the app's tests
```

Merge it, then on your machine:

```sh
factory vm toolchain sync --dry-run   # the plan: one Node major, one Rust, the union of packages
factory vm toolchain sync             # installs it in the VM (log: ~/.local/share/asf/run/toolchain-sync.log)
```

**What changes.**
- One VM serves every app, so it holds one Node major and one Rust version. Two apps that want different ones are refused by `factory validate` and by the sync (`toolchain-conflict`), naming both apps.
- Rust also brings `build-essential` and `pkg-config` (rustc links with the system `cc`).
- `postgres: 16` installs the Postgres 16 server binaries from Ubuntu's signed archive (the `postgresql-16` package: the sync carries it as a package) and links `initdb`, `pg_ctl` and `postgres` into `/usr/local/bin`. No server runs in the VM: before every apt install the sync asks for no system cluster, and it drops any cluster an install created anyway (also for `postgresql`, `postgresql-contrib` or PostGIS listed under `packages`). A step starts its own server on a unix socket in a private folder, with no TCP listener, for example `scripts/dev-pg.sh run -- pnpm test` in the factory's own repo (it sets `DATABASE_URL`), or `initdb` and `pg_ctl` with `listen_addresses=''` in any app. The runner ends it with every run-user process after the step and sweeps its files. The major is pinned; the exact build is the archive's current one, because Ubuntu removes a superseded build from the archive with its next security update. The VM's manifest (`/etc/asf/toolchains`) records the installed version.
- Cargo runs straight from the pinned toolchain, not through a rustup proxy, so a `rust-toolchain.toml` in the repo cannot switch the VM's Rust.
- A sync never uninstalls. It runs as root in the VM over `limactl shell`, from your terminal only: no run can start it, and `factory.yaml` is an always-human path.

**Check.** `factory status` shows `toolchains  ok  wanted node 24, rust 1.91.1; found node 24.23.0, rust 1.91.1`. `fail (toolchain-missing)` means the VM lacks a wanted one: run the sync. `factory config` lists each app's declaration. Both lines come from the service's `vmToolchains` action (`POST /v1/vm/toolchains`, `cli` door, read only), which is served only on the PoC VM adapter. `status` and `config` answers themselves do not change, and `factory status --json` has no toolchain field.

**Off.** Remove `toolchains` by a pull request. What was installed stays in the VM (Node 24 stays the default); the status line goes away.

**Smoke test (AU-13).** After a sync, `bash core/vm/smoke.sh` (add `--vm asf-<instance>` for a named instance) runs, as the run user with a step's environment, `pnpm --version` with no registry, then `pnpm install`, `pnpm run lint` and `pnpm run build` of a small TypeScript app. When Postgres is installed, it also starts a socket-only server, queries it and stops it. It refuses while a step is running, holds the runner's lock for at most 240 seconds (a step that starts meanwhile waits, then runs), removes what it made, and ends with `ASF-SMOKE-OK node <v> pnpm <v> postgres <v|absent>`.

**Move a pin.** Edit `core/vm/toolchains.lock` from the published checksum files (`SHASUMS256.txt` for Node, `rustup-init.sha256` for rustup, the tarball's SHA-256 for pnpm, checked against the registry's `dist.integrity`), keep `VM_NODE_MAJORS` in `@asf/api` equal to the majors listed and the pnpm line equal to `core/package.json`'s `packageManager` (tests hold both equal), then sync.
<!-- /AU-7 -->

<!-- AU-2 (plan-autonomy §3; proposed decision 87) -->
## AU-2: app trackers, status comments, comment follow-ups

**What it does.** Three switches, each off when its key is absent:
- `tracker: issues` on an app gives it its own tracker: its repo's GitHub issues with your tracker label.
- `x-asf.deployment.tracker.updates` (legacy `deploy.tracker.updates`) makes the factory comment on each item's issue as the work moves. It also lists triage's open questions, and re-triages the item when the requester answers them in a comment.
- With either switch on, once an item has a pull request, an owner comment starting `/factory ` on the issue or the PR conversation becomes a follow-up item.

**Why.** You and non-engineers can file and follow work where the code lives, in plain words, without the CLI.

### App trackers (`apps.<app>.tracker`)

**Switch on.** In `.factory/factory.yaml`, on the app (legacy: `spec.apps.web.tracker`):

```yaml
repositories:
  - owner: octo-owner
    name: web
    x-asf:
      apps:
        web: { triggers: [request], tracker: issues }
```

**What changes.**
- An issue on `octo-owner/web` that carries your tracker label (`factory`) is polled like a control-repo item. Its key is `WEB-<n>`: the app name in capitals, letters and digits only.
- Who wrote the issue still decides everything: a non-member's issue is gated.
- `factory request --app web` files in that repo.
- An event item (an advisory) always stays in the control repo.
- A request for an app without its own tracker gets the `app:<name>` label in the control repo while AU-2 is on.

**Needs.**
- Your factory App must be installed on the app repo with the **Issues** permission (read and write).
- The app must take requests (`triggers: [request]`).

**Check.**
- `factory validate .` passes. Two apps whose key prefixes collide are refused (`tracker-key-prefix`), and so is an app named `asf`.
- After a merge, file an issue with the label on the app repo. Within a minute `factory status WEB-1` shows it.

**Off.** Remove `tracker` by a pull request. Items already filed keep their keys. Their issues are no longer polled.

### Status comments (`x-asf.deployment.tracker.updates`)

**Switch on.** In `.factory/factory.yaml`, inside `x-asf.deployment.tracker`, add `updates: brief` (or `detailed`), merge, then restart the service. On a legacy install it goes inside `deploy.tracker` in `~/.config/asf/service.yaml`.

**What changes.**
- Each item's issue gets one comment when it is picked up, accepted, gets a pull request, needs you, or fails. "Shipped" is still the Merged label and comment. <!-- AU fixes C-L2 --> It also gets one when its pull request conflicts and the factory hands the conflict to a person, and when a change request past the fix budget is handed over to a follow-up item (the comment names the new key).
- Each comment starts with what changes for users, in plain words: the brief's title. The technical detail (key, route, PR, reason, `factory status <key>`) sits in a collapsed **Details** block.
- `brief` never posts the brief's body.
- `detailed` adds the intent and the acceptance criteria inside the Details block.
- If triage has open questions, the "picked up" comment lists them and asks for an answer in a comment. An answer from the requester (a registered member) or from you re-triages the item once, with the answer added to the request as data. Anyone else's comment, a bot's, an App's and a `/` command are ignored. <!-- AU fixes S-L2 --> With `brief`, the questions are listed only when the issue's repository is private, the requester wrote the issue themselves, or the factory filed the issue itself (a CLI request, an export or a follow-up: the issue's text is the masked request, and triage reads only that text and the issue's comments). <!-- issue #63 --> Otherwise (a public issue that someone other than the requester wrote, or an author that cannot be read) the comment says how many questions there are and points to `factory status <key>` or the console. `detailed` always lists them.
- <!-- issue #63 --> Each re-triage reads every answered round (the questions, numbered, and the answers to them) as settled decisions: triage does not ask them again or ask to confirm them, and asks a new question only when something new blocks the change. After 2 rounds, a doubt that does not block is written into the brief's intent as an assumption instead of a question.
- <!-- issue #69 --> The service stops there too: after a third answer, if the updated plan still has questions, they are not posted. The issue gets one "needs a person" comment instead, further comments no longer re-triage it, and you read the plan with `factory status <key>` and accept it with `factory accept <key>` (or close the issue).
- A standing rule's acceptance names the rule's number only; its control-repo commit is in `factory status` and the review brief, not on the issue.
- With `acceptFromTracker` on as well, an `/accept` comment or `factory:accept` label counts only if it comes after the "picked up" comment for the current version of the brief (so an accept meant for an earlier version never accepts a re-triaged one), and a `factory:accept` label that was removed again no longer counts.
- There is never a comment on a gated, event or private item.

**Check.** File a request, wait about a minute after triage, and read the issue. In `service.log`, look for `intake.tracker.updates` and `intake.tracker.answers`.

**Off.** Remove `updates` (by a pull request on an OFS install) and restart. Nothing more is posted, and no answer is read.

### Follow-ups from comments

**Switch on.** Nothing more: either switch above turns this on for the apps it covers.

**What changes.**
- Once an item has a pull request, a comment of yours (your forge ID, nobody else's) on its issue or on the PR conversation whose first line starts with `/factory ` (any case) becomes one new item, `Follow-up to <KEY>: …`, filed by the factory. The rest of the comment is the request. Any other comment ("thanks", a remark) is just a comment. `/accept` and `/approve` stay commands.
- Its run starts from the parent's PR head while that PR is open, and from the default branch once the parent is merged.
- While the parent's PR is open, a follow-up builds on unmerged code, so no rule accepts it and it never merges by itself: you comment `/accept` on its issue. Once the parent is merged, rules may accept it like any request.
- With the app's `maxParallelRuns`, a follow-up does not wait for its own parent's run that is waiting on review; any other run still counts.
- A merged parent is watched for 14 days.
- One follow-up per comment.

**Check.** The new issue's title names the parent (`Follow-up to <KEY>: …`), and its body links to it. `factory status <new key>` shows the item.

**Off.** Turn both switches off. Follow-ups already made stay as items.
<!-- end AU-2 -->

<!-- AU-16: autopilot (plan-autonomy §3 "Autopilot", §4) -->
## AU-16: autopilot

**Turn on autopilot.** In `.factory/factory.yaml`, add one line under `x-asf.policy` and merge (legacy: under `spec` in `.factory/policies/local.yaml`):

```yaml
x-asf:
  policy:
    autopilot: true
```

Triage then labels each request with a kind (maintenance, bugfix, small-feature, feature) and a risk (low, medium, high). The service checks that risk itself and only ever raises it. Low-risk work is accepted, built, reviewed by the review agent and merged with no one involved. Medium-risk work starts by itself (it is built and checked in the sandbox; nothing ships) and waits for one `/approve` before the merge. High-risk work waits for one approval at the start (`/accept` on the issue, or `factory accept`) and one before the merge (`/approve` on the pull request or the issue, or a normal GitHub approval). Each setting the switch turns on is written out by `factory explain policy.autopilot` (legacy tree), and any of them you set yourself wins.

**How risk is decided.** The effective risk is the higher of triage's risk and the service's floor. The floor never lowers anything.

| What the service sees (brief words, or changed paths at review) | Floor |
|---|---|
| Auth: login, sessions, passwords, permissions, tokens (`auth*`, `session*`, `rbac*`, ...) | high |
| Payments: billing, invoices, checkout, refunds, pricing (`billing*`, `payment*`, `stripe*`, ...) | high |
| Data: migrations, schema changes, deleting or purging data (`migrations/`, `*.sql`, `schema.prisma`, ...) | high |
| Secrets and crypto: keys, credentials, certificates, encryption (`secret*`, `*.pem`, `vault*`, ...) | high |
| Infra and deploy: Terraform, Kubernetes, Dockerfiles, CI (`deploy*`, `*.tf`, `.github/`, ...) | high |
| A path in one of your `areas` with `maxTier: full-review` | high |
| `kind: feature` | medium |
| Anything else | low (triage's risk stands) |
| Triage gave no valid kind and risk | unknown: waits for a person at both ends |

A false hit only asks you for one approval. Nothing ever lowers a risk.

**What the switch sets** (each only where you have not set it yourself):

| Setting | Value |
|---|---|
| `autoAccept` | One rule per app that takes requests: routes `direct`, `brief`, `spec`; requesters `owner`, `owner-agent`, `follow-up`, `level:ship`, `level:build`; every kind; `maxRisk: medium`; `expires: 9999-12-31` (it stands while autopilot is on) |
| `acceptFromTracker` | `true` |
| `reviewAgent` | on, default severities (AU-4) |
| `mergeTiers.autoMerge` | P-H1: with your `approveMerge` tier and no `autoMerge` tier, `{ paths: ["**"], maxLines: 100, mode: agent-reviewed }` (`maxLines` capped by `approveMerge.maxLines`). With your own `autoMerge` tier, only its `mode: agent-reviewed` (AU-5) |
| `autoMergeMaxRisk` | `low`: above it, a merge waits for one `/approve` |
| the app's `triggers` | adds `security-update` (dependency watch), `schedule` (with a security schedule automation and the security pack) and `alert` (with an alert automation), unless the app lists its triggers itself |

<!-- S-M5 --> Autopilot also turns on conflict fixes (AU-12): one step per run, or `conflictSteps` if you set it.

To choose which paths may merge by themselves, write `mergeTiers.autoMerge` yourself (see AU-5). Protected paths, dependency manifests and `areas` capped at full review never reach the tier. Each repo still needs `reviews: optional` (your call per app), the `code-health` and `diff-coverage` jobs and a relaxed ruleset: [guide 08 §2](08-work-like-a-team.md#2-turn-it-on) has the steps for an existing install. On a legacy tree, `factory explain policy.autopilot` lists what is missing, including the `service.yaml` half of each scheduled module. The service never refuses to start over it.

**One-tap approval.** Comment exactly `/approve` on the pull request or the item's issue. Only the owner's forge account, or a person the people registry places at Ship, counts. The forge records who wrote it: the comment's text never acts, and the App's own comments, bots and other Apps never count. An approval holds only for the head it was given on: a new push needs a new `/approve`. Slack has no approve button yet.

**Finer control without the preset.** An `autoAccept` rule may name `kinds: [bugfix, maintenance]` and `maxRisk: low|medium|high`. A rule with either never accepts an unclassified brief. `autoMergeMaxRisk` works on its own too.

**Check.**

```sh
factory validate .
factory explain policy.autopilot                        # legacy tree only in R1: expanded, explicit, missing
factory explain --would-accept my-app:direct:owner:bugfix:low   # legacy tree only in R1
factory status <key>                                    # risk: bugfix, high (triage said low; sensitive: auth)
```

The issue's status comment and the pull request's review brief carry the same risk line. `service.log` has `brief.classified` and `merge.approval` rows. A held merge is logged `merge.auto` with refusal `risk`.

**Off.** Remove `autopilot: true` (or set it to `false`) and merge. Every expanded setting goes with it. Settings you wrote yourself stay.
<!-- end AU-16 -->

<!-- AU-11 begin: setup, the core pack from the factory, the run cap, named instances -->
## AU-11: install switches

These are not modules, but each has a switch, and absent means today's install. Guide [01](01-install-local.md) has the full steps.

### Named instances (several factories on one machine)

**Switch on.** `./scripts/poc-setup.sh --instance <name>` (lower case, at most 16 characters), then `--init-repo … --instance <name>`, then `factory --instance <name> up` (or `ASF_INSTANCE=<name>`, or the `factory-<name>` link). The instance gets its own folders under `~/.config/asf/instances/<name>` (its `host.yaml` there) and `~/.local/share/asf/instances/<name>`, the VM `asf-<name>`, its own services, and the next free block of ten ports.

**Check.** `factory instances` lists every instance with its API, MCP and Postgres socket numbers and `running` or `stopped`. `factory --instance <name> status` names the instance on its first line. A port another instance claims is refused at setup and at `up`, naming that instance.

**Off.** `scripts/poc.sh --instance <name> down` (and `uninstall-service` if you installed it), then delete the instance's folders and its VM (`limactl delete asf-<name>`). Without `--instance`, everything is the instance `default`: your first install, as before.

### The core pack from the factory (`x-asf.packs.core.path`)

**Switch on.** It is the default of `--init-repo` on a checkout with a GitHub `origin`: `factory.yaml` gets `x-asf.packs.core: { git: <factory repo>, ref: <tag or commit>, path: packs/core }` (legacy: `packs.core`), and `factory init` (later `factory install --update`) copies that folder's `ofs/` and `x-asf/` output into `.factory/` and locks each copied file. By hand: add `path: <folder>` under the pin and run `factory install --update`. A path with `..`, a hidden folder, or a link or file in place of a folder is refused.

**Check.** `factory install --frozen` passes; the lock has a `path:` line; a lock that disagrees with `x-asf.packs` refuses apply (`lock-stale`; legacy: `install.lock-stale` and `resolve.lock-mismatch`).

**Off.** Remove `path` and pin a pack repository at its root (`--pack-url`, `--pack-ref`), `factory install --update`, merge.

### The daily run cap (`x-asf.operations.dailyRunCap`)

**Switch on.** Nothing: absent, local mode allows 1000 runs a day and a cloud install 10 (`defaultDailyRunCap`, the one source). To choose another, set `x-asf.operations.dailyRunCap: <0 to 1000>` in `.factory/factory.yaml` by a pull request, or let `factory settings propose dailyRunCap=<n> --reason "…"` open it. It takes effect when the merge applies. On a legacy install, add `dailyRunCap: <0 to 1000>` to `~/.config/asf/service.yaml` (or run setup with `ASF_DAILY_RUN_CAP=<n>`) and restart; setup keeps the line on every rerun.


**Check.** `factory status` shows `daily runs <used>/<cap>`. A value over 1000, negative or not a whole number is refused: at validate and apply on an OFS tree, at start on a legacy install.

**Off.** It cannot be switched off: it stays as a safety net against a runaway loop. Remove the key to go back to the default; `0` stops new runs.
<!-- AU-11 end -->

<!-- AU-12 -->
## AU-12: one app's runs at once, and conflict fixes

**What it does.** An app's `maxParallelRuns` caps how many runs of one app are under way at once (running, or waiting on CI, review, an answer or an accept). A run over the cap stays queued and starts when one of the app's runs ends. Other apps' runs are not held up.

**Why.** Two runs on one app at once often change the same files, and the second pull request then conflicts with the first.

**Switch on.** `.factory/factory.yaml`, on the app (legacy: `spec.apps.web`):

```yaml
        web: { triggers: [request], maxParallelRuns: 1 }    # under repositories[].x-asf.apps; a whole number, 1 or more
```

**Check.** `factory validate .` passes (0, a fraction or text is refused, naming `factory.yaml`). With a run of the app under way, a second one stays `queued`. `factory status <key>` shows `run.start_refused` with `app-busy` (`app-parallel-runs`).

**Off.** Remove `maxParallelRuns` by a pull request: runs start as before (only the lane's `maxOpenPRs` limits them).

<!-- S-M5: conflict fixes are behind a switch -->
### Conflict fixes (`policy.spec.conflictSteps`)

**What it does.** When a factory pull request conflicts with its base, the service runs a fix step on it. The step's checkout is the base branch merged into the pull request's branch. The agent resolves the conflicts, keeping both sides' intent, and runs the app's checks. The service pushes a merge commit and the run goes back to waiting on CI. This budget is separate from the budget for red checks and requested changes. If the step fails, leaves conflict markers, or the budget is used, `factory needs-you` shows the pull request with **needs you: conflict**. Merge the base branch yourself and push: the run carries on from your push. A conflicting pull request is not checked, verified or merged while it waits.

**Switch on.** It runs unattended and pushes a merge commit, so it needs a switch. Any one of these in the factory's own policy turns it on (a pack cannot set `conflictSteps`):

```yaml
# .factory/factory.yaml (legacy: spec in .factory/policies/local.yaml)
x-asf:
  policy:
    conflictSteps: 1     # conflict fix steps per run, 0 to 5; 0 = no step, straight to needs you: conflict
```

`fixSteps` (AU-3) or `autopilot: true` (AU-16) also turn it on, with one step per run unless `conflictSteps` says otherwise.

**Check.** On a legacy tree `factory explain policy.conflictSteps` shows the value and its line. On a conflict, `factory status <key>` shows `fix.started` with cause `conflict`, or `conflict.needs_you`.

**Off.** With none of the three set (the default), there is no conflict fix: a conflicting pull request goes on as before. It is checked and verified as usual, your approval is refused at merge with `not-mergeable`, and it waits for you to merge the base branch and push.
<!-- end AU-12 -->

<!-- AU-17 begin: the factory learns (plan-autonomy §3) -->
## AU-17: learning (`policy.spec.learn`)

**In short.** One switch in your own policy. The factory keeps fixed-field lessons per app, the weekly curator run may propose a short `context/lessons.md` for you to merge, and `factory digest` and `factory needs-you` suggest standing accept rules. Nothing is applied without you.

**What it keeps.** One lesson per event, as codes and numbers only: your change-request reviews on factory pull requests, factory pull requests closed without merging, the review agent's findings (once AU-4's review step is on), and your comments that became follow-ups. Each lesson holds a category, a coarse area (a path class such as `dependency-manifest`, or the top folder name), a severity, the item's route and key, a count and a date. Never a review, comment, finding or title text. Lessons expire after 90 days. A private item leaves none.

**Switch on.** In the factory's own policy (a pack cannot set it), merged by you:

```yaml
# .factory/factory.yaml (legacy: spec in .factory/policies/local.yaml)
x-asf:
  policy:
    learn: true
```

For the lessons file you also need the CUR curator lane (above); the lessons proposal rides on its weekly run.

**How it behaves.**
- **Lessons file.** When the curator's own plan has nothing to propose and no curator pull request is open, its run may open one pull request from `factory/context-review/les-…` that writes `context/lessons.md` (the app root's, with MAP): at most 40 lines, the five most frequent lessons first. It never auto-merges. At most one a week per app. Closing it declines that content for good, even if you delete the branch; new lessons make a new proposal.
- **Rule suggestions.** When you accepted at least 5 items of one app and route in 30 days, all merged with no changes requested, and no `autoAccept` rule covers them, `factory digest` and `factory needs-you` print "You accepted N <route> items on <app> in 30 days with no changes requested — add a standing rule?" with the exact `autoAccept` lines (AU-1). The factory never writes or applies the rule: you add the lines and merge.

**Check.** On a legacy tree `factory explain policy.learn` shows `true` with its line. After a change request or a closed factory pull request, the curator's next run (with lessons) logs `curator.proposed`. `factory needs-you` prints suggestions once there are enough clean accepts.

**Off.** Remove `learn` (or set `false`) and merge. Nothing new is recorded, proposed or suggested; kept lessons expire on their own. Close any open lessons pull request.
<!-- AU-17 end -->

---

## What is not built yet

| Area | Not built, or held |
|---|---|
| CMP campaigns | Skill half only; nothing switches it on. One pull request per run until owner call 10 |
| ORT OpenRouter | Refused until spike OR-1; local mode runs the seat route only anyway |
| TMS, CLD, K8S, BAO, SPR | Held (decision 70) |
| ACC | Members cannot accept on the page: owner only. Not on an OFS install in R1 |
| CHT | Not on an OFS install in R1. `factory up` does not start the team door or create its token. The external status view is not served. Logins are remembered in memory only |
| CUR | Proposals that need written text (a refresh, a rule) are held; the model step is not wired. Reverts, failed checks and citations are not counted yet |
| MAP | Cross-app items; a devcontainer per app; the agent is not told about reader mounts |
| SEC | No digest line for scheduled scans; the security pin is not strict |
| SHD | Media inputs; the drafting session's permission config |
| PRS | A health or digest line; the recall spike on real tickets; a shipped image digest; host reachability on Docker |

Plan exit check 3 is yours: switch each module on in ring 0 by a merged pull request and use it once ([owner runbook](../poc/owner-runbook.md)).
