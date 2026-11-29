# Review A (correctness) — runtime draft v0

> 2026-11-29 · Checked against F-011, S-253 to S-277, the factory-as-code spec and the identity design.

## Blockers

**1. The identity design is missing from the draft.** Identity §"Runtime" requires "the sandbox adapter must force all traffic through the proxy"; v0 never mentions the proxy. The runtime must add:
- **Adapter contract:** `create` takes a proxy address and a per-sandbox CA; the provider network denies everything else (UDP, IPv6, metadata address, DNS except via the proxy). Nested Compose containers inherit it, so image pulls go through the proxy and registries must be in `allowHosts`. An adapter that cannot prove this is not offered.
- **Files in, commits out:** the interface has no way to do service-side checkout. Add `putFiles` / `getFiles` (or a bundle). Forbid `sbx` host-mount and clone modes [S-259]: they bypass `dataBoundaries.deny`.
- **Lifecycle hooks:** identity says "pause stops injection; resume issues again". So the service must drive every transition. Provider auto-pause and auto-resume on traffic [S-253] and Sprites' invisible warm/cold moves [S-257] break this: turn them off or drop the provider.
- **`fork` and warm pools:** each fork needs its own proxy and run row; a warm sandbox has no egress until claimed; no fork or memory snapshot for a run holding an OpenBao lease (the password would be copied).
- **`expose(port)`:** a public URL is an unlisted way in and out. Default to service-only access with a token.
- **Provider credential features off:** E2B secrets and `sbx secret` / MCP gateway [S-253, S-259] duplicate the proxy.
- **Hosted providers (E2B cloud, Sprites):** say where the per-sandbox Envoy runs and how the provider is locked to it. Sprites networking was not read [S-257].

**2. Cluster previews (§5) leave the sandbox.** Deploying a PR to a namespace needs a cluster credential (the sandbox has none) and the app then runs outside the proxy. Fix: the service deploys, as a registered credential-bound action, into a namespace with default-deny egress; or defer previews.

## Major

**3. `pause` (memory kept) and `fork` exist on only some defaults.** `sbx` local: no memory pause described [S-259]. agent-sandbox: suspend deletes the pod, disk only; memory snapshots are GKE-only; auto idle suspend is "planned" [S-260, S-262]. Sprites: the user cannot choose the transition; checkpoints are filesystem only [S-257]. Fix: required core = `create, exec, putFiles, getFiles, stop, start, destroy`; `pause`, `fork`, `expose` are optional capabilities. Agents must survive a cold resume.

**4. "Waits without using compute [S-269]" is not confirmed for open-source DBOS.** S-269: zero-resource suspension during long waits is a Transact Enterprise feature; open-source behaviour unverified. S-266 supports the claim only for Temporal and Cloudflare. Fix: spike, or take open question 1 (plain Postgres tables), which is lighter.

**5. "One image, only state Postgres [S-270, S-271, S-273]" misreads two sources.** OpenHands is file and SQLite by default [S-270]; Langfuse is seven containers with ClickHouse, Redis and S3 [S-271]. Only Coder supports it, as a single binary, AGPL-3.0 [S-273]. Cite S-273 and S-269 only.

**6. VPS and laptop rows ignore KVM.** Firecracker and `sbx` on Linux need KVM; on a VM that means nested virtualization [S-259, S-273, S-277], which most small VPS lack. S-253 records no Embed requirements and calls Embed "newer". A Compose container also cannot drive the host `sbx` CLI. Fix: state the host requirement, add a non-KVM fallback (Sysbox or gVisor, `isolation: container|gvisor`), and spike Embed sizing.

**7. `isolation` breaks the combine rules.** The spec says ceilings are upper bounds and "no field uses max"; a minimum needs max. `ceilings` has no such field or table row. "Default `vm` for autonomous lanes" needs lane-aware defaults the spec lacks, and contradicts the spec default `container`. Fix: `ceilings.isolation` = weakest allowed, order `vm < gvisor < container`, combine **min**; one built-in default; map old `microvm → vm`.

**8. `Runner.sandbox` grows from 3 fields to 7 and loses `allowHosts`.** `provider`, `warmPool` and `idle` depend on where the factory is installed, not on the repo; the spec keeps such things in service config. Fix: Runner keeps `isolation`, `docker`, `egress`, `allowHosts`; the rest moves to service config.

## Minor

**9.** Lifecycle says `archived`; `idle` has `deleteAfter`; the interface has neither `stop` nor `archive`. Say whether paused time counts against `timeoutMinutes`.

**10.** "Microvm or Sysbox" [S-273]: the source says "Sysbox isn't kernel isolation". Sysbox is `isolation: container`.

**11.** "Fast resume [S-261]" was measured on hosted E2B, not self-hosted; record is 🟡.

**12.** "[S-259 note]" says microVM should be the default, not that `type` mixes two choices.

**13.** Agent Substrate: CNCF **Sandbox** level, "VERY young", vendor numbers [S-264]. It runs on any Kubernetes, so "GKE-only" in §6 applies to pod snapshots only.

**14.** Okteto is per-seat commercial and namespace-only; "or VM" is unsourced [S-275]. Sprites is proprietary with a fixed 8 vCPU shape [S-257]; state it.

**15.** `docker: true` with gVisor is unverified; Kata needs bare metal or nested virtualization [S-273].

## Confirmed
S-263 framing; E2B Apache-2.0, pause, fork; CRIU has no restore [S-265]; S-272; S-276; S-277; idempotency and expiry rules [S-266].
