# Agentic software factory

A service that turns a plain request into a reviewed pull request: agents do the work in a sandbox, and a person says yes. This page tells you what it is, what state it is in, and where to read next.

```mermaid
flowchart LR
  R[Request] --> P[Plan]
  P --> A{{Person accepts the plan}}
  A --> B[Agent builds in a sandbox]
  B --> O[Service opens the pull request]
  O --> C[Checks and verify]
  C -- red --> F[Fix step]
  F --> C
  C -- green --> Y{{Person approves on GitHub}}
  Y --> M[Service merges]
  classDef human fill:#fde68a,stroke:#b45309,stroke-width:2px,color:#1f2937
  class A,Y human
```

## Why

Writing code is now cheap. Reading it, checking it and keeping it working are not. The factory spends a person's attention on two decisions, the plan and the finished change, and gives the rest to agents and fixed checks.

## What you get

- **Four [doors](docs/how-it-works.md#doors), one service.** The `factory` CLI, a web console, an MCP server for your own agent, and Slack (optional). Every door calls one set of actions, and the service checks each call.
- **Config as code.** The factory's settings live in a `.factory/` folder in a control repo, a git repo you own. They change only by a merged pull request.
- **The agent never holds the GitHub credential.** The service commits, pushes, opens the pull request and merges. The agent only edits files inside its sandbox.

![The web console's inbox, on example data: work that needs you, failed, blocked, working and done. The console labels the plan a brief.](docs/assets/console-inbox.png)

## Status

| Status | What |
|---|---|
| works today | Local mode: the service runs on your Mac, and each agent step runs in a Lima VM, on repos in your own GitHub account. |
| built, not proven | Cloud mode: each step in a microVM behind a per-run proxy. The key route: a model API key held only at that proxy. Both are tested on fakes, never on a real account. |
| off by default | Optional modules, such as the review agent, auto-merge, team chat and schedules. Access decided by people's GitHub roles. |
| planned | Everything in the [roadmap](ROADMAP.md). |

## Before you read on

- **This is a proof of concept.** One person runs it daily, on their own repos.
- **Local mode runs with three protections off.** There is no microVM: every step shares one VM. Egress is open: no proxy stands between the agent and the internet. Your Claude login sits in the same VM as the agent's commands, so a prompt-injected agent could read it. The service refuses to start local mode for an organisation or for client work.
- **No licence is chosen.** Every package is marked `UNLICENSED`, so the code is not open source in the legal sense yet.

## Where to go next

| Page | Read it to |
|---|---|
| [Quickstart](docs/quickstart.md) | run a local factory and ship one request |
| [How it works](docs/how-it-works.md) | follow one request from plan to merge |
| [Architecture](docs/architecture.md) | see the parts and how they connect |
| [Using it](docs/using-it.md) | pick a door and use it day to day |
| [Configuration](docs/configuration.md) | find where each setting lives |
| [Security model](docs/security-model.md) | see what an agent can and cannot reach |
| [Roadmap](ROADMAP.md) | see what is next and how sure it is |
| [Contributing](CONTRIBUTING.md) | build, test and send a change |
| [Docs index](docs/README.md) | find the design records and research |
| [Console repo](https://github.com/rmadrazo97/asf-gui) | run the web console |
