# 05. Daily use

> **In short**
> - **You get:** the few commands of a normal day. Each answers top-down: a one-line verdict, at most six lines, and `--detail` (or `-v`) for everything; `--json` for scripts; `ASF_DETAIL=1` to always get the full output.
> - **The one command:** `factory status`, then `factory needs-you` (in Claude Code: `/factory`).
> - **Next:** [06. Security](06-security.md), or [troubleshooting](troubleshooting.md) when something is off.

Reference: [core/README.md](../../core/README.md) §3, §5.7, §6 and §11.

## Start and check

```sh
factory up          # Postgres, the VM, the service on 127.0.0.1, the Slack door if set up
factory status      # the verdict, then what needs you and what is running
```

**Healthy:** the first line starts with `ok ·` (`attention ·` names the check to fix). In `factory status --detail`: `postgres`, `vm`, `harness pin`, `config` and `ci check` say `ok`; `extra usage  off, confirmed <date>`; `factory  running`.

With the user service installed, the factory starts when you log in; `factory up` then uses it.

## What needs you

```sh
factory needs-you                 # briefs to accept, questions to answer, run pull requests by tier,
                                  # failed runs, session reviews, your own session rows and lane
factory needs-you --app my-app    # one app; --json for a script
```

Work it top to bottom: accept or let expire, answer, review, retry or kill.

## One item

| Want | Command |
|---|---|
| State, step, events | `factory status ASF-7` (`--watch` to follow, `--json`) |
| The accepted brief | `factory brief ASF-7` |
| Answer parked questions | `factory answer ASF-7` |
| Try again from the same brief (failed or cancelled) | `factory retry ASF-7` |
| Stop it | `factory kill ASF-7` |
| Work on it yourself | `factory start ASF-7 --agent claude` |
| Close an agent-raised item | `factory close ASF-7 --reason not-worth-it` (or `wrong`, `duplicate`, `later`) |

## Stop and go on

| Want | Command | Effect |
|---|---|---|
| Stop starting runs | `factory pause` | A live step runs on |
| Start again | `factory resume` | Runs start again |
| Stop one item | `factory kill <key>` | Cancels its run |
| Stop everything now | `factory kill --all` | Pauses the factory and ends the live step. `factory resume` to go on |
| Stop the processes | `scripts/poc.sh down` (in `~/asf/core`) | Stops the service and the Slack door; `down --all` also Postgres and the VM |
| Restart the service | `scripts/poc.sh restart` | Needed after setup's `--redo` steps |

**Crash or sleep.** At start-up and on every tick, the service requeues a run that lost its step, from the commit it last pushed, up to three attempts. Otherwise the run fails `interrupted`: `factory retry <key>`. A waiting run (questions, accept, review) loses nothing.

## The week

```sh
factory digest                     # this ISO week: one line each for business, product and engineering
factory digest --for business      # shipped, in progress, needs you, risks, cost
factory digest --for product       # what users will see: ready soon, being built, asked for (brief titles)
factory digest --for engineering   # pull requests, checks, security, dependencies
factory digest --detail            # the full digest: heartbeat, needs you, failed-at-a-limit runs, refusals
factory digest --week 2026-W50     # any week, recomputed from the run log
```

With Slack set up, the door also posts last week's digest to your DM on Monday from 08:00.

## Configuration

| Want | Command |
|---|---|
| The applied config (pack, apps, triggers) | `factory config` (`--refresh` reads the control repo's head now) |
| Every value and where it comes from | `factory explain` in your control repo checkout |
| What a `.factory/` branch changes | `factory explain --diff origin/main` (paste it into the pull request) |
| Check `.factory/` before a pull request | `factory validate .` |
| The lock still holds | `factory install --frozen` |

Every change to `.factory/` is a pull request you merge. There is no command that raises a cap.

## Replay, levels, app kill: not on the local release

`factory replay --runner <name>`, `factory login`, `factory kill --app` and `factory resume --app` are v0.8 commands. `replay` also needs `runners.next` in `factory.yaml` and a key route. Running locally on v0.5, use `kill <key>`, `kill --all` and `resume`.

## From Slack and your own agent

- **Slack DM:** `request <text>`, `status [key]`, `needs-you`, `pause`, `resume`, `kill <key>`, `retry <key>`, `answer <key> 1 "<text>" 2 --recommended`, `onboard <repo URL> --name <app>`, `brief <key>`, `config [--refresh]`, `digest [YYYY-Www]`, `close <key> <reason>`. `accept <key>` returns the command to run in your terminal.
- **Your own `claude`** on the MCP door (guide 01, step 7): every action but `accept`.

## Logs and files

| What | Where |
|---|---|
| Service log | `~/.local/share/asf/logs/service.log` |
| Slack door log | `~/.local/share/asf/logs/slack.log` |
| Setup and VM logs | `~/.local/share/asf/run/limactl-create.log`, `provision.log` |
| Postgres log | `~/.local/share/asf/pg/postgres.log` |
| Config (0600 files, never in chat) | `~/.config/asf/` |

## Now and then

| When | Do |
|---|---|
| A new Claude Code version | `./scripts/poc-setup.sh --claude-version <x.y.z>`, then change `runners.default.harness.version` in `.factory/factory.yaml` by a pull request you merge. Runs refuse until the two match |
| A new core pack version | Pull the factory (`git pull` in your checkout, rebuild), change `packs.core.ref` to the new tag or commit (guide 01, step 4), `factory install --update`, `factory validate .`, merge |
| More or fewer review slots | Change `lanes.attended.maxOpenPRs` in `.factory/factory.yaml` (at most `ceilings.maxOpenPRs`) by a pull request |
| Rotate Slack tokens | New tokens in Slack, then `./scripts/poc-setup.sh --redo slack` |
| Rotate the Langfuse key (yearly, and after `kill --all`) | New keys in Langfuse, `--redo telemetry`, `scripts/poc.sh restart`, delete the old key |
| Turn on gates and agent requests | [core/README.md](../../core/README.md) §7.1 |

**What expires.** Request, report, review and question text is deleted after 30 days; the run log keeps its rows. After that, `factory brief <key>` answers `text-expired`.
