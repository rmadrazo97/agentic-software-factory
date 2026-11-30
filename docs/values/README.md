# Framework values

> Accepted 2026-11-29 ([ADR-0005](../adr/0005-framework-values.md)).

**In one line:** a thin, safe factory that anyone in the company can use with their own tools, and that the client can keep or leave.

## How to use

1. Every design's review answers all nine tests, yes or no.
2. A failed test is a blocker, unless the Tensions table says otherwise.
3. A blocked design changes, or records why in the [decision log](../decisions/README.md).
4. Every design opens with a summary a founder can read in two minutes.
5. Changing a value needs a new ADR.

## The values

### 1. Thin by default
We add a component, kind or field only when nothing existing does the job and a client has named the need.
- **Review test:** Does the design count its new surface, with every item tied to a named use?
- **So we…** keep fixed rules in the service and judgement in skills; ship defaults, not options.
- **We don't…** build for a client we have not met.
- **Example:** ADR-0004

### 2. Doors, not a harness
People keep the tools they already use.
- **Review test:** Can a person use this from their own tool, with every door offering the same actions?
- **So we…** expose one API through CLI, MCP and chat; configure runners, never build one.
- **We don't…** make a client adopt our editor, agent or UI.
- **Example:** ADR-0003

### 3. Seams, not vendors
The core names capabilities; deployments map them to providers.
- **Review test:** Could the client replace this vendor by editing configuration only?
- **So we…** write `tier/coding-mid`, not a model name; design every seam, build one adapter.
- **We don't…** name a vendor in an agent, skill or manifest.
- **Example:** ADR-0002

### 4. Borrow proven parts
We rely on widely used, proven open source and write only the thin layer between.
- **Review test:** Is every part we write one that no proven project already provides?
- **So we…** use Postgres, Compose, git and OpenTelemetry; write no crypto, run no identity provider.
- **We don't…** invent a format, store, protocol or workflow engine.
- **Example:** Decision 13

### 5. Safe by structure
Safety comes from what an agent cannot reach, never from what a prompt asks it to avoid.
- **Review test:** Does the rule still hold if the agent is fooled and no skill is loaded?
- **So we…** keep credentials out of the sandbox; treat sandbox, CI and customer input as data; fail closed.
- **We don't…** rely on detection, a model's judgement or a prompt.
- **Example:** F-001 P7

### 6. Autonomy inside bounds
Agents work without stopping; fixed checks, not models, decide how far.
- **Review test:** Can a run finish without waiting on a person, and does widening autonomy need a human-merged change?
- **So we…** let settings request and guardrails bound; cap every run in turns, budget and time.
- **We don't…** let an agent approve, merge or widen its own rights.
- **Example:** F-006

### 7. Everyone builds
Anyone in the client company can contribute; their level decides how far it goes alone.
- **Review test:** Can a non-engineer use this with no local setup?
- **So we…** run all lanes through one queue and one set of gates; give every item an accountable human.
- **We don't…** build a separate path or toolset for non-engineers.
- **Example:** F-005

### 8. Protect human attention
Human review is scarce, so people get a brief with evidence, only when needed.
- **Review test:** Does everything sent to a person carry evidence from an executed run?
- **So we…** size autonomous queues to review capacity (`maxOpenPRs`); keep one human queue.
- **We don't…** send a raw diff or "done" without proof.
- **Example:** F-003

### 9. The client owns it
Code, data and the factory definition live in the client's own repos and tools.
- **Review test:** If we left tomorrow, would the client still hold and understand everything that runs?
- **So we…** keep `.factory/` in the client's git; leave signals, CI and deploys in their tools.
- **We don't…** keep client state in a store only we control.
- **Example:** ADR-0004

## Tensions

| Pull | Wins |
|---|---|
| Thin vs safe | Thin, unless heavier closes a named safety gap |
| Autonomy vs safe | Safe: the run queues or fails closed |
| Seams vs thin | Thin: design the seam, build one adapter |
| Borrow vs seams | Both: one proven default behind a seam |
| Everyone builds vs safe | Safe: everyone starts; level limits what merges |
| Autonomy vs attention | Attention: queues sized to review capacity |
| Client owns vs convenient for us | The client owns |

