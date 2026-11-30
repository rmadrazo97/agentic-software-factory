# ADR-0002: Vendor-neutral by design

- **Status:** Accepted
- **Date:** 2026-11-29
- **Note (2026-11-29):** aligned with later decisions: one adapter per seam (values, "Seams, not vendors"); skills use the Agent Skills format (ADR-0004); v1 builds GitHub only and exports to Langfuse by default ([decision log](../decisions/README.md), items 8 and 13).

## Context
Enterprise and regulated clients impose constraints on model providers, cloud, VCS, and data residency. Lock-in to a single AI vendor is also a commercial risk for a consulting framework.

## Decision
The Core defines stable interfaces ("seams") and never calls a vendor directly:

| Seam | Examples of implementations |
|---|---|
| Model gateway | Anthropic, OpenAI, Google, Bedrock/Vertex/Azure, self-hosted OSS |
| Agent harness | Claude Agent SDK / Claude Code headless, Codex CLI, OpenHands, others |
| Sandbox provider | E2B (Firecracker), Modal (gVisor), Docker/K8s on client VMs |
| VCS / CI | GitHub, GitLab, Azure DevOps |
| Telemetry | OpenTelemetry-native, exported to Langfuse, Arize, Datadog, etc. |
| Intake / comms | Linear, Jira, GitHub Issues; Slack, Teams; Sentry, Datadog alerts |

Agents and skills reference capabilities (e.g. `model: tier/reasoning-high`), not vendors. Each deployment maps capabilities to concrete providers.

## Consequences
- Abstraction tax: every seam costs design and test effort. **Mitigation:** design all seams now, build one adapter per seam, and add more only when an engagement requires them.
- Skills must not assume one harness's features (e.g. tool names). The harness-neutral format is Agent Skills `SKILL.md` (ADR-0004).
- Model routing across vendors becomes possible and is benchmarked with private replay suites.
