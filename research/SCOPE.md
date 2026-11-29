# Scope Map

Everything the factory must cover, with a traffic light per item. Updated with every finding or decision.

- 🟢 **Green:** researched, with a conclusion on how we'll do it
- 🟡 **Yellow:** researched, no conclusion yet
- 🔴 **Red:** not researched yet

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
| Learning | Code health: cleanup agents and duplication tripwires | 🟡 | F-006 |
| Doors | Doors, not a harness | 🟢 | ADR-0003 |
| Doors | CLI for engineers | 🟢 | ADR-0003 |
| Doors | MCP for everyone else | 🟢 | ADR-0003 |
| Doors | Chat: Slack, Teams, Telegram | 🟢 | F-004 |
| Doors | Identity: act as the person who asked | 🟢 | F-004, I-015 |
| Doors | Setup by company size | 🟢 | F-004, I-016 |
| Intake & specs | Feature requests into the factory | 🟡 | F-003, F-004 |
| Intake & specs | Requests from agents: bugs, improvements and changes found by factory agents | 🟡 | F-001, F-003, S-004, S-013, S-034 |
| Intake & specs | Customer signals as direct input; trace request to commit | 🟡 | F-005 |
| Intake & specs | Turning client intent into specs | 🔴 | Q1 |
| Intake & specs | Onboarding an existing codebase | 🔴 | Q2 |
| Intake & specs | Starting a new product | 🔴 | — |
| Agents | Roles and agent specs | 🟡 | F-001 |
| Agents | Skills format and lifecycle | 🟢 | F-001, I-017 |
| Agents | Shared context (AGENTS.md, decisions) | 🟡 | F-001, F-003 |
| Agents | Company knowledge anyone can ask | 🟡 | F-005 |
| Agents | Runners for the autonomous lanes | 🟡 | ADR-0003, F-004 |
| Quality | Checks: deterministic first, cost-ordered | 🟢 | F-001 |
| Quality | Approvals tiered by risk | 🟢 | F-003, I-011 |
| Quality | Who writes acceptance tests | 🟡 | Q3 |
| Quality | Self-built QA gates: the factory creates per-project tests and picks the method | 🟡 | S-013, S-015, Q23 |
| Quality | Visual evidence: screenshots and video attached when closing work | 🟡 | S-013, S-021, Q23 |
| Learning | Run tracing and improvement loop | 🟢 | F-001 |
| Learning | Benchmarks and model routing | 🟡 | F-001 |
| Learning | Absorbing model and harness updates | 🔴 | Q21 |
| Security & governance | Sandboxes and isolation | 🟡 | Q8 |
| Security & governance | One factory per client, or shared | 🟡 | Q5 |
| Security & governance | Zero-trust access and 24/7 security agents | 🟡 | F-005 |
| Security & governance | Prompt injection through the doors | 🔴 | Q17 |
| Security & governance | Compliance: SOC 2, DPAs, EU AI Act | 🔴 | Q18 |
| Security & governance | Legal and IP | 🔴 | Q7 |
| Operations | Cost per change and token budgets | 🟡 | F-001, Q4 |
| Operations | Model provider terms | 🔴 | Q14 |
| Operations | On-call: who answers at 3 a.m. | 🔴 | Q16 |
| Client delivery | Handover and client understanding | 🟡 | Q6 |
| Client delivery | Weekly heartbeat: 7–8 numbers instead of status reports | 🟡 | F-005 |
| Client delivery | Proving value against the baseline | 🔴 | Q15 |
| Client delivery | Installed factories after we leave | 🔴 | Q20 |
| Business | Two delivery lines on one core | 🟢 | ADR-0001 |
| Business | Vendor neutrality | 🟢 | ADR-0002 |
| Business | Team and operator model | 🟡 | F-003 |
| Business | Pricing | 🔴 | Q4, Q12 |
| Business | Demand and competitors | 🔴 | Q11, Q12 |
| Business | Evidence from small companies | 🔴 | Q13 |
