# Framework values — draft 2

> Draft, 2026-11-29 · Lens: what a client, a reviewer and the consulting offer need the framework to stand for. A design that fails a review test is changed, or records why in the decision log.

**In one line:** a thin, safe factory that anyone in the company can use with their own tools, and that the client can keep or leave.

## 1. Thin by default
We add a component, kind, field or state only when nothing existing can do the job.
- **Review test:** Does the design end with a "new surface" count, and is every item on it needed by a named use?
- **We don't** build for a need no client has named.
- **Example:** The decision log's net effect: "no new kind, field, component or ladder". The factory is one image plus Postgres.

## 2. Doors, not a harness
People reach the factory with the tools they already use; we never ask them to switch.
- **Review test:** Can a person use this from their own agent or chat tool, with every door offering the same actions?
- **We don't** build, fork or impose a coding agent or UI.
- **Example:** ADR-0003: CLI, remote MCP and chat gateway are thin clients of one API.

## 3. Swap any vendor
Every model, runner, sandbox and backend sits behind a seam, so a client can change it without changing the factory.
- **Review test:** Could the client replace this vendor by editing configuration only?
- **We don't** name a vendor in an agent, skill or manifest.
- **Example:** ADR-0002: agents ask for `tier/reasoning-high`. Telemetry is plain OpenTelemetry; Langfuse is only the default.

## 4. Borrow proven parts
We rely on widely used open source and open standards, and write only the thin layer between them.
- **Review test:** Is every part we write ourselves one that no widely used, proven project already provides?
- **We don't** invent formats, crypto, identity or workflow engines.
- **Example:** Postgres, Compose, git-pinned packs, Agent Skills `SKILL.md`, a Kubernetes-style envelope. Identity: "we write no crypto and run no identity provider".

## 5. Safe by structure
Safety comes from what an agent cannot reach, enforced by the service, never from what a prompt asks it to avoid.
- **Review test:** Does the rule still hold if the agent is fooled and no skill is loaded?
- **We don't** rely on detection, prompts or the client tool for a safety rule.
- **Example:** The sandbox holds no credentials; runs get test credentials only.

## 6. Autonomous inside the bounds
Inside fixed bounds agents work without stopping; people decide intent, acceptance and any change to the bounds.
- **Review test:** Can a run finish without waiting on a person, and does every widening of autonomy pass a human-merged change?
- **We don't** let an agent approve its own gate, or pause a run to ask.
- **Example:** F-006: fixed checks pick the merge lane, and a model can only push a change up to more review.

## 7. Everyone builds
Anyone in the client company with context can contribute; their level decides how far their work goes alone.
- **Review test:** Can a non-engineer use this with no local setup?
- **We don't** design for engineers only, or give everyone the same reach.
- **Example:** F-005: Ship, Build, Propose. The MCP door runs work on factory runners.

## 8. The client owns it
Code, accounts, data and the factory definition live in the client's own repos and tools, so the client can leave us and keep everything.
- **Review test:** If we walked away tomorrow, would the client still hold and understand everything that runs?
- **We don't** keep client state in a store only we control.
- **Example:** `.factory/` is files in the client's git. Customer signals stay in the client's support tools. Deploy is the client's CI.

## 9. Short and plain
Every design opens with a summary a founder can read in two minutes; detail and evidence sit behind it.
- **Review test:** Could a solo founder explain this design after reading only its summary?
- **We don't** ship a design that needs its author to explain it.
- **Example:** Each design README starts with a Summary and a "Service vs skill" split. `examples/hello-world` is one file.

## Tensions (which wins)

| Tension | Winner |
|---|---|
| Safe vs thin | Thin, unless the heavier option closes a named safety gap (the decision log's rule). |
| Safe vs autonomous | The bounds win. Inside them, autonomy wins: a run never waits. |
| Vendor-neutral vs thin | Design every seam; build one adapter until a client needs a second (GitHub only in v1). |
| Proven default vs vendor-neutral | A default is fine when it sits behind a standard or a small adapter. |
| Everyone builds vs safe | Everyone gets in; the level limits reach. |
| Client owns vs convenient for us | The client owns. We use their tool before building ours. |
| Short vs complete | The summary stays short; detail goes below it. |

## Open point for the owner
Value 8 comes from the vision ("owned by the client"), not from your repeated words. Keep it as a value, or fold it into values 2 and 3.
