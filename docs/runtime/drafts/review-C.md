# Review C: real world and safety (runtime draft v0)

> Reviewer C · 2026-11-29 · Reviews [v0](v0.md). Web checks were search summaries of Docker `sbx` and E2B self-host docs, not full reads.

**Verdict:** the two-halves split is right, but five adapters, two durable engines and mobile pools are not light. Six blockers.

## Blockers

**B1. "The proxy is the only way out" is unproven on every adapter.**
Scenario: on E2B cloud, Sprites or `sbx` the network belongs to the provider. An injected agent leaves by UDP, IPv6, provider DNS or the metadata address; identity invariant 4 is then false.
Fix: one **conformance test per adapter** (deny UDP, IPv6, metadata, direct DNS, non-proxy TCP). An adapter that fails cannot serve autonomous lanes. Ship two adapters in v1 (`sbx`, E2B cloud); add Kubernetes when the first SMB signs. Cut Sprites and Agent Substrate.

**B2. `expose(port)` is an egress bypass and a public attack surface.**
Scenario: the provider gives the port a public URL. An agent-started file server hands the repo to anyone who asks, without passing the proxy.
Fix: `expose` is **private by default**: reachable only through the service, behind the reviewer's forge login, with a TTL. Public previews are a Policy opt-in.

**B3. The Solo VPS row does not work as written.**
Scenario: a founder rents a 2 vCPU / 4 GB VPS. Firecracker needs bare metal or nested virtualisation, which most cheap VPSs lack. E2B self-hosting is Terraform, Nomad and Consul on GCP or AWS; the single-machine "Embed" in S-253 was not confirmed by my search. And 4 GB cannot hold the factory, Postgres and a client's Compose stack.
Fix: on a VPS the **factory runs locally and sandboxes are rented** (E2B cloud). Self-hosted microVMs only where `factory doctor` finds KVM and enough RAM. Laptops: `sbx` needs Linux with KVM, macOS 14+ on Apple silicon, or Windows 11 with Hypervisor Platform. A closed lid stops runs and webhooks cannot arrive, so laptops poll.

**B4. Pause is treated as durability.**
Scenario: the VPS reboots, or the provider drops a paused snapshot (Fly says snapshots are not guaranteed). The control loop survives; the work is gone.
Fix: one rule: **only Postgres and the run's git branch are durable.** The service pulls commits out after each step. Recovery = new sandbox from the prepared snapshot + the branch. Make `pause`, `fork` and `lease` optional capabilities; the required interface is `create`, `exec`, `expose`, `destroy`.

**B5. Nothing bounds a hung or idle run.**
Scenario: a looping agent keeps reporting "working", the lease keeps the sandbox awake for days, and a failed `destroy` leaves orphans that bill forever.
Fix: `timeoutMinutes` is a **wall clock enforced by the service**; the lease cannot extend past it. `maxBudgetUsd` counts sandbox seconds as well as tokens. A factory-wide cap on concurrent sandboxes. An hourly reaper compares the provider's list with the run table and destroys the rest.

**B6. Embedded Postgres has no backup, retention or upgrade story.**
Scenario: the disk fills with step outputs and logs, or the VPS dies, and the client loses every run record and the audit log.
Fix: the Compose file ships a nightly `pg_dump` to the client's object storage, with a restore command that is tested. Run logs have a retention default. `factory upgrade` backs up, drains runs, migrates forward only.

## Smaller findings
- **Docker inside:** reject `docker: true` unless `isolation: vm`. Sysbox is not a VM boundary; drop it from the default path.
- **Stacks that do not fit** (16 GB+, GPU, Windows/.NET Framework, iOS, Android): no pools in v1. The app's **own CI is the test bed**; the service already returns CI results to the agent. Onboarding records "not bootable in sandbox" and limits the lanes.
- **Line A neighbours:** one factory stack and one database per client, never a shared control plane. Renting sandboxes moves the host-sharing problem to the provider.
- **Durable layer:** start with **plain Postgres tables** (a run has about six states; the agent step cannot be replayed anyway). DBOS is light but adds workflow versioning to every upgrade. Cut the Temporal option. My judgement, not measured.
- **Rent vs run:** rent for Line A. E2B Pro is $150/month plus per-second use (S-253); a Firecracker fleet is a team. Check region and data terms first; clients who refuse go to Line B.

## Defaults per size
| | Solo | Startup | SMB |
|---|---|---|---|
| Factory | Compose, laptop or VPS | Compose on VPS, or Line A | Helm, client cluster |
| Sandboxes | `sbx` (laptop) or E2B cloud (VPS) | E2B cloud | `agent-sandbox` + Kata |
| State | Embedded Postgres + nightly dump | Managed Postgres | Client's Postgres |
| Upgrades, backups | Client runs `factory upgrade`; backup built in | We do (Line A) | Client's platform team |
| Monitoring | Health endpoint + a dead-man ping | Ours | Client's stack (OpenTelemetry) |
| Heavy or mobile stacks | App's CI | App's CI | App's CI or cluster previews |
