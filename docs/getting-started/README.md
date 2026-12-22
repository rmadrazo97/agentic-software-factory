# Getting started: run the factory on your own machine

> For the short path, read the [quickstart](../quickstart.md). These guides are the long form, with each App permission.

> **In short**
> - **You get:** the factory on your own machine (local mode): an agent team that takes your requests for your own repositories, builds, checks and opens pull requests, and merges after your approval.
> - **The one command:** `/factory-setup` in Claude Code in this repository (or [guide 01](01-install-local.md) by hand); after that, `factory status` every day.
> - **Next:** [01. Install](01-install-local.md), then [04. Your first request](04-first-request.md).

> 2026-12-01. Decision 79: the PoC runs **locally first**, on your Mac (or Linux box): a Lima VM, a local Postgres, and your Claude subscription seat (decisions 47, 55/66, 69). Decision 80: the latest version (`main`) runs there in **local mode** (`x-asf.deployment.mode: local` in the control repo; `deploy.mode: local` on a legacy install). This page is the map.

> 2026-12-15, release R1 (draft decision 95). The control repo's `.factory/` is now an [Open Factory Spec](../ofs/README.md) tree, read as ASF profile 1. Every setting that changes behaviour is code in that tree. Your machine keeps `~/.config/asf/host.yaml`: bindings (paths, ports, Apps), trust anchors (owner, organisation, door sign-in mode) and named secret bindings. In R1, `service.yaml` stays beside it: start still reads it first, for the Postgres URL. A legacy install (`apiVersion: asf.dev/v1alpha1` in `.factory/factory.yaml`, everything in `service.yaml`) keeps working in R1. Move it with `factory migrate` ([01 step 10](01-install-local.md#10-move-a-legacy-install-to-ofs)). The [factory as code](../factory-as-code/README.md) page explains every file. The full reference is [core/README.md](../../core/README.md); what is still owed to a real machine is in the [owner runbook](../poc/owner-runbook.md).

## What you get locally

| You get (main, local mode) | Not locally (cloud installs) |
|---|---|
| `factory request`, triage, `accept` in your terminal, build, CI fix, review brief, merge after your approval | The E2B microVM sandbox and the Envoy egress proxy |
| Items in your GitHub tracker repo; Spec and Program routes with parked questions (`factory answer`) | The key route (API key, metering, monthly budget) |
| Your own sessions: `factory start`, takeover check, review slots | Client organisations, team levels from a client's GitHub teams |
| Onboarding more repos: `factory onboard`, levels 1 to 4, `HANDOVER.md` and skill drafts | The nightly dump to S3 and the client page destinations, unless you configure them |
| MCP door for your own agent; optional Slack DM door | |
| Weekly digest, `factory explain`, `replay`, `kill --app`, optional Langfuse traces | |
| Agent requests (`raise`, `close`), the auto-merge report and the low-risk switch, the security fast lane (guide 06) | |

## Order and time

| # | Guide | What you end with | Time (estimate) |
|---|---|---|---|
| 01 | [Install locally](01-install-local.md) | `factory status` all `ok`, a control repo with `.factory/` | 60 to 90 minutes the first time (setup's target is under 60; the VM image download adds some) |
| 02 | [Onboard an existing repo](02-onboard-existing-repo.md) | A second repo live: two onboarding pull requests merged | About 30 minutes of your time, plus one run |
| 03 | [Start a new project](03-start-new-project.md) | An empty repo scaffolded, onboarded and ready for its first spec | An hour or two, mostly scaffolding |
| 04 | [Your first request](04-first-request.md) | One change merged through the factory; one session of your own | 15 minutes of your time, plus the run |
| 05 | [Daily use](05-daily-use.md) | The daily commands: status, needs-you, digest, kill and resume | Reference |
| 06 | [Security](06-security.md) | What protects you locally; the fast lane, dependency watch and log watch, and how to switch each on (v0.8) | Reference |
| 07 | [Optional modules](07-optional-modules.md) | How to switch on, check and switch off each v1.x module (accept page, schedules, ask, team chat, curator, multi-app, new-product pack, scheduled scan, shadowing, Presidio); each is off until you do | Reference |
| 08 | [Work like a team](08-work-like-a-team.md) | Ask in plain words on the app's issues (phone, `/factory`, CLI). Routine work ships by itself under `autopilot: true`; risky work stops for one `/approve` | **Start here after setup** |
| 09 | [Deploy on merge](09-deploy.md) | Each merge to an app's default branch goes live by a workflow you commit from the kit; the factory never deploys | About 10 minutes per app repo |
| | [Troubleshooting](troubleshooting.md) | Common failures and their fixes | Reference |

Do 01 first. Then 04 on your control repo is the quickest proof that it works. Do 02 or 03 when you add more repos.

## Let an agent walk you through it

This repository ships five Claude Code project commands. Open `claude` in your checkout of this repository (`main`) and type:

| Command | What it does |
|---|---|
| `/factory-setup` | Walks you through guide 01. Checks each prerequisite with read-only commands first, explains, and asks before any install or change |
| `/factory-onboard-repo <repo URL or path>` | Preflight checks, then the real onboarding commands, then helps you read both pull requests and improve the `AGENTS.md` draft. Stops for your review and merge |
| `/factory-new-project` | Helps you write a one-page pitch, scaffold by hand and onboard the new repo (guide 03) |
| `/factory-doctor` | Diagnoses a broken local install, read-only first |
| `/factory [what you want \| status \| needs-you]` | The front desk once you are set up: turns a plain request into `factory request --app <app>` (asks which app), shows status top-down and what needs you, and hands you the accept command or link. It never accepts or approves for you |

The commands follow the same rules as the factory:

- **No secrets in chat.** Keys and tokens are typed only into setup's own prompts (they are not shown) or into GitHub's and Slack's pages. Never paste one into the conversation.
- **You accept, in your own terminal.** `factory accept` refuses to run inside an agent's shell. The agent prints the command; you run it.
- **Your seat is yours.** The `claude` login in the VM is yours, for your own repositories only (decision 47). No `setup-token`, no shared login, no client work, no `bypassPermissions`.
- **Outward actions wait for you.** The agent asks before it installs anything, pushes, applies rulesets, creates a repository or opens a pull request.

## Which code you run locally

*Details: what local mode is, and what it refuses.*

**`main` (v1.x: v0.8 plus the optional modules), in local mode** (decision 80): the `x-asf.deployment` block of `.factory/factory.yaml` in your control repo says `mode: local`.

```yaml
x-asf:
  deployment:
    mode: local
    clientWork: false              # required: local mode is never for client work
    tracker:                       # required: GitHub Issues on a private repo of yours
      adapter: github-issues
      repo: { owner: octo-owner, name: factory-tracker }
      label: factory
      keyPrefix: GH
```

It takes effect at the next service start after the merge (`service.log` logs `config.restart_needed` after the apply). On a legacy install the same block sits under `deploy:` in `~/.config/asf/service.yaml`.

What local mode wires: the Lima VM sandbox (decision 66: open egress), your Claude seat (route `seat`, decision 69), your own repos only, and GitHub Issues on your own repo as the tracker. Without `mode: local`, `main` is a cloud install: it refuses to start without the E2B microVM, the Envoy proxy and the seat box on a KVM host (unchanged).

**Local mode refuses to start** when:

| You have | Why |
|---|---|
| `clientWork` missing or `true` | Local mode is for your own work only (decision 47). An unstated value counts as client work |
| An `organisation` (in `host.yaml`; `deploy.organisation` on a legacy install) | An organisation install is a client install |
| A key route (`workerDefaults.harness.auth.source: secret`), `openrouter`, `modelAccount`, `meter` or harness digests | Seat route only (decision 69). API keys are for cloud installs |
| A runner `x-asf.sandbox`, or `proxy` or `seatBox` in `host.yaml` | Those are the cloud parts; remove them, or remove `mode` for a cloud install |
| No `x-asf.deployment.tracker`, or a tracker, control repo or app repo outside your own GitHub account | Your own repos only. A run on any other repo is refused at its start too |
| `environment: pilot` or `production` | Local is `local` |
| A model map that selects a key route | Seat route only |

**What is off locally**, and shown everywhere: the start-up log line `startup.local_mode`, `factory status` (first line `mode  LOCAL MODE …`), `GET /healthz` (`localMode`), the Slack door and the weekly digest.

- No microVM: every run shares one Lima VM (isolation `poc-vm`, recorded on each run row).
- Open egress: no run proxy (recorded as `open` on each run row).
- Your `claude` login is in the same VM as the agent's commands. The agent runs in its step's folder in that VM with Claude's built-in tools (read, edit, shell), as in v0.5, not through a seat box (draft decision 85).

The service, Postgres, the GitHub App key and the API tokens stay on your machine. The VM cannot connect to your machine.

The v0.5 release (`ffcd558`) still works as before, but you no longer need it: use `main`.

## Where things are

| What | Where |
|---|---|
| Full runbook (setup steps, files, troubleshooting) | [core/README.md](../../core/README.md) |
| What is still owed to a real machine (spikes, exit checks) | [owner runbook](../poc/owner-runbook.md) |
| Onboarding design (steps, levels) | [onboarding](../onboarding/README.md) |
| New product design (pitch, skeleton, go-live) | [new product](../new-product/README.md) |
| Your own sessions | [attended lane](../attended-lane/README.md) |
| `.factory/` files (`factory.yaml`, automations, runners, skills, the lock) and `host.yaml` | [factory as code](../factory-as-code/README.md) |
| Example trees | [docs/factory-as-code/examples](../factory-as-code/examples) (`hello-world`, `startup`) |
| Decisions | [decision log](../decisions/README.md) |
