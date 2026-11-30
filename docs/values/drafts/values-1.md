# Framework values — draft 1 (extracted from decisions)

> Lens: values already implied by what has been decided. Nothing new is invented.

## 1. Thin core, fat skills
The service enforces a few fixed rules; everything that needs judgement lives in a skill.
- **So we…** start every design with a "Service vs skill" split; count the new surface (kinds, fields, invariants) and justify each; put processes in `SKILL.md`, never in manifests or service code.
- **We don't…** add a workflow engine, scoring engine or new kind where a skill and an invariant will do.
- **Applied:** F-001 P2, ADR-0004, factory-as-code rule 9, agent-requests, new-product ("no service code"), decision 1.

## 2. Doors, not a harness
People keep the tools they already use; the factory is a headless service behind thin clients.
- **So we…** expose one API through CLI, MCP and chat with the same small set of actions; configure runners, never build or fork one; enforce gates server-side.
- **We don't…** make a client adopt our editor, agent or UI to get value.
- **Applied:** ADR-0003, F-004, F-003, decision 11.

## 3. Seams, not vendors
The core names capabilities; each deployment maps them to providers.
- **So we…** write `tier/coding-mid`, not a model name; design every seam now but build one adapter until a client needs a second; ship an adapter only after it passes conformance.
- **We don't…** call a vendor directly from the core, or build adapters speculatively.
- **Applied:** ADR-0002, ADR-0001, factory-as-code rule 10, runtime invariant 9, decisions 8, 13, 19.

## 4. Adopt, don't build
We stand on widely used, proven open source and open standards, and on the tools the client already has.
- **So we…** use Postgres, Compose/Helm, Envoy, OpenTelemetry, Agent Skills and git; write no crypto and run no identity provider; leave signals, CI and deploys in the client's own tools.
- **We don't…** build a store, test tool or protocol that already exists and is maintained by someone else.
- **Applied:** runtime ("one image plus Postgres"), identity, telemetry, signals, F-007, decisions 13, 14, 20.

## 5. Safe by structure
Assume every agent will be fooled; make a compromised run hold nothing, reach little and leave nothing behind.
- **So we…** keep credentials and forge access out of the sandbox; treat everything from a sandbox, CI or a customer as data, never instruction; fail closed when data is missing.
- **We don't…** rely on detection, a model's judgement or a prompt to keep a run safe.
- **Applied:** security, identity invariants 1–7, runtime invariants 1–6, signals invariant 2, F-001 P7, decisions 6, 7.

## 6. Autonomy inside fixed bounds
Agents work without stopping; fixed checks, not models, decide how far their work goes alone.
- **So we…** let settings request and guardrails bound; let a model push a change up to more review, never down; raise autonomy only through a human-merged Policy change; cap every run in turns, budget and time.
- **We don't…** let an agent approve, merge or widen its own rights.
- **Applied:** F-006, F-001 P1, P3, P10, ADR-0004, agent-requests, decisions 4, 10.

## 7. Everyone builds
Anyone in the client company can ship through a door; their level decides how far it goes.
- **So we…** require no local dev setup; run all lanes through one queue, one skill set and one set of gates; give every item an accountable human.
- **We don't…** build a separate path, queue or toolset for non-engineers.
- **Applied:** F-005, F-003, ADR-0003, new-product, decisions 5, 10.

## 8. Protect human attention
Human review is the scarce resource, so people get a brief with evidence, only when needed.
- **So we…** keep one human queue (the digest); size autonomous queues to review capacity (`maxOpenPRs`); attach evidence from executed runs to every pull request.
- **We don't…** send a person a raw diff, a status report or a claim of "done" without proof.
- **Applied:** F-001 P9, P11, F-003, F-006, F-007, decisions 17, I-009, I-010, I-021.

## 9. Defer until named
The lightest option wins, and anything deferred reopens only on a named client need.
- **So we…** end each review with a "net effect" count of what was added and removed; ship defaults per size instead of options; let one newcomer start from one file.
- **We don't…** add a component, field or setting for a client we have not met.
- **Applied:** decision-log rule and both "Net effect" lines, decisions 7, 16, 17, 22, F-001 P6, P12, every "Deferred" section.

## Tensions

| Pull | Wins | Already ruled |
|---|---|---|
| Thin vs safe | Lighter, unless the heavier option closes a real safety or sellability gap | Decision-log rule; decisions 2, 9 |
| Autonomous vs safe | Safe: the run queues or fails closed | Decision 18, security invariants 4, 6 |
| Vendor-neutral vs thin | Thin now: design the seam, build one adapter | Decision 8 (GitHub only), ADR-0002 mitigation |
| Adopt vs vendor-neutral | Pick one proven default, behind a seam so it can be swapped | Decisions 13 (Langfuse via OTel), 19 (`sbx` behind five verbs) |
| Everyone builds vs safe | Everyone may start; level and app readiness decide what merges | F-005, signals invariant 1 |
| Autonomy vs attention | Attention: queues are sized to what people can review | F-003, `maxOpenPRs` |
