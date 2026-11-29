# Runtime v0 — Review B (thinness)

> 2026-11-29 · Reviews [v0](v0.md) against F-011, the factory-as-code spec, [identity](../../identity/README.md) and ADR-0003.

## Verdict
The two-halves split and "one image, state only in Postgres" are right. The rest is sized for a sandbox platform, not a thin service: five adapters, eight interface verbs, four lifecycle states, two workflow engines, six new fields. The smallest runtime that works from laptop to cluster is: **a run table, two adapters, three verbs, one renamed field.**

The idea that removes most of v0: **the sandbox is truly disposable.** Identity already makes the service take commits out and publish them. So a waiting run needs no sandbox at all. Resume is a new sandbox on the run's branch.

## Decisions asked for
**1. Plain Postgres tables, not DBOS.**
- Identity already requires a run table as the source of truth for run identity, status and the kill switch. DBOS would add a second, opaque copy of the same state.
- The loop is a short fixed state machine (`queued → running → publishing → waiting → done/failed`). The long waits are a human or CI, and they arrive as a webhook that looks up a row. Nothing needs replay.
- Rows survive a deploy. Code-as-workflow that waits days needs workflow versioning [S-266]: cost with no benefit here.
- Do not hand-write the queue: use one proven Postgres job-queue library in the service's language (needs a source record).
- Cut Temporal as an option: two engines are two code paths. Revisit DBOS only if a run needs multi-step fan-out with compensation.

**2. Two adapters in v1.**
| Keep | Covers |
|---|---|
| `docker` | Laptop and VPS, the same Compose host. Isolation by Docker runtime: microVM where the host has it [S-259], gVisor or plain container otherwise |
| `k8s` | Client cluster: `agent-sandbox` with gVisor or Kata [S-262] |

Cut or defer: E2B self-hosted (a second platform to operate on one VPS), E2B cloud and Sprites (see 3), Agent Substrate, mobile pools, CRIU. The adapter is **deployment config** (one per deployment, no `auto`), like doors and tools. It is not a manifest field (rule 10).

**3. Interface: `create`, `exec`, `destroy`.**
| v0 item | Decision | Replaced by |
|---|---|---|
| `pause`, `resume`, 4 states | Cut | Two states: running or gone. On wait, the service exports commits and the harness session, then destroys |
| `fork`, snapshots | Cut | An OCI image built from the app's `devcontainer.json`, cached by digest. Proven, provider-neutral |
| `warmPool` | Cut | Cluster-level tuning in the Helm values, if ever |
| `lease`, `idle` timers | Cut | The sandbox lives while the harness process runs, bounded by the existing `limits.timeoutMinutes` |
| `expose(port)` | Defer | Previews are the client's CI on the pull request [S-275]. ADR-0003 relies on previews: owner question |

Cost: a resumed run reinstalls whatever the image does not hold. Add pause later as an optional adapter capability if measured resume time hurts.

**4. Line A: run, by not building a fleet.**
Line A is the Startup row: one single-tenant VM per client, the same Compose file, operated by us. The cloud's VM is the tenant boundary. No multi-tenant code, no third adapter, no client code at a fourth party. Renting cannot be approved yet anyway: identity needs every packet forced through our proxy, and no source shows E2B cloud or Sprites can pin egress that way. Rent later, as a third adapter, when a client outgrows one box and the provider passes the conformance test. Cost: no scale to zero, and we patch one box per client.

## Minimal spec delta
```yaml
# Runner
sandbox:
  isolation: vm          # was `type`. container | gvisor | vm
  egress: package-mirrors  # unchanged
  allowHosts: []           # unchanged
# Policy
ceilings:
  isolation: gvisor      # a floor, not a cap
```
- One rename, one ceiling. No `provider`, `docker`, `warmPool` or `idle`.
- **Combine:** `ceilings.isolation` takes the **max** in the order `container < gvisor < vm`. Validation fails if a Runner is below it. Never clamped.
- **Default:** `vm`. A host that cannot deliver it must say `gvisor` or `container` in a reviewed file.
- Nested Docker needs no field: the app's `devcontainer.json` already says it.

## Identity, with no new surface
No new field. `egress` and `allowHosts` become the proxy's allowlist: `open` still goes through the proxy; `none` still reaches the model through it. `create` takes one extra argument, the proxy address. Each adapter starts Envoy beside the sandbox (a second container, or a pod with a NetworkPolicy).

## Service invariants
1. Only the service creates sandboxes: one run, one sandbox, one proxy. The proxy starts first; if it stops, the sandbox is destroyed.
2. Sandbox network is default-deny. The proxy is the only route and resolver. No path to other sandboxes, the service, Postgres, the host or the metadata address.
3. Never the host Docker socket, privileged mode or host mounts. Nested Docker runs only inside the isolation boundary.
4. Isolation is never below the floor. If the adapter cannot deliver it, the run does not start. No silent downgrade.
5. Nothing lives only in a sandbox. The service exports before destroy; every sandbox ends at `timeoutMinutes` or run end; a reaper removes any sandbox with no live run row.
6. Each state change is one Postgres transaction. Side effects (publish, raise) are idempotent on run and step. Approvals expire.
7. An adapter ships only if it passes one conformance suite, including egress-escape tests.

## Check before final
- Does Docker Sandboxes run on a headless Linux VPS, and does the VPS have KVM? If not, Solo-on-VPS gets `gvisor` at best, and the default needs a decision.
- The `docker` adapter gives the **service** the host Docker socket. Accepted risk, or rootless Docker?
- Identity's Envoy spike must cover both adapters.
- Harness session export and resume across all four harness types is assumed, not sourced.
