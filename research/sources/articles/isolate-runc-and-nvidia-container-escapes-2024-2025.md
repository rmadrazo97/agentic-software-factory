# Container escape history 2024–2025: runc "Leaky Vessels" (CVE-2024-21626), the November 2025 runc trio (CVE-2025-31133, CVE-2025-52565, CVE-2025-52881) and NVIDIAScape (CVE-2025-23266)

> **Source record**
> - **ID:** S-342
> - **Author / org:** runc maintainers (Aleksa Sarai, "cyphar"), GitHub Security Advisory and oss-security post; Matteo Bisi on the CNCF blog; Wiz Research
> - **Type:** article (security advisories and write-ups) (folder: `articles/`)
> - **Date:** 2024-01-31 (GHSA-xr7r-f8xq-vfvv); 2025-11-05 (oss-security); 2025-11-28 (CNCF blog); 2025-07-17 (Wiz)
> - **URL:** https://github.com/opencontainers/runc/security/advisories/GHSA-xr7r-f8xq-vfvv ; https://openwall.com/lists/oss-security/2025/11/05/3 ; https://www.cncf.io/blog/2025/11/28/runc-container-breakout-vulnerabilities-a-technical-overview/ ; https://www.wiz.io/blog/nvidia-ai-vulnerability-cve-2025-23266-nvidiascape
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (all four pages read through a fetch tool that summarised them; the quotes below were returned verbatim. NVIDIA's own security bulletin was not read)
> - **Cited in:** —
> - **Agenda:** Q28
> - **Content policy:** notes only (copyrighted)

## Summary
runc is the default low-level runtime under Docker, containerd and most Kubernetes nodes, so its bugs are the "shared container" boundary's bugs. In under two years it had two rounds of high-severity breakouts. In January 2024 a leaked file descriptor let a malicious image or `runc exec` reach the host filesystem (CVE-2024-21626, CVSS 8.6). In November 2025 three more bugs (CVSS 7.3 each, two of them affecting all known runc versions) let a container with crafted mounts write to host procfs files such as `/proc/sysrq-trigger` or `core_pattern`, and one of them bypasses SELinux and AppArmor labels. In July 2025 a three-line Dockerfile escaped to host root on GPU hosts through the NVIDIA Container Toolkit (CVSS 9.0). The common thread: whoever controls the image or the mount configuration controls the escape, and a coding agent controls exactly those things. Wiz's conclusion is that containers should not be the only boundary in multi-tenant settings.

## Detailed notes

### CVE-2024-21626 ("several container breakouts due to internally leaked fds"), published 2024-01-31
- runc leaked internal fds into `runc init`, including a handle on the host's `/sys/fs/cgroup`. Setting the process working directory to `/proc/self/fd/7/` gave the container process a working directory in the host mount namespace.
- Attack paths: (1) a malicious image whose path is a symlink to `/proc/self/fd/7/` (also reachable through Dockerfile `ONBUILD`); (2) a process inside a container racing `runc exec --cwd` to reach the host filesystem; (3a/3b) overwriting host binaries via `process.args` paths, leading to full host compromise.
- Affected v1.0.0-rc93 to 1.1.11; fixed in 1.1.12. CVSS 3.1 8.6 (attack 3a). Workarounds: only trusted images; for 3b "no practical workaround" except never using `runc exec`.

### November 2025 trio (oss-security, 2025-11-05)
- **CVE-2025-31133 (masked paths).** runc masks sensitive files by bind-mounting `/dev/null` over them; if the container replaces `/dev/null` with a symlink to a procfs file, runc bind-mounts that file read-write instead. All known runc versions.
- **CVE-2025-52565 (`/dev/console`).** A race replacing `/dev/pts/$n` with a symlink makes runc bind-mount the target over `/dev/console`. runc 1.0.0-rc3 and later.
- **CVE-2025-52881 (write redirection, LSM bypass).** A variant of 2019 bugs: runc's own writes (e.g. LSM label writes) are redirected to other procfs files such as `/proc/sysrq-trigger`, bypassing SELinux/AppArmor labels; impact includes host crash and breakout. All known versions.
- Fixed in runc 1.2.8, 1.3.3 and 1.4.0-rc.3. Prerequisite: the attacker controls the container's mount configuration, which includes Dockerfiles using `RUN --mount=...`.
- **Mitigations named:** user namespaces with host root not mapped into the container (stops the first two through ordinary file permissions); non-root container users; rootless containers (reduce most of the third's effect). SELinux does not help against the first; default AppArmor does not help against the second; neither fully stops the third because the runtime itself is privileged enough to write to procfs.
- **CNCF blog (2025-11-28)** repeats the fixes and mitigations, adds that crun and youki were reported to have similar flaws, and that risk is much lower where only vetted images run.

### NVIDIAScape (CVE-2025-23266), Wiz, 2025-07-17
- The NVIDIA Container Toolkit registers an OCI `createContainer` hook that runs as a privileged host process and inherits environment variables from the image. Setting `LD_PRELOAD` in a three-line Dockerfile makes the hook load a library from the container's root filesystem, giving root on the host.
- CVSS 9.0. Affected toolkit up to 1.17.7 and GPU Operator up to 25.3.1; fixed in toolkit 1.17.8. Workaround: disable the `enable-cuda-compat-lib-hook` feature.
- Impact framed for multi-tenant AI clouds: a malicious customer escapes and reads other customers' data and models on the same GPU host. Wiz advises prioritising hosts that run images from untrusted or public sources, and adding at least one strong barrier such as virtualisation.

## Key quotes
1. "Based on our analysis, SELinux will NOT help mitigate this issue." (oss-security 2025-11-05, on CVE-2025-31133)
2. "The container runtime is generally privileged enough to write to arbitrary procfs files." (oss-security 2025-11-05, on CVE-2025-52881)
3. "containers are not a strong security barrier and should not be relied upon as the sole means of isolation." (Wiz, NVIDIAScape)
4. "no practical workaround" (GHSA-xr7r-f8xq-vfvv, for attack 3b other than not using `runc exec`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Runtime README §4: `Policy.ceilings` sets a minimum isolation, default `vm` for autonomous lanes | Three runc breakout rounds and a GPU-toolkit escape in two years, all triggered by image or mount configuration that an agent can write | ✅ supports a VM/gVisor minimum when the agent controls Dockerfiles or Compose files |
| Runtime README §5: "Never mount the host Docker socket or run privileged; use a microVM or Sysbox" | The 2025 bugs need no privileged flag: crafted mounts (even `RUN --mount` in a Dockerfile) are enough | ⚠️ "not privileged" is necessary but not sufficient; plain runc with agent-written Dockerfiles stays exposed |
| Owner's framing: unpatched runtimes make agent fleets dangerous | runc had two of the three 2025 bugs in "all known versions"; mitigations depend on user namespaces or rootless mode | ✅ consistent |

## Relevance to our framework
- **(a) Preventing or containing compromise.** An agent that writes Dockerfiles and Compose files and builds them is exactly the attacker these advisories describe. So `docker build` / `docker compose up` of agent-written files must happen inside the sandbox's own VM (Docker Sandboxes, E2B, Kata), never on a shared host runc. Where plain containers are used at all, require user namespaces (`hostUsers: false` / userns-remap) or rootless mode, which blocked two of the three 2025 bugs.
- **(b) Limiting blast radius.** One run per VM means a runc escape inside the sandbox lands in that run's guest kernel, not on the factory host or another client's runs. Never put GPU workloads from different clients on one host behind the NVIDIA toolkit alone.
- **(c) Keeping it light.** Patching runc is one package upgrade, but only if someone does it within days: put the host runtime (runc/containerd/toolkit) on automatic security updates and add a factory health check that reports the runc version against the fixed versions above. For solo clients this argues for renting sandboxes (the provider patches the host) rather than running agent builds on the client's own Docker host.
