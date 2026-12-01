# Getting started: run the factory on your own machine

> 2026-12-01. Decision 79: the PoC runs **locally first**, on your Mac (or Linux box): a Lima VM, a local Postgres, and your Claude subscription seat (decisions 47, 55/66, 69). This page is the map. The full reference is [core/README.md](../../core/README.md); what is still owed to a real machine is in the [owner runbook](../poc/owner-runbook.md).

## Which code you run locally

**The v0.5 release, commit `ffcd558`** (`ffcd558ea5d8a628bca6e4e2bb24f037e4a67838`).

Why not `main` (v0.8)? Since v0.6 the service refuses to start without a `deploy` block: an E2B microVM, an Envoy proxy and a seat box, on a Linux host with KVM. Since v0.8, `request` also needs a GitHub tracker (`deploy.tracker`). Neither fits a laptop. Setup itself says so: *"stay on the v0.5 release until the real conformance run passes"*. The owner runbook and the v0.8 close-out say the same: ring 0 runs v0.5 until runbook steps 6.3 and 7.3 pass.

You keep `main` for the docs and these guides, and run the v0.5 release from a second folder (a git worktree). Guide 01 shows how.

## What you get locally

| You get (v0.5) | Not locally (v0.6 to v0.8, needs a KVM host or a client install) |
|---|---|
| `factory request`, triage, `accept` in your terminal, build, CI fix, review brief, merge after your approval | The E2B microVM sandbox and Envoy egress proxy |
| Spec and Program routes with parked questions (`factory answer`) | The key route (API key, metering, monthly budget) |
| Your own sessions: `factory start`, takeover check, review slots | Items in a GitHub tracker; `factory-admin` |
| Onboarding more repos: `factory onboard`, levels 1 and 2, two pull requests you merge | Levels 3 and 4, `HANDOVER.md` and skill drafts, history analysis |
| MCP door for your own agent; optional Slack DM door | `factory login`, levels from teams, `kill --app`, `replay` |
| Weekly digest, `factory explain`, optional Langfuse traces | `sre` events, dependency watch, low-risk auto-merge switch |
| Agent requests (`raise`, `close`) and the auto-merge report, once you turn them on | |

Every run happens inside one Lima VM that holds only your `claude` login and the run folders. The service, Postgres, the GitHub App key and the API tokens stay on your machine. The VM cannot connect to your machine.

## Order and time

| # | Guide | What you end with | Time (estimate) |
|---|---|---|---|
| 01 | [Install locally](01-install-local.md) | `factory status` all `ok`, a control repo with `.factory/` | 60 to 90 minutes the first time (setup's target is under 60; the VM image download adds some) |
| 02 | [Onboard an existing repo](02-onboard-existing-repo.md) | A second repo live: two onboarding pull requests merged | About 30 minutes of your time, plus one run |
| 03 | [Start a new project](03-start-new-project.md) | An empty repo scaffolded, onboarded and ready for its first spec | An hour or two, mostly scaffolding |
| 04 | [Your first request](04-first-request.md) | One change merged through the factory; one session of your own | 15 minutes of your time, plus the run |
| 05 | [Daily use](05-daily-use.md) | The daily commands: status, needs-you, digest, kill and resume | Reference |
| 06 | [Security](06-security.md) | What protects you locally; the fast lane, dependency watch and log watch, and how to switch each on (v0.8) | Reference |
| | [Troubleshooting](troubleshooting.md) | Common failures and their fixes | Reference |

Do 01 first. Then 04 on your control repo is the quickest proof that it works. Do 02 or 03 when you add more repos.

## Let an agent walk you through it

This repository ships four Claude Code project commands. Open `claude` in your checkout of this repository (the `main` one, not the v0.5 worktree) and type:

| Command | What it does |
|---|---|
| `/factory-setup` | Walks you through guide 01. Checks each prerequisite with read-only commands first, explains, and asks before any install or change |
| `/factory-onboard-repo <repo URL or path>` | Preflight checks, then the real onboarding commands, then helps you read both pull requests and improve the `AGENTS.md` draft. Stops for your review and merge |
| `/factory-new-project` | Helps you write a one-page pitch, scaffold by hand and onboard the new repo (guide 03) |
| `/factory-doctor` | Diagnoses a broken local install, read-only first |

The commands follow the same rules as the factory:

- **No secrets in chat.** Keys and tokens are typed only into setup's own prompts (they are not shown) or into GitHub's and Slack's pages. Never paste one into the conversation.
- **You accept, in your own terminal.** `factory accept` refuses to run inside an agent's shell. The agent prints the command; you run it.
- **Your seat is yours.** The `claude` login in the VM is yours, for your own repositories only (decision 47). No `setup-token`, no shared login, no client work, no `bypassPermissions`.
- **Outward actions wait for you.** The agent asks before it installs anything, pushes, applies rulesets, creates a repository or opens a pull request.

## Where things are

| What | Where |
|---|---|
| Full runbook (setup steps, files, troubleshooting) | [core/README.md](../../core/README.md); for the v0.5 release, `core/README.md` in your v0.5 worktree |
| What is still owed to a real machine (spikes, exit checks) | [owner runbook](../poc/owner-runbook.md) |
| Onboarding design (steps, levels) | [onboarding](../onboarding/README.md) |
| New product design (pitch, skeleton, go-live) | [new product](../new-product/README.md) |
| Your own sessions | [attended lane](../attended-lane/README.md) |
| `.factory/` files (`factory.yaml`, policies, `models.yaml`) | [factory as code](../factory-as-code/README.md) |
| Decisions | [decision log](../decisions/README.md) |
