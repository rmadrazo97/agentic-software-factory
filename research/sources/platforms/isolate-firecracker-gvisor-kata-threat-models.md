# Isolation runtimes and their threat models: gVisor "Security Model", Firecracker "Design" and "Production Host Setup", Kata Containers "Threat model"

> **Source record**
> - **ID:** S-341
> - **Author / org:** gVisor project (Google); Firecracker project (AWS); Kata Containers project (OpenInfra Foundation)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** living documentation, read 2026-11-29 (no publication dates on the pages)
> - **URL:** https://gvisor.dev/docs/architecture_guide/security/ ; https://github.com/firecracker-microvm/firecracker/blob/main/docs/design.md ; https://github.com/firecracker-microvm/firecracker/blob/main/docs/prod-host-setup.md ; https://github.com/kata-containers/kata-containers/blob/main/docs/threat-model/threat-model.md (raw file read via raw.githubusercontent.com)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (Kata read in full as raw Markdown; gVisor and the two Firecracker pages read through a fetch tool that summarised them, so wording below is paraphrase except the quotes. The Kata threat-model diagram (SVG) was not inspected)
> - **Cited in:** —
> - **Agenda:** Q28, Q5
> - **Content policy:** notes only (gVisor docs and Firecracker/Kata repos are Apache-2.0; we still keep notes plus short quotes)

## Summary
The three sandbox runtimes our runtime design names (gVisor, Firecracker, Kata) each publish what they defend against and what they leave to the operator. All three assume the workload is hostile from the first instruction. gVisor puts a user-space kernel (the Sentry) between the app and the host kernel, so host kernel bugs in the system-call surface are not directly reachable. Firecracker and Kata use hardware virtualisation (KVM) and then add a second layer around the VMM itself (seccomp, a jailer that drops privileges, cgroups). None of them protects against hardware side channels, resource exhaustion or network abuse on its own: those stay the host operator's job (SMT off for tenant separation, patched microcode and host kernel, host-level egress filtering, cloud metadata blocked).

## Detailed notes

### gVisor: Security Model
- **Threat model.** Four classes of attack: (1) the *System API* (bugs in syscalls, files, sockets, namespaces), the most common way out and gVisor's main target; (2) the *System ABI* (traps, interrupts, privileged hardware behaviour); (3) side channels (Spectre, L1TF), which affect any code; (4) other vectors (malicious devices, network floods), out of scope. The page also notes that a compromised high-level service exposed on the host can be attacked without any container escape.
- **Design.** The Sentry intercepts the application's system calls and implements them itself; no syscall is passed straight through to the host. Only common functionality is implemented (no pass-through of ioctls or raw sockets). The Sentry's own host surface is a small enumerated set (fd duplication/closing, synchronisation, timers, signals); it cannot open files or create sockets unless directfs or host networking is turned on. File access goes through a separate Gofer process over a socket, in an empty mount namespace. Networking is a virtual Ethernet device with gVisor's own network stack, unless host networking is enabled.
- **Engineering controls.** Unsafe code isolated in `unsafe.go` files; no CGo (Sentry is pure Go); restricted imports in core packages; continuous fuzzing; triage of production crashes.
- **Does not protect against:** hardware side channels (keep host kernel and firmware updated), resource exhaustion / denial of service (relies on host cgroups), network policy (enforce at the container/host level).
- **vs VMs:** the FAQ says gVisor is neither inherently more nor less secure than a VM; it has no device emulation, and it can use virtualisation hardware (KVM platform) for acceleration.

### Firecracker: Design (threat model and defence in depth)
- **Threat model.** Guest vCPU threads are treated as running malicious code from the moment they start. Trust grows from guest vCPU threads towards the host; barriers between zones enforce it (e.g. rate limiting where the I/O thread copies guest packets to the host TAP device). All guest egress is untrusted, and Firecracker itself does no traffic filtering. The serial console is not exposed in production builds.
- **Layers:** (1) KVM plus Firecracker's minimal device model; (2) seccomp filters installed per thread before guest code runs, allowing a bare-minimum syscall set; (3) the **jailer**, which sets up cgroups and a chroot, drops privileges and execs the unprivileged Firecracker binary, so the VMM can only touch what a privileged party explicitly handed it; (4) cgroups for CPU pinning and quotas.
- Host requirements: Linux with KVM; operator supplies networking (TAP), pre-formatted block-device files, and log/metric collection.

### Firecracker: Production Host Setup
- Run Firecracker only through the jailer or something at least as strict; give each microVM its own non-privileged UID/GID; cap disk, memory and vCPU with cgroups and rlimits.
- Keep the default seccomp filters; do not use `--no-seccomp` or custom filters in production.
- **Disable SMT (hyper-threading) where tenants must be separated**, because it enables speculative side channels. Disable KSM (page-dedup side channel). ECC/TRR memory against Rowhammer. Early microcode loading; run a Spectre/Meltdown checker on hosts.
- Disable swap (guest memory must not reach disk). Keep host and guest kernels and microcode patched. Bound log output. Run a watchdog that kills unresponsive VMMs.
- **Network:** filter on the host, e.g. drop packets from TAP devices to `169.254.169.254` (cloud metadata) with nftables; rate-limit with `tc`.
- States plainly that Firecracker cannot mitigate the host's hardware vulnerabilities.

### Kata Containers: threat model
- **Objective:** stop an untrusted container workload (or its user) from controlling, reading or tampering with the host or anything else in the cluster. The attacker is the workload itself or a malicious user of it.
- Kata adds a second layer on top of traditional container isolation (namespaces, cgroups, capabilities, SELinux, seccomp via runc): a lightweight VM per pod, with the guest kernel running the containers.
- **Interfaces that cross the boundary** are enumerated: storage (virtio-blk / virtio-fs via `virtiofsd`, which sandboxes itself with a mount namespace and seccomp), networking (virtio-net; QEMU defaults to in-kernel `vhost-net` for speed, Firecracker and Cloud Hypervisor keep the backend in the userspace VMM), control (virtio-vsock; in-kernel `vhost_vsock` on QEMU, a userspace Unix socket on Firecracker/Cloud Hypervisor/Dragonball), VFIO device pass-through (not in Firecracker), ACPI hotplug (not in Firecracker).
- **Risk ranking of backends:** in-kernel `vhost` backends are higher risk because an exploit lands directly in kernel space; userspace VMM or `vhost-user` backends need fewer syscalls and capabilities.
- **Remaining risks listed:** all VMs share the host kernel (a host kernel bug can still take everything down); hypervisor (KVM/QEMU) bugs; misconfiguration of shared filesystems or networks; resource exhaustion; and, for VFIO, DMA attacks, device firmware bugs and side channels through shared devices.

## Key quotes
1. "A sandbox is not a substitute for a secure architecture." (gVisor, Security Model)
2. "Firecracker does not perform any network traffic filtering" (Firecracker design.md, threat containment)
3. "In production environments, Firecracker should be started only via the `jailer` binary." (Firecracker design.md)
4. "our recommendation is to disable SMT in production scenarios that require tenant separation." (Firecracker prod-host-setup.md)
5. "Kata seeks to prevent an untrusted container workload or user of that container workload to gain control of, obtain information from, or tamper with the host infrastructure." (Kata threat model, security objective)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Runtime README §3: Kubernetes adapter uses agent-sandbox "with gVisor or Kata" | Both are designed for untrusted workloads; gVisor shrinks the host syscall surface, Kata adds a VM boundary; both still share the host kernel underneath and leave network policy and DoS to the host | ✅ confirmed, with the caveat that neither replaces host egress filtering |
| Runtime README §4: `isolation: container \| gvisor \| vm`, default minimum `vm` for autonomous lanes | gVisor's own FAQ says it is not inherently weaker or stronger than a VM; the difference is attack surface type (syscall reimplementation vs device emulation). Kata notes in-kernel vhost backends weaken the VM boundary | ⚠️ the ordering `container < gvisor < vm` is a simplification; a VM with in-kernel vhost or VFIO is not automatically stronger than gVisor |
| Identity README step 4: the network denies the cloud metadata address | Firecracker's host guide gives exactly this rule (drop TAP traffic to 169.254.169.254) as an operator duty | ✅ confirmed, and it must be done on the host, not inside the sandbox |
| E2B self-hosted (Firecracker) for the VPS tier (runtime §3) | Firecracker's security depends on the operator: jailer, seccomp defaults, SMT off for tenant separation, swap off, patched microcode | ⚠️ self-hosting Firecracker carries a host-hardening checklist we have not written down |

## Relevance to our framework
- **(a) Preventing or containing compromise.** Treat every sandbox as hostile from the first instruction, as all three projects do. The boundary is not just the VM or the Sentry: it is VM + seccomp on the VMM + unprivileged jailer + cgroups + host egress filtering. Our runtime spec should state that a sandbox backend counts as `vm` or `gvisor` only if the provider documents these second-layer controls.
- **(b) Limiting blast radius.** One microVM or one gVisor sandbox per run, never several runs in one, so a guest escape needs a second bug (VMM or Sentry, then host). For shared hosts across clients, Firecracker's advice is to turn SMT off; that is a cost decision that only matters when different clients share a physical host.
- **(c) Keeping it light for solo and SMB.** Do not self-host Firecracker for solo or small clients: the host checklist (jailer, SMT, KSM, swap, microcode, metadata blocking) is real operational work. Rent the boundary (E2B cloud, Docker Sandboxes, Sprites) or use gVisor (`runsc`) as a drop-in Docker runtime on a single VPS, which needs no KVM and no host checklist beyond kernel updates. Keep VM-class isolation self-hosted only for clients with a platform team.
