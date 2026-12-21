# How it works

This page follows one request from a sentence to a merged pull request. On the way it defines the words you need: door, plan, step, agent, sandbox, publish, review and merge.

## The loop

```mermaid
sequenceDiagram
    actor P as Person
    participant D as Door
    participant S as Service
    participant T as Tracker
    participant X as Sandbox
    participant G as GitHub
    P->>D: request "add a CSV export"
    D->>S: request
    S->>T: create the issue
    S->>X: triage step, no tools
    X-->>S: draft plan
    P->>D: accept the plan (first yes)
    D->>S: accept
    S->>X: build step in a fresh sandbox
    X-->>S: changed files
    S->>S: publish checks
    S->>G: push the factory/ branch and open the pull request
    G-->>S: CI result
    alt CI red
        S->>X: fix step
    else CI green
        S->>X: verify step, read-only
        S->>G: post the review and set factory/verify
    end
    P->>G: approve the head commit (second yes)
    S->>G: merge, only if the head has not moved
```

The **service** is one Node process with one Postgres database. It owns every decision in the loop.

1. **Request.** A person asks in plain words through a door. The service creates an **item**: one piece of requested work, tracked as an issue in the tracker (GitHub Issues). It keeps the key and the requester, not the text.
2. **Triage.** An agent reads the request text, with no tools and no checkout. It returns a draft **plan** (the brief): a route, acceptance criteria, questions and assumptions. A malformed plan fails the item; the service never repairs it.
3. **Accept.** A person reads the plan and accepts it. This is the first yes. It approves the plan, not the code.
4. **Run.** The service claims the oldest queued **run**, one attempt at the item, and executes its **steps**. Each step gets a fresh **sandbox** that is destroyed when the step ends.
5. **Publish.** The service, never the agent, reads the step's files, runs the publish checks, commits, pushes a `factory/<key>-<run id>` branch and opens the pull request.
6. **Checks and verify.** The service waits for CI. When CI is green, a read-only verify step compares the diff with the plan. The service posts the result and sets the `factory/verify` status.
7. **Approve.** The configured owner approves the pull request on GitHub. This is the second yes. It counts only on the head commit: a later push voids it.
8. **Merge.** The service merges with the head it expects. If anyone pushed in between, GitHub refuses the merge.

## Routes

Triage picks a route. The route decides which steps run.

| Route | Steps | Ends in |
|---|---|---|
| `direct`, `brief` | build | one code pull request |
| `spec` | spec, then build | one pull request with the spec and the code |
| `program` | spec only, writing 1 to 5 specs | a specs pull request; merging it creates one item per spec |
| `onboard` (set by the service, never by triage) | onboard | two pull requests, control repo and app repo, both merged by a person |

The **control repo** holds the factory's own settings in `.factory/`. An **app repo** is a repo the factory changes. A pull request from a `program` or `onboard` run always gets full review.

## Doors

A **door** is a thin client of the service. There are four: the `factory` CLI, the web console, the MCP server for your own agent, and Slack (optional). Slack team chat, also off by default, gives workspace members their own DM through separate routes. Every door calls the same **action catalogue**: one schema per action, checked by the service. The service tells doors apart by the token that matched, and refuses any action that door does not hold. [Using it](using-it.md#the-doors) shows which door may do what.

## Agents

The **agent** is the unmodified `claude` CLI, started once per step. The service passes a fixed tool table per step kind. Skills are text added to the system prompt; they grant nothing. The plan never travels in arguments, environment or files: the agent fetches it with the `get_step_input` tool, using a token valid only for its own step.

| Step kind | Tools | May write |
|---|---|---|
| triage | none | nothing |
| build, fix | Read, Grep, Glob, Edit, Write, Bash | anything outside the forbidden paths |
| spec | Read, Grep, Glob, Edit, Write | `specs/**` |
| onboard | Read, Grep, Glob, Edit, Write, Bash | `AGENTS.md` files and the first context notes |
| verify, ask, scan, context-review | Read, Grep, Glob | nothing (context-review proposes a change; the service writes it) |

## Where code runs

Local mode, a Lima VM on your Mac, works today; cloud mode is built, not proven. [Architecture](architecture.md#where-a-step-runs-in-local-mode) shows both, and the [security model](security-model.md) lists what keeps the agent in and what local mode turns off.

## When things go wrong

- **Red CI** starts a fix step. By default, fix steps share a budget of 2 per run, for red checks and change requests together. After that, the owner decides.
- **Questions** from a spec step park the run until a person answers.
- **A blocker** reported by a build or fix step parks the run for the owner.
- **Failed or cancelled** work can be retried. A retry is a new run on the same item.
- **A crash:** at restart the service sweeps crashed runs. A run that lost its step goes back to the queue from its last pushed head, spending one attempt. If the branch moved, the run fails as interrupted.

## States

An item moves only along these arrows. The store refuses any other move.

```mermaid
stateDiagram-v2
    [*] --> created
    created --> triaged: triage
    created --> failed
    created --> cancelled
    triaged --> queued: accept
    triaged --> cancelled
    queued --> running
    queued --> failed
    queued --> cancelled
    running --> in_review: published
    running --> queued: crash requeue
    running --> failed
    running --> cancelled
    in_review --> running: fix step
    in_review --> merged
    in_review --> failed
    in_review --> cancelled
    failed --> queued: retry
    failed --> created: retry a failed triage
    failed --> cancelled
    cancelled --> queued: retry
    merged --> [*]
```

A waiting run names why it waits.

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running
    running --> waiting
    running --> queued: crash requeue
    waiting --> waiting: ci to review
    waiting --> running: fix step
    waiting --> queued: answered or accepted
    waiting --> done
    queued --> failed
    running --> failed
    waiting --> failed
    queued --> cancelled
    running --> cancelled
    waiting --> cancelled
    done --> [*]
    note right of waiting
        waits on ci, review, answer,
        accept, level or blocked
    end note
```

`done`, `failed` and `cancelled` are final for a run. Only `merged` is final for an item.

## Read next

- [Architecture](architecture.md): the packages, seams and adapters behind this loop.
- [Security model](security-model.md): trust zones and what local mode turns off.
- [Using it](using-it.md): the commands and screens for each step.
