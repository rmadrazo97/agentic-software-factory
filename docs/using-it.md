# Using it

This page covers day-to-day work with a running factory: which door to use, and the moments
when the factory waits for a person. It assumes you finished the [quickstart](quickstart.md).

## What needs a person

| Moment | What you do | Where |
|---|---|---|
| Accept the plan | Read the plan that triage drafted. Accept it, send it back with a note, or cancel it | CLI or console |
| Answer questions | A run that asks questions parks until you answer | CLI, console, MCP or Slack |
| Approve the pull request | Approve the head commit on GitHub. The service merges only after that | GitHub |
| Change the factory | Review and merge every pull request that touches `.factory/` in the control repo | GitHub |
| Take over a failed run | `factory start <key>`, after the takeover check | CLI |
| Undo a merged change | `factory undo <key>`, then approve the pull request it opens | CLI, then GitHub |

The factory does the rest alone. It triages the request, runs each step in a sandbox, opens the
pull request, runs fix steps when CI fails, checks the diff against the
plan, and merges once you approve. Merging without a person is off by default.
[How it works](how-it-works.md) follows one request end to end.

## The doors

```mermaid
flowchart LR
  you([You]) --> cli["CLI: factory"]
  you --> browser[Browser on this computer]
  remote([Remote viewer]) -- "Cloudflare tunnel: console only, view only by default" --> console
  browser --> console["Console server"]
  agent([Your own agent]) --> mcp["MCP door :7462"]
  dm([Slack owner DM]) --> slack["Slack door"]
  cli --> api["Loopback API 127.0.0.1:7461"]
  console --> api
  slack --> api
  api --> catalogue["Action catalogue"]
  mcp --> catalogue
  catalogue --> handlers["Service handlers"]
```

Every [door](how-it-works.md#doors) calls the same action catalogue: one
definition per action, with its input, its output and the doors allowed to call it. The API
listens on 127.0.0.1 only and refuses any request a browser sends. Each door has its own token,
and the service tells doors apart by the token, never by what the client claims.

| Action | CLI | Console | MCP | Slack owner DM | Needs a person? |
|---|---|---|---|---|---|
| request | yes | yes | yes | yes | no |
| status, needs-you, history | yes | yes | yes | yes | no |
| accept | yes | yes | returns the CLI command | returns the CLI command | yes |
| adjust, cancel | yes | yes | no | no | yes |
| answer | yes | yes | yes | yes | yes |
| retry, close, kill, pause, resume | yes | yes | yes | yes | no |
| onboard | yes | no | yes | yes | no |
| takeover (`factory start`) | yes | no | no | no | yes |
| undo | yes | no | no | no | yes |

## CLI

The `factory` command is the main door. It runs on the factory's computer, with the API token
that setup wrote.

| Command | What it does |
|---|---|
| `factory request "<text>" [--app <app>]` | Creates an item from your words, and triage starts. `--app` defaults to the app whose repo is this folder's origin |
| `factory status [<key>]` | Factory health and open items, or one item. `--watch` follows it to the end |
| `factory needs-you` | Plans to accept, questions to answer, pull requests to review, failed runs |
| `factory accept <key>` | Prints the whole plan. You type the key to accept |
| `factory adjust <key> --note "<text>"` | Sends the plan back to triage. `--answer <n>=<text>` accepts with your answers instead |
| `factory answer <key> <n> "<text>"` | Answers a parked run's questions |
| `factory cancel <key>` | Stops the run, or closes an undecided or failed item |
| `factory retry <key>` | Starts a new run from the same accepted plan |
| `factory pause` | Starts no new run. A live step runs on |
| `factory resume` | Starts runs again |

Each command prints a one-line verdict, then at most six summary lines. `--detail` (or `-v`, or
`ASF_DETAIL=1`) prints everything. `--json` prints JSON for scripts.

| Exit code | Meaning |
|---|---|
| 0 | Success |
| 1 | Refused, by the service, a rule or you |
| 2 | Could not run |
| 3 | The takeover check found files to read first |

`accept`, `adjust` and `cancel` refuse to run inside an agent session, so an agent cannot decide
for you. `accept` also asks you to sign in with GitHub, at most once every eight hours.
`factory login` signs you in ahead of time; `factory logout` forgets the sign-in on this computer
but does not revoke it at GitHub.

## Console

The console is a web page for one factory, served on 127.0.0.1 by its own small server. It lives
in its own repo; the [console README](https://github.com/rmadrazo97/asf-gui#readme) covers
installing it and the Cloudflare tunnel. It shows the inbox, runs, a dashboard, and read-only views
of apps, context, skills, pipeline, machines and agents. It refreshes every 15 seconds, marks old
data as stale, and never shows sample data.

After you sign in with GitHub, you can decide (accept, adjust, cancel), answer questions and control
runs (request, retry, kill, close, pause, resume) from the console. By default that works only on this
computer: a viewer who comes through a Cloudflare tunnel can read, and every write answers "only
possible on this computer". The console holds its own key and refuses the CLI's owner token.
Configuration stays code: the console shows a command to copy, never a settings form.

The owner, and nobody else, can also decide and control runs through the tunnel, for example from a
phone. It is off until you add a `decisions` block to the console's `remote.yaml`, and it needs a
console version with [asf-gui #126](https://github.com/rmadrazo97/asf-gui/pull/126) and
[#129](https://github.com/rmadrazo97/asf-gui/pull/129). You pass Cloudflare Access with your own email,
then sign in with GitHub at that address. Pull request reviews, Sync and an item's visuals stay on this
computer. The console README, "Deciding from the remote address", has the steps, and
[the security rules](../context/security.md) the risks.

## MCP

Point your own agent at the MCP door, and it calls the catalogue as tools. Prerequisite: `oauth`
is set in the service configuration (the MCP OAuth step of setup). Without it the door refuses your agent. With it, only the configured owner's GitHub account gets in. This sign-in is
built, not proven.

```sh
claude mcp add --transport http factory http://127.0.0.1:7462/mcp
```

Then, inside `claude`, open `/mcp`, choose `factory` and authenticate with GitHub. You should see
tools such as `request`, `status`, `needs_you` and `answer`. The `accept` tool only returns the
CLI command to run. adjust, cancel, takeover and undo have no MCP tool.

## Work on an item yourself

`factory start <key>` opens your own `claude` on an item, from a checkout of its app repo. It
creates the worktree `../<repo>-<key>` on the branch `session/<key>`, and never checks out a
`factory/**` branch. It removes model keys from the agent's environment. Your agent reads the plan
through a read-only MCP endpoint, never from a file or an argument.

After a failed or cancelled run, `factory start` first runs the takeover check. It diffs the run's
branch without checking it out. If the diff touches instruction or settings files, such as
`AGENTS.md` or `.claude/`, it stops with exit code 3. Read those changes on GitHub, then run
`factory start <key> --reviewed <commit>`. That session loads your user settings only, so no
project hooks run.

## Team chat

The Slack owner door is a direct message between you and the factory's Slack app. It uses Socket
Mode, so it needs no public URL, and it answers one pinned workspace and user. Each message runs at
most one action. It is off by default: the Slack step of setup turns it on.

Slack's team chat lets workspace members request work, ask and see status, each in their own DM.
It is off by default. A member links their GitHub account with `/factory link` before anything
else, and the door drops guests and bots. Pause, kill, retry and the other owner commands stay in the owner's DM.
Microsoft Teams is planned.

## Who may do what

By default, the configured owner holds every right, and only the owner's items run. People with
write access to the control repo may accept, retry and stop runs. People with read access may read.
Adjust, cancel, answer and replay stay with the owner.

With `x-asf.policy.access.fromGitHub: true` merged in the control repo (off by default), each
person's GitHub role decides:

| GitHub role | On which repo | What it allows |
|---|---|---|
| read | app repo | status, needs-you, history and ask for that app |
| triage | app repo | request, and approve its plan (accept, adjust) |
| write | app repo | cancel, answer, retry, close, kill one item |
| maintain | control repo | pause, resume, replay, machines and slots |
| maintain | app repo | stop one app (admin on the control repo also may) |
| admin | app repo or control repo | takeover and undo |
| admin | control repo | kill everything |
| write | control repo, plus admin on the repo to onboard | onboard |

On a personal account, GitHub has only two roles: write for collaborators and admin for the
owner. Merging still waits for the configured owner's approval, with the switch on or off.

## Stopping things

1. `factory pause` starts no new run; a live step runs on. `factory kill <key>` cancels one run.
2. `factory kill --all` pauses the factory and ends the live step.
3. Restart safely: `factory pause`, wait until `factory status` lists no running item, then run
   `./scripts/poc.sh restart` from `core/`.
4. `factory resume` starts runs again.

## Read next

- [Configuration](configuration.md)
- [Daily use](getting-started/05-daily-use.md): logs, files, the weekly digest and upkeep.
- [Optional modules](getting-started/07-optional-modules.md): every switch that is off by default.
