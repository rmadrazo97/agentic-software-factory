# F-011: Runtime — durable control loop plus disposable sandbox; one Postgres-backed image from laptop to cluster

> **Finding** · **ID:** F-011 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q8 · **Sources:** S-253 to S-277 · **Feeds:** [runtime design draft](../../docs/runtime/README.md), factory-as-code `Runner.sandbox`

## Conclusion
Agents are isolated, stateful, single-instance, idle-heavy workloads [S-263], so mainstream practice splits a run into a **durable control loop** that waits for free [S-266, S-268, S-269] and a **sandbox** that pauses or stops while idle [S-253, S-257, S-262, S-270]. Agent sandboxes start in under a second and differ mainly in pause/fork and self-hosting [S-253 to S-261]; Kubernetes now has a native agent-sandbox API with warm pools [S-262], and Google's Agent Substrate packs many agents onto few workers [S-264]. Agent platforms ship **one image with Postgres as the only state**, deployed by Compose or Helm [S-270, S-271, S-273]. Client apps boot **inside** the sandbox (microVM or Sysbox, never the host socket), with previews for heavy stacks and separate pools for Android (KVM) and iOS (Macs) [S-273 to S-277].

## After review (2026-11-29)
Three Fable reviews cut the design to its lightest safe form ([runtime design](../../docs/runtime/README.md)): a plain Postgres run table (DBOS watched, Temporal cut); only Postgres and the run's branch survive, so a waiting run destroys its sandbox and resume makes a new one; a five-verb sandbox interface with two adapters (`docker`, then `k8s`); every sandbox reaches the network only through its identity proxy (F-013); `Runner.sandbox.type` becomes `isolation` with a `ceilings.isolation` floor; heavy, mobile and GPU stacks test in the app's own CI.

## Changelog
- 2026-11-29: created from the Q8 research batch.
- 2026-11-29: consolidated after three Fable reviews.
