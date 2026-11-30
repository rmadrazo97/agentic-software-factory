# Runtime hardening and patched base images: Kubernetes "Pod Security Standards" and "User Namespaces", Docker Hardened Images (press release "Docker Makes Hardened Images Free, Open and Transparent for Everyone" + "Docker Hardened Images features")

> **Source record**
> - **ID:** S-347
> - **Author / org:** Kubernetes SIG Auth / SIG Node (kubernetes.io docs); Docker, Inc.
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** Kubernetes docs living, read 2026-11-29 (user namespaces stable since v1.36 per the page); Docker press release 2025-12-17; Docker features page living
> - **URL:** https://kubernetes.io/docs/concepts/security/pod-security-standards/ (source Markdown in `kubernetes/website`) ; https://kubernetes.io/docs/concepts/workloads/pods/user-namespaces/ ; https://www.docker.com/press-release/docker-makes-hardened-images-free-open-and-transparent-for-everyone/ ; https://docs.docker.com/dhi/features/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: Pod Security Standards read in full as source Markdown; User Namespaces page read up to its "Limitations" and "Integration with Pod security admission" sections (truncated, not read); Docker pages read through a summarising fetch tool. Chainguard/Wolfi, Landlock and seccomp reference pages not read
> - **Cited in:** —
> - **Agenda:** Q28
> - **Content policy:** notes only (Kubernetes docs are CC BY 4.0; Docker pages copyrighted; DHI images themselves Apache-2.0)

## Summary
Two cheap, standard layers sit under any sandbox. **Runtime hardening:** Kubernetes' "Restricted" Pod Security Standard codifies current pod-hardening practice (non-root, no privilege escalation, drop ALL capabilities, seccomp `RuntimeDefault` or `Localhost`, limited volume types) and is enforced by the built-in Pod Security Admission controller with one namespace label. **User namespaces** (`hostUsers: false`), stable since Kubernetes v1.36, make root inside the container an unprivileged user on the host; the docs say several high or critical vulnerabilities were not exploitable with them on (the 2025 runc advisories in S-342 name user namespaces as a mitigation). The Standards also say there is no API to mark a pod "sandboxed" and that sandboxed runtimes (gVisor, Kata) may relax some controls. **Patched bases:** Docker made its catalogue of more than 1,000 hardened, minimal, non-root images free under Apache-2.0 in December 2025, with SBOMs, SLSA Build Level 3 provenance and signatures; the SLA to fix critical CVEs within 7 days is only in the paid tiers.

## Detailed notes

### Pod Security Standards
- Three cumulative profiles: **Privileged** (unrestricted, allows known escalations), **Baseline** (prevents known escalations, accepts default pods), **Restricted** (current hardening best practice, at some compatibility cost; aimed at security-critical apps and lower-trust users).
- Baseline forbids, among others: privileged containers, host namespaces (network, PID, IPC), hostPath volumes, host ports, adding capabilities beyond a default list, unsafe sysctls, custom `/proc` mount types; AppArmor/SELinux overrides limited.
- Restricted adds: only certain volume types (configMap, emptyDir, projected, secret, PVC, ephemeral and similar); `allowPrivilegeEscalation: false`; `runAsNonRoot: true`; seccomp profile `RuntimeDefault` or `Localhost`; capabilities must drop `ALL` and may add back only `NET_BIND_SERVICE`.
- Enforced by the built-in Pod Security Admission controller per namespace; alternatives listed: Kubewarden, Kyverno, OPA Gatekeeper.
- **Sandboxed pods (FAQ):** no API standard says whether a pod is sandboxed; sandboxed runtimes such as gVisor or Kata isolate from the host kernel, so the need to restrict privileges is lessened there, and no single profile is recommended for all sandboxed workloads.

### User Namespaces
- Stable since v1.36 (introduced v1.28); cannot be disabled any more. Opt-in per pod with `spec.hostUsers: false`.
- Maps container UIDs/GIDs to distinct host IDs; root in the pod is unprivileged on the host; capabilities are valid only inside the namespace. Kubelet guarantees no two pods on a node share a mapping.
- Requirements: Linux 6.3+ (idmap mounts incl. tmpfs), filesystems with idmap support, runc 1.2+ or crun 1.9+, containerd 2.0+ or CRI-O 1.25+.
- Security claim: several HIGH or CRITICAL vulnerabilities were not exploitable with user namespaces active, and future ones are expected to be mitigated (details in the KEP, not read).

### Docker Hardened Images (DHI)
- 2025-12-17: catalogue of more than 1,000 images on Debian and Alpine, free and open source under Apache-2.0. Free tier: minimal/distroless runtime, complete SBOM, public CVE data, SLSA Build Level 3 provenance, signatures. Docker claims up to 95% fewer vulnerabilities than community images (vendor figure).
- Features page: non-root by default, distroless variants, hardened system packages built from source, VEX statements, Helm charts as OCI artifacts, "continuous patching" listed for all tiers (no rebuild trigger or cadence documented).
- Paid tiers (Select, Enterprise): SLA-backed critical CVE remediation under 7 days (the page's prose also says critical and high; press release mentions a roadmap toward 24 hours), FIPS/STIG variants, customisation; Extended Lifecycle Support add-on (5 years after upstream end of life).

## Key quotes
1. "The _Restricted_ policy is aimed at enforcing current Pod hardening best practices, at the expense of some compatibility." (Pod Security Standards)
2. "the need to restrict privileged permissions is lessened when the workload is isolated from the underlying kernel." (Pod Security Standards, FAQ on sandboxed pods)
3. "A pod can opt-in to use user namespaces by setting the `pod.spec.hostUsers` field to `false`." (User Namespaces)
4. "free and fully open source under the Apache 2.0 license." (Docker press release, 2025-12-17)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Runtime README §5: never run privileged or mount the host Docker socket | Baseline already forbids privileged pods and hostPath; Restricted adds non-root, no escalation, drop ALL, seccomp | ✅ confirmed; the standard gives us the exact field list and a one-label enforcement |
| Runtime README §4: `isolation` guardrail with a minimum set by Policy | Kubernetes has no standard "sandboxed" marker; RuntimeClass is the only handle, and PSS profiles are orthogonal to it | ⚠️ our `isolation` field must map to a RuntimeClass *and* a PSS level; they are separate controls |
| S-342 advice: user namespaces mitigate the 2025 runc escapes | Stable in Kubernetes v1.36, opt-in per pod, needs Linux 6.3+ and containerd 2.0+ | ✅ available on current clusters, but not on by default |

## Relevance to our framework
- **(a) Preventing or containing compromise.** Make "Restricted + `hostUsers: false` + seccomp RuntimeDefault + read-only root filesystem where possible" the default for every factory-owned container (the factory service, the egress proxy, sandbox control processes), not just the agent's sandbox. These cost one namespace label and a few fields.
- **(b) Limiting blast radius.** Inside a VM or gVisor sandbox the agent may need more privilege (Docker-in-sandbox, package installs); the Standards explicitly allow relaxing controls when a sandboxed runtime isolates the kernel. So: strict PSS for everything that shares a kernel with the factory, relaxed PSS only inside a VM/gVisor RuntimeClass.
- **(c) Keeping it light.** Build sandbox and factory images from a small set of free hardened bases (DHI Community, Apache-2.0) and let Renovate/Dependabot bump the digest; rebuild sandbox templates on every base update so new runs start patched. Pay for an SLA only for clients whose compliance demands it. On a single Docker host (solo tier), the Docker equivalents are `--user` non-root, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--read-only` and userns-remap.
