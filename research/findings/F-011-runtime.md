# F-011: Runtime — durable control loop plus disposable sandbox; one Postgres-backed image from laptop to cluster

> **Finding** · **ID:** F-011 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q8 · **Sources:** S-253 to S-277 · **Feeds:** [runtime design draft](../../docs/runtime/README.md), factory-as-code `Runner.sandbox`

## Conclusion
Agents are isolated, stateful, single-instance, idle-heavy workloads [S-263], so mainstream practice splits a run into a **durable control loop** that waits for free [S-266, S-268, S-269] and a **sandbox** that pauses or stops while idle [S-253, S-257, S-262, S-270]. Agent sandboxes start in under a second and differ mainly in pause/fork and self-hosting [S-253 to S-261]; Kubernetes now has a native agent-sandbox API with warm pools [S-262], and Google's Agent Substrate packs many agents onto few workers [S-264]. Agent platforms ship **one image with Postgres as the only state**, deployed by Compose or Helm [S-270, S-271, S-273]. Client apps boot **inside** the sandbox (microVM or Sysbox, never the host socket), with previews for heavy stacks and separate pools for Android (KVM) and iOS (Macs) [S-273 to S-277].

## Changelog
- 2026-11-29: created from the Q8 research batch.
