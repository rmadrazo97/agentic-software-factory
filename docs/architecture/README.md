# Architecture diagrams

> Design record. For the system as built, see [docs/architecture.md](../architecture.md).

The factory at a glance, drawn from [model.md](model.md), the single source for these diagrams and the control panel. Design phase: nothing is built.

Each diagram is a self-contained HTML page in [diagrams/](diagrams/) (light and dark), with a PNG next to it. [01-overview.svg](diagrams/01-overview.svg) is the overview for reuse; each component group has an id equal to its component id (`C1` to `C12`).

## 01 Overview

![Component overview](diagrams/01-overview.png)

Twelve components in five trust zones; the service drives every run and the proxy is the only way out of a sandbox.
Teal marks the two focal components; dots show design status (C12 has yellow business items). [HTML](diagrams/01-overview.html)

1. C1 Doors: CLI, MCP and chat send the same actions to the service ([adr/0003](../adr/0003-doors-not-a-harness.md), [model-access](../model-access/README.md)).
2. C2 Factory service: queue, gates, merge tiers, digest, apply, publish ([runtime](../runtime/README.md), [delivery](../delivery/README.md)).
3. C3 Run store: run table, run log, credential registry, spend ([runtime](../runtime/README.md), [telemetry](../telemetry/README.md)).
4. C4 Sandbox and runner: one microVM per run, no credentials ([runtime](../runtime/README.md), [security](../security/README.md)).
5. C5 Run proxy: the only exit, to models, read-only package registries and allowed hosts; injects keys, counts spend ([identity](../identity/README.md), [cost](../cost/README.md)).
6. C6 Factory as code: `.factory/` in the client's control repo ([factory-as-code](../factory-as-code/README.md)).
7. C7 Core pack: `implementer`, `sre` and the core skills ([agents](../agents/README.md)).
8. C8 Context: `AGENTS.md` and `context/**`, certified by merge; reaches a run only through the service's checkout ([context](../context/README.md)).
9. C9 Forge, CI, tracker: the client's GitHub, CI and support tool ([signals](../signals/README.md), [code-health](../code-health/README.md)).
10. C10 Model providers: client-owned keys; a person's own seat only for their own agent ([model-access](../model-access/README.md)).
11. C11 Telemetry backend: fixed-field spans, never read back ([telemetry](../telemetry/README.md)).
12. C12 Kit and add-on packs: compliance, CI templates, security, operator rules ([compliance](../compliance/README.md), [business](../business/README.md)).

## 02 Trust boundaries

![Trust boundaries](diagrams/02-trust-boundaries.png)

The paved road: permitted routes in grey, the two blocked routes in red, stopping at the boundary.
Gates run server-side; a run never holds a forge or production credential. [HTML](diagrams/02-trust-boundaries.html)

1. Member accepts in a forge-authenticated session ([adr/0003](../adr/0003-doors-not-a-harness.md), [security](../security/README.md)).
2. The run reads the approved brief only; files move by `putFiles` and `getFiles` ([signals](../signals/README.md), [runtime](../runtime/README.md)).
3. All egress goes through the proxy; default-deny, no direct network ([runtime](../runtime/README.md), [security](../security/README.md)).
4. The proxy injects the key; pinned model, no fallback ([model-access](../model-access/README.md)).
5. The service publishes to the run's branch and PR only ([identity](../identity/README.md)).
6. Policies and lock are read from the protected branch ([factory-as-code](../factory-as-code/README.md)).
7. Deploy is the client's CI; a run never gets a production credential ([identity](../identity/README.md), [new-product](../new-product/README.md)).
8. Every decision lands in the run log ([security](../security/README.md)).

## 03 Work item lifecycle

![Work item lifecycle](diagrams/03-work-item-lifecycle.png)

One item from triage to release, with its waits, human gates and terminal outcomes.
Numbers match the lifecycle table in the model. [HTML](diagrams/03-work-item-lifecycle.html)

1. Created by a request, signal, `raise` or event trigger ([signals](../signals/README.md), [agent-requests](../agent-requests/README.md)).
2. Triaged: `core:triage` drafts a brief and picks a route ([F-008](../../research/findings/F-008-intent-to-spec.md)).
3. Awaiting accept: a member accepts or closes; an undecided agent raise expires at 14 days ([agent-requests](../agent-requests/README.md), [signals](../signals/README.md)).
4. Queued: budget and `maxOpenPRs` have room ([cost](../cost/README.md), [runtime](../runtime/README.md)).
5. Running, or waiting on a parked question; failed on a limit ([runtime](../runtime/README.md)).
6. In review: fixed checks pick the merge tier ([F-006](../../research/findings/F-006-autonomous-shipping.md)).
7. Merged after tier checks ([delivery](../delivery/README.md)).
8. Released by the client CI; a rollback reopens the item ([signals](../signals/README.md)).

## 04 Request to release

![Request to released change](diagrams/04-request-to-release.png)

Flow (a) across four owners: person, agents, service and client CI.
Nothing runs until a member accepts the brief. [HTML](diagrams/04-request-to-release.html)

1. Person asks through any door ([adr/0003](../adr/0003-doors-not-a-harness.md)).
2. Triage skill routes and drafts the brief ([F-008](../../research/findings/F-008-intent-to-spec.md)).
3. Member accepts; the screen lists credentials ([signals](../signals/README.md), [identity](../identity/README.md)).
4. Service checks out and starts sandbox and proxy ([runtime](../runtime/README.md)).
5. `implementer` builds and verifies; commits go to the run's branch ([agents](../agents/README.md)).
6. A fresh session writes the review brief; fixed checks pick the tier ([F-006](../../research/findings/F-006-autonomous-shipping.md)).
7. Human or service merges per tier ([factory-as-code](../factory-as-code/README.md)).
8. Client CI deploys and marks the item released ([signals](../signals/README.md)).
9. Person replies to the customer ([signals](../signals/README.md)).

## 05 Factory as code

![Factory as code layers](diagrams/05-factory-as-code.png)

Four client-owned layers in `.factory/`, above service config and invariants no manifest can change.
Merging to the protected branch is the apply step. [HTML](diagrams/05-factory-as-code.html)

1. Factory and agents: `factory.yaml`, `agents/*.md`; human-merged PR ([factory-as-code](../factory-as-code/README.md)).
2. Policies: levels, triggers, merge tiers, ceilings; can only tighten ([factory-as-code](../factory-as-code/README.md)).
3. Packs and lock: `factory install`, lock generated ([adr/0004](../adr/0004-factory-as-code.md)).
4. Model map and value criteria: human-merged PR ([model-access](../model-access/README.md), [value](../value/README.md)).
5. Service config: set once by the operator, never in manifests ([runtime](../runtime/README.md)).
6. Service invariants: not configurable ([security](../security/README.md)).

## 06 Learning loop

![Learning loop](diagrams/06-learning-loop.png)

Flow (d): each correction becomes context in the client's git.
Only an owner's merge certifies it; context paths never auto-merge. [HTML](diagrams/06-learning-loop.html)

1. Reviewer corrects a run on its PR ([context](../context/README.md)).
2. The run adds a one-line lesson to the narrowest `AGENTS.md` in the same PR; a human merges it ([context](../context/README.md)).
3. A gap is raised; the service checks the quote at `path@commit` ([context](../context/README.md)).
4. A person accepts the gap; a fix run works it ([agent-requests](../agent-requests/README.md)).
5. Service counts per path with fixed scripts ([context](../context/README.md)).
6. Curator proposes at most 20 lines, one open PR per repo ([context](../context/README.md)).
7. Owner merges, which certifies ([context](../context/README.md)).
8. Skill or rule changes go as a shadow-compared proposal ([agent-requests](../agent-requests/README.md)).

## 07 Model access

![Model access routes](diagrams/07-model-access.png)

Flow (e): runs reach models only through the proxy with a client-owned key.
A person's own seat is used only by their own agent; personal mode is enabled for the owner's PoC only (decision 47) and is off for every client. [HTML](diagrams/07-model-access.html)

1. Person picks the route by PR to the model map ([model-access](../model-access/README.md), [cost](../cost/README.md)).
2. Anthropic API (default): client-owned org, workspace key at the proxy ([model-access](../model-access/README.md)).
3. OpenRouter: client's own key, pinned slug, fails closed on drift ([model-access](../model-access/README.md)).
4. Proxy strips auth, injects the key, counts spend ([identity](../identity/README.md), [cost](../cost/README.md)).
5. `factory start` launches the person's own agent; work lands as a `session` PR ([model-access](../model-access/README.md)).
6. Launcher clears API-key variables; the seat pays ([model-access](../model-access/README.md)).
7. Personal mode (route `seat`): enabled for the owner's PoC only (decision 47), on the owner's own machine, repos and seat; for any client refused until Anthropic confirms in writing and the containment spikes pass ([model-access](../model-access/README.md)).

## 08 Client engagement

![Client engagement](diagrams/08-client-engagement.png)

Flow (h) in seven stages, from a paid assessment to a clean exit.
Stage 05 covers flow steps 5 and 6; stages 06 and 07 are steps 7 and 8. [HTML](diagrams/08-client-engagement.html)

1. Paid Readiness Assessment, credited to month one ([business](../business/README.md), [operator-model](../operator-model/README.md)).
2. Host in the client's cloud, GitHub App, compliance sheet signed ([operator-model](../operator-model/README.md), [compliance](../compliance/README.md)).
3. Onboarding PRs, value criteria and baseline merged first ([onboarding](../onboarding/README.md), [value](../value/README.md)).
4. Lanes open by readiness level; queues sized by `maxOpenPRs` ([onboarding](../onboarding/README.md)).
5. Weekly heartbeat of at most eight numbers ([delivery](../delivery/README.md)).
6. Value note at weeks 12 and 24: better, no better, cannot tell ([value](../value/README.md)).
7. Four exit checks recorded in `HANDOVER.md` ([delivery](../delivery/README.md)).
8. No active owner for 8 weeks: nothing auto-merges ([delivery](../delivery/README.md)).

## 09 Onboarding and new product

![Onboarding and new product](diagrams/09-onboarding-and-new-product.png)

Flows (b) and (c) as two swimlanes.
A codebase goes live when a human merges the PRs; a product goes live when its founder removes the gate. [HTML](diagrams/09-onboarding-and-new-product.html)

- b1. `core:onboard` prints an estimate and waits for a person ([onboarding](../onboarding/README.md)).
- b2. Detects stacks, commands and apps; asks on ambiguity ([onboarding](../onboarding/README.md)).
- b3. Baselines build and tests as found; flags flaky tests ([onboarding](../onboarding/README.md)).
- b4. Fixed scripts: history and secret scan before any model call ([onboarding](../onboarding/README.md)).
- b5. Assesses readiness 1–4; proposes `Policy.apps` triggers ([onboarding](../onboarding/README.md)).
- b6. Drafts `AGENTS.md`, system map, `conventions`, `verify-<app>` ([onboarding](../onboarding/README.md)).
- b7. Human merges the control-repo PR, then the app PR ([onboarding](../onboarding/README.md)).
- b8. Human merges later level changes to widen triggers ([onboarding](../onboarding/README.md)).

- c1. One-page pitch; owner approves ([new-product](../new-product/README.md)).
- c2. Person sets up client-owned accounts, region, branch protection ([new-product](../new-product/README.md)).
- c3. Official scaffolder, one commit, CI added ([new-product](../new-product/README.md)).
- c4. `core:onboard` lists the app at level 2; human merges ([new-product](../new-product/README.md)).
- c5. Runs build a walking skeleton in test mode behind a gate ([new-product](../new-product/README.md)).
- c6. Runs add the baseline checklist and `HANDOVER.md`; level 3, then 4 ([new-product](../new-product/README.md)).
- c7. Founder: go-live checklist, live keys, gate removed ([new-product](../new-product/README.md)).

## 10 Security and shadowing

![Security alert and shadowing](diagrams/10-security-and-shadowing.png)

Flows (f) and (g) as two swimlanes.
The alert run never reads the script and publishes nothing; a shadowed skill reaches a lane only after five shadow runs. [HTML](diagrams/10-security-and-shadowing.html)

- f1. Sensor in client CI hashes inventoried scripts on a schedule, no model ([security](../security/README.md)).
- f2. On change it opens its own PR for the script's owner ([security](../security/README.md)).
- f3. It posts fixed fields to the `alert` trigger ([security](../security/README.md)).
- f4. `sre` alert run reads fixed fields and inventory only; it publishes nothing ([security](../security/README.md)).
- f5. Benign is counted; unclear is a `raise`; suspected malicious is a private `raise` ([security](../security/README.md)).
- f6. Service pages operator chat once per key ([security](../security/README.md)).
- f7. Person accepts; the fix never auto-merges ([security](../security/README.md)).
- f8. Reviewer records the lesson as an inventory line ([security](../security/README.md)).

- g1. Person names one task and records a take ([shadowing](../shadowing/README.md)).
- g2. Fixed script on their machine cuts frames, scans and masks ([shadowing](../shadowing/README.md)).
- g3. `factory start` opens the session on their own seat ([shadowing](../shadowing/README.md)).
- g4. `core:shadow` segments, labels and asks why; the person confirms ([shadowing](../shadowing/README.md)).
- g5. Drafts `SKILL.md` and an outcome check as a draft PR ([shadowing](../shadowing/README.md)).
- g6. The person shadowed reviews; a second `.factory/**` owner merges ([shadowing](../shadowing/README.md)).
- g7. Self-test, no-skill baseline, five shadow runs at full review ([shadowing](../shadowing/README.md)).
- g8. A later Policy PR attaches the skill to a lane ([shadowing](../shadowing/README.md)).

## 11 How a lane run executes

![How a lane run executes](diagrams/11-run-execution.png)

One autonomous lane run as a sequence: five sandbox verbs, a headless harness, and the proxy as the only exit.
The panel lists the headless command per harness type; (spike) marks what is unproven. [HTML](diagrams/11-run-execution.html)

1. A worker claims the accepted item; the service starts the run's proxy and loads the client's model key ([runtime](../runtime/README.md), [identity](../identity/README.md)).
2. `create` with run ID, image, size, and the proxy's address and CA ([runtime](../runtime/README.md)).
3. `putFiles`: the service's checkout, the brief, skills and the service-written harness config ([identity](../identity/README.md), [agents](../agents/README.md)).
4. `exec` the pinned harness headless: `claude -p`, `codex exec`, `opencode run` or `goose run` ([agents](../agents/README.md), [factory-as-code](../factory-as-code/README.md), [execution](execution.md)).
5. Each model call leaves only through the proxy, which strips auth, injects the key and counts spend ([identity](../identity/README.md), [model-access](../model-access/README.md)).
6. `getFiles` takes out commits, diff and evidence; the service publishes the run's branch and pull request ([identity](../identity/README.md)).
7. `destroy` and stop the proxy while CI runs; resume is a new sandbox on the branch ([runtime](../runtime/README.md)).
8. CI result by webhook, or polling on a laptop; a fresh sandbox writes the review brief; the service merges by tier ([agents](../agents/README.md), [delivery](../delivery/README.md)).

## 12 Three ways to run

![Three ways to run agents](diagrams/12-three-ways-to-run.png)

Lanes on a client-owned API key, your own agent by `factory start`, and personal mode for the owner's PoC only.
Rows show who pays and our reading of the terms; red means the sources read it as not allowed or unclear. [HTML](diagrams/12-three-ways-to-run.html)

1. Factory lanes: sandboxed, headless, on a per-token API key held at the proxy; any host, a laptop too ([model-access](../model-access/README.md), [runtime](../runtime/README.md)).
2. The client's own API organisation pays per token; the proxy caps spend ([model-access](../model-access/README.md), [cost](../cost/README.md)).
3. `factory start <item> --agent …` opens your logged-in CLI interactively in the item's worktree; the brief arrives over MCP ([model-access](../model-access/README.md), [factory-as-code](../factory-as-code/README.md)).
4. Your own plan pays; the launcher clears API-key variables; allowed as ordinary use ([model-access](../model-access/README.md)).
5. Personal mode: the owner's unmodified `claude -p` on the owner's own login, own machine, own repos; owner's PoC only, decision 47 ([model-access](../model-access/README.md), [decisions](../decisions/README.md)).
6. Sources read unattended lanes on Pro/Max as not allowed and on Team or Enterprise as unclear; the owner takes the risk and asks Anthropic in writing ([model-access](../model-access/README.md)).

## 13 Laptop install

![The factory on one laptop](diagrams/13-laptop-install.png)

One Compose file on one laptop: service, Postgres, one proxy per sandbox and a microVM runtime; your Claude Code stays outside the sandbox.
A microVM needs KVM; on macOS the runtime choice decides it, marked (spike) where unproven. [HTML](diagrams/13-laptop-install.html)

1. Compose runs the factory image and a Postgres container with a nightly dump ([runtime](../runtime/README.md)).
2. The service starts one Envoy proxy per sandbox; it is the only exit ([identity](../identity/README.md), [runtime](../runtime/README.md)).
3. Sandbox runtime: E2B Embed by default (Linux with KVM; on a Mac only inside a Linux VM, *(spike)*); `sbx` optional; gVisor only by a reviewed Policy ([runtime](../runtime/README.md)).
4. No KVM: the run fails closed. Autonomous lanes want one always-on Linux host with KVM ([runtime](../runtime/README.md)).
5. Your Claude Code runs on the laptop, outside the sandbox, and reaches the factory through the MCP door on your own plan ([model-access](../model-access/README.md)).
6. The service checks out and publishes through the GitHub App, and polls the forge from a laptop ([identity](../identity/README.md), [runtime](../runtime/README.md)).
7. Owner's PoC: `claude -p` on the owner's login in a dedicated VM or OS user that holds nothing else; no proxy cap ([model-access](../model-access/README.md)).
