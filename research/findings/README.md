# Findings

The **outputs** of our research: reasoned conclusions that cite sources (`S-NNN`) and ideas (`I-NNN`). Design docs cite findings. New findings start from the [template](_template.md) and answer a question from the [research agenda](../STATUS.md).

| ID | Finding | Status | Answers |
|---|---|---|---|
| [F-001](F-001-factory-synthesis.md) | **Factory synthesis:** a governed factory organized in six planes, with 12 principles, 8 decisions and the gaps a consulting framework must fill | stable (pending your review) | Phase 0 overview |
| [F-002](F-002-primary-source-verification.md) | **Primary-source verification:** the architecture holds; many numbers and attributions in the AI-generated documents were wrong. Use the corrected versions | stable | "Can we trust the AI syntheses?" |
| [F-003](F-003-three-lanes-one-factory.md) | **Three lanes, one factory:** autonomous development, autonomous maintenance and human hours share one tracker, one skill set and one set of gates. Every item has an accountable human; review capacity is the real limit, so approvals are tiered by risk | draft | Q9 |
| [F-004](F-004-one-server-thin-clients.md) | **Doors, not a harness:** the factory is a headless service; people use their own agents and reach it through a CLI, a remote MCP server and a chat gateway, all thin clients of one API. Harnesses become pluggable runners for the autonomous lanes | draft | Q10 |
| [F-005](F-005-everyone-builds.md) | **Everyone builds:** anyone in the client company ships through the factory at their level (Ship, Build or Propose); engineers build the rails; zero trust, shared knowledge and a weekly heartbeat make it safe | stable | Q9, Q10 |
| [F-006](F-006-autonomous-shipping.md) | **Autonomous shipping:** fixed checks set how far a change can go (auto-merge, one-click approve, full review); trust is earned in shadow mode; humans get a brief, not a diff | draft | Q22, Q19 |
| [F-007](F-007-self-built-qa-gates.md) | **Self-built QA gates:** the framework ships only a method; per project the factory bootstraps and saves verify skills, writes a validation contract before code, freezes live checks into fixed tests, and attaches evidence from real runs | draft | Q23, Q3 |
| [F-008](F-008-intent-to-spec.md) | **Intent to spec:** triage on size and risk, route to the smallest path (Direct, Brief, Spec, Program), ask only what the repo can't answer, write a short delta spec linked to tests; three skills, no framework code | draft | Q1 |
| [F-009](F-009-factory-as-code.md) | **Factory as code:** Kubernetes-style envelope, data not templates, guardrails that only tighten, manifest plus lockfile; consolidated into a 4-kind spec (ADR-0004, proposed) | draft | Q24 |
| [F-010](F-010-onboarding-and-multi-app.md) | **Onboarding and multiple apps:** detect, score readiness, bootstrap context as drafts, one onboarding PR; apps as a graph in `factory.yaml`, cross-app changes as one work item, layered context loaded on demand | draft | Q2 |
| [F-011](F-011-runtime.md) | **Runtime:** durable control loop plus disposable sandbox; one Postgres-backed image from laptop to cluster; sandboxes behind one interface with adapters per client size; apps boot inside the sandbox | draft | Q8 |
| [F-012](F-012-agent-requests.md) | **Agent requests:** agents raise, never act; one `raise` action into normal intake, two caps, target-based dedupe, evidence re-run by fixed checks; a human accepts every item and its fix never auto-merges | draft | Q25 |
| [F-013](F-013-identity-and-access.md) | **Identity and access:** the sandbox holds no credentials; the service starts each sandbox behind an Envoy proxy that injects short-lived test credentials bound to endpoints; forge access stays in the service; proven open source (forge app tokens, Envoy, OpenBao, SPIRE) added by client size | draft | Q26 |
| [F-014](F-014-customer-signals-and-traceability.md) | **Customer signals and traceability:** signals stay in the client's tools; items no member created need a member's accepted brief; runs read only that brief; git carries only a service-stamped key; a client-owned deploy step completes items and a person tells the customer | draft | Q27 |

**Statuses:** `draft` (still being argued) · `stable` (we rely on it) · `superseded` (replaced; link to the successor).
