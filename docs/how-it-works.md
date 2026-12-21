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
    S->>G: push factory/KEY and open the pull request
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

1. **Request.** A person asks in plain words through a door. The service creates an **item**: an issue in the tracker (GitHub Issues). It keeps the key and the requester, not the text.
2. **Triage.** An agent reads the request text, with no tools and no checkout. It returns a draft **plan** (the brief): a route, acceptance criteria, questions and assumptions. A malformed plan fails the item; the service never repairs it.
3. **Accept.** A person reads the plan and accepts it. This is the first yes. It approves the plan, not the code.
4. **Run.** The service claims the oldest queued **run**, one attempt at the item, and executes its **steps**. Each step gets a fresh **sandbox** that is destroyed when the step ends.
5. **Publish.** The service, never the agent, reads the step's files, runs the publish checks, commits, pushes a `factory/<key>` branch and opens the pull request.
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

A **door** is a thin client. Every door calls the same **action catalogue**: one schema per action, checked by the service. The service tells doors apart by the token that matched, and refuses any action that door does not hold.

| Door | Reaches the service through | May decide (accept, adjust, cancel) |
|---|---|---|
| CLI (`factory`) | loopback HTTP API | yes, and only the CLI can take over a run |
| Console (web) | loopback HTTP API, through its own server | yes, after GitHub sign-in on this computer |
| MCP | loopback MCP endpoint | no: accept returns the CLI command to run |
| Slack (owner DM) | loopback HTTP API | no: accept returns the CLI command to run |

The owner sets the decision doors in the control repo; the CLI can never be removed. Every door may request, answer a question, read status and retry. [Using it](using-it.md) covers each door.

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

Local mode works today: each step runs in a Lima VM on your Mac, one VM per parallel slot. It turns three protections off and accepts only repos in the owner's own GitHub account. Cloud mode (an E2B microVM per step behind an Envoy proxy) is built, not proven. [Architecture](architecture.md) shows both.

## Safety by structure

- The agent holds no GitHub credential. Only the service pushes, through a GitHub App limited to `factory/**` branches.
- Publish treats the worktree as hostile. It refuses forbidden paths (`.factory`, `.github`, `CODEOWNERS`, `.claude`, `.mcp.json`, `.gitmodules`, `.git`), hidden text, likely secrets, oversized changes and a moved head.
- The factory never changes its own rules. A change to `.factory/**`, `.github/**` or `CODEOWNERS` is always merged by a person.
- When the service cannot read a fact, the run stays where it is. Nothing passes by default.

The [Security model](security-model.md) lists what is trusted and what is off.

## When things go wrong

- **Red CI** starts a fix step. By default, fix steps share a budget of 2 per run, for red checks and change requests together. After that, the owner decides.
- **Questions** from a spec step park the run until a person answers.
- **A blocker** reported by a build or fix step parks the run for the owner.
- **Failed or cancelled** work can be retried. A retry is a new run on the same item.
- **A crash** is swept at restart. A run that lost its step goes back to the queue from its last pushed head, spending one attempt. If the branch moved, the run fails as interrupted.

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
