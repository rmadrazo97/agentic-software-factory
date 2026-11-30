# Scope Map

Everything the factory must cover, with a traffic light per item. Updated with every finding or decision.

- 🟢 **Green:** researched, with a conclusion on how we'll do it
- 🟡 **Yellow:** researched, no conclusion yet
- 🔴 **Red:** not researched yet

> **Next up:** Pilots | Every scope item is green. Next is running PoCs and pilots to calibrate prices and thresholds (decision 46) and answering the open owner list.

| Area | Item | Status | Basis |
|---|---|---|---|
| Ways of working | Three lanes: autonomous development, autonomous maintenance, human hours | 🟢 | F-003 |
| Ways of working | Ownership: accountable human, executing agent | 🟢 | F-003, I-008 |
| Ways of working | "Needs you" digest and review windows | 🟢 | F-003, I-009 |
| Ways of working | Everyone builds: Ship, Build or Propose by role | 🟢 | F-005 |
| Ways of working | Engineers build the rails (agents, safeguards, tests) | 🟢 | F-005 |
| Ways of working | Sizing autonomous work to review capacity | 🟢 | F-003, F-006 |
| Quality | Autonomous merge: auto-ship high-confidence work, route the rest to humans, learn the criteria | 🟢 | F-006 |
| Quality | Reviewer brief instead of raw diffs | 🟢 | F-006 |
| Quality | Necessity check: advisory, flags unneeded parts of agent changes | 🟢 | F-006, F-007, I-025 |
| Learning | Code health: cleanup agents and duplication tripwires | 🟢 | F-023 |
| Learning | Self-improvement: observers propose, shadow agreement, prune unused lessons | 🟢 | F-001, F-006, I-027, I-028 |
| Doors | Doors, not a harness | 🟢 | ADR-0003 |
| Doors | CLI for engineers | 🟢 | ADR-0003 |
| Doors | MCP for everyone else | 🟢 | ADR-0003 |
| Doors | Chat: Slack, Teams, Telegram | 🟢 | F-004 |
| Doors | Identity: act for the person who asked | 🟢 | F-004, F-013 |
| Doors | Setup by company size | 🟢 | F-004, I-016 |
| Intake & specs | Feature requests into the factory: triage and routes | 🟢 | F-008, I-029 |
| Intake & specs | Requests from agents: bugs, improvements and changes found by factory agents | 🟢 | F-012 |
| Intake & specs | Customer signals as direct input; trace request to commit | 🟢 | F-014 |
| Intake & specs | Turning client intent into specs | 🟢 | F-008 |
| Intake & specs | Onboarding an existing codebase | 🟢 | F-010, I-035, I-036 |
| Intake & specs | History analysis: learn how work is done, keep good practices, fix bad ones | 🟢 | F-010, S-247 to S-252 |
| Intake & specs | Multiple apps in one factory, with shared context | 🟢 | F-010, I-037, I-038 |
| Agents | Stack-agnostic: declare stacks and environments as code | 🟢 | F-010, I-037, I-039 |
| Intake & specs | Starting a new product | 🟢 | F-017 |
| Agents | Roles and agent specs | 🟢 | F-019 |
| Agents | Factory as code: versioned YAML manifests, packs, lockfile, guardrails | 🟢 | F-009, ADR-0004 |
| Agents | Skills format and lifecycle | 🟢 | F-001, I-017 |
| Agents | Shared context (AGENTS.md, decisions) | 🟢 | F-018 |
| Agents | Company knowledge anyone can ask | 🟢 | F-018 |
| Agents | Living context that grows with use (draft, certify, learn) | 🟢 | F-018 |
| Agents | Data context for client databases (optional pack) | 🟢 | F-018 (schema-only file in v1; pack deferred) |
| Agents | Shadowing: learn a person's real work (recordings, screenshots, documents, sessions) and turn it into a production line | 🟢 | F-028 |
| Agents | Parallel sessions: one engineer runs many agent sessions (local and factory) with one view of status, "needs you", conflicts and one quality bar | 🟢 | F-029; [attended lane](../docs/attended-lane/README.md) |
| Agents | Runners for the autonomous lanes (scored as model + runner pairs) | 🟢 | F-019 |
| Quality | Checks: deterministic first, cost-ordered | 🟢 | F-001 |
| Quality | Approvals tiered by risk | 🟢 | F-003, I-011 |
| Quality | Who writes acceptance tests | 🟢 | F-007, I-023 |
| Quality | Self-built QA gates: the factory creates per-project tests and picks the method | 🟢 | F-007 |
| Quality | Visual evidence: screenshots and video attached when closing work | 🟢 | F-007 |
| Learning | Run tracing and improvement loop | 🟢 | F-001 |
| Learning | Telemetry: OpenTelemetry to Langfuse; every security event traced; sandbox emits nothing | 🟢 | F-016 |
| Learning | Benchmarks and model routing | 🟢 | F-024, F-019 |
| Learning | Absorbing model and harness updates: pin, then pilot in shadow | 🟢 | F-019 |
| Security & governance | Sandboxes and isolation (microVM by default, isolation as a guardrail) | 🟢 | F-011 |
| Operations | Portable factory runtime: one machine to cluster, containers | 🟢 | F-011 |
| Operations | Agent runtime for idle-heavy, stateful work (suspend, resume, durable waits) | 🟢 | F-011 |
| Quality | Booting client apps in containers to develop and test | 🟢 | F-007, F-011 |
| Security & governance | One factory per client, or shared | 🟢 | Decision log (round 2): one factory per client; Line A one VM per client |
| Security & governance | Data boundaries: keep code, history and identities from model providers | 🟢 | F-010 (onboarding design) |
| Security & governance | Zero-trust access and 24/7 security agents | 🟢 | F-015 (security lane is an add-on) |
| Security & governance | Agent identity and credentials: short-lived, scoped, attributed | 🟢 | F-013 |
| Security & governance | On-behalf-of consent and agent-to-agent trust | 🟢 | F-013 |
| Security & governance | Prompt injection through the doors | 🟢 | F-015, F-014 |
| Security & governance | Blast radius: injection between agents, poisoned memory, unpatched core software | 🟢 | F-015 |
| Security & governance | Compliance: SOC 2, DPAs, EU AI Act | 🟢 | F-021 (counsel reviews before first use) |
| Security & governance | Legal and IP | 🟢 | F-021 (counsel reviews before first use) |
| Operations | Cost per change and token budgets | 🟢 | F-024 |
| Operations | Waste metrics: unneeded code and spend on work that never merged | 🟢 | F-006, I-025, I-026 |
| Operations | Model provider terms | 🟢 | F-025 |
| Operations | On-call: who answers at 3 a.m. | 🟢 | F-020: working hours; the factory stops safely and queues work |
| Client delivery | Handover and client understanding | 🟢 | F-022 |
| Client delivery | Weekly heartbeat: 7–8 numbers instead of status reports | 🟢 | F-022 |
| Client delivery | Proving value against the baseline | 🟢 | F-026 |
| Client delivery | Installed factories after we leave | 🟢 | F-022, F-020 (client holds everything from week one; no-owner rule) |
| Business | Two delivery lines on one core | 🟢 | ADR-0001 |
| Business | Vendor neutrality | 🟢 | ADR-0002 |
| Business | Team and operator model | 🟢 | F-020 (first hires are yours) |
| Business | Pricing | 🟢 | F-027 v1 decided (decision 42); numbers calibrated in pilots |
| Business | Demand and competitors | 🟢 | F-027 v1 decided (decisions 43, 45) |
| Business | Evidence from small companies | 🟢 | F-027 v1 decided (decision 44); calibrated in pilots (46) |
