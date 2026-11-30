# E2B licences: E2B Runtime and Embed (Apache-2.0) and the E2B SDK monorepo (Apache-2.0 root, MIT SDK packages)

> **Source record**
> - **ID:** S-561
> - **Author / org:** E2B (FoundryLabs, Inc.)
> - **Type:** platform/repository (open-source repositories) (folder: `platforms/`)
> - **Date:** repositories as of retrieval: `e2b-dev/infra` (README titles it "E2B Runtime") last commit 2026-11-30; `e2b-dev/E2B` last commit 2026-11-30
> - **URL:** https://github.com/e2b-dev/runtime, cloned via the older path https://github.com/e2b-dev/infra (= E2B Runtime; `LICENSE`, `README.md`, `embed/README.md`); https://github.com/e2b-dev/E2B (root `LICENSE`, `packages/*/LICENSE`). Both read from shallow clones
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ licence files and the README sections on licensing, Embed and its limitations read. Not read: E2B's cloud Terms of Service and BYOC/enterprise terms, licences of third-party components inside the runtime (Firecracker, kernels), `embed/docs/REFERENCE.md`. Nothing was built or run.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes plus short quotes (repositories Apache-2.0 and MIT)

## Summary
The E2B backend, published as **E2B Runtime**, is **Apache-2.0** (single root `LICENSE`, no other licence files, no enterprise or source-available directory found). **E2B Embed**, the single-machine package of that runtime (Docker Compose on a Linux host, Terraform on GCP/AWS/Azure, or one Kubernetes node), is covered by the same licence and the README says it needs **no E2B account and no licence key**. The client SDK monorepo has an Apache-2.0 root licence, but its main packages (`js-sdk`, `python-sdk`, `cli`, `code-interpreter-*`, `desktop-*`) carry **MIT** licences (Copyright 2025 FoundryLabs, Inc.); the ACP and Dockerfile-utils packages are Apache-2.0. Both licences permit commercial use, modification and use in paid services. This confirms S-253 and makes E2B Embed a licence-clean fallback for `sbx`. Scaling beyond one machine is a commercial product (BYOC, private cloud), not part of the open package.

## Detailed notes
**E2B Runtime (`e2b-dev/infra`)**
- README: "The open-source runtime behind E2B, the AI agent cloud": Firecracker microVMs that resume from a snapshot, run untrusted agent code and pause when the agent stops. Licence badge Apache-2.0; Go.
- Licence scan of the clone: one `LICENSE` at the root (Apache-2.0). No `ee/`, `enterprise/`, BSL or "all rights reserved" files found.

**E2B Embed (`embed/README.md`)**
- One node holds the complete runtime: same control-plane API as E2B Cloud, same sandboxes, storage for templates and snapshots, telemetry for logs and metrics, plus a dashboard. "Nothing leaves the node."
- Install paths: Docker Compose on a Linux machine you own; Terraform on GCP, AWS or Azure; `kubectl apply -k` on one Kubernetes node.
- Open source, Apache-2.0, "No E2B account and no license key needed."
- Limitations: Linux with hardware virtualisation (on a Mac, inside a Linux VM on Apple silicon M3+ and macOS 15+); plain HTTP with no TLS of its own, so it belongs inside your network. "Embed is one machine, by design"; beyond that E2B offers a private cloud (in development), Bring Your Own Cloud (operated by E2B) and E2B Cloud, with the same SDK and API. Production scaling: "talk with us".

**SDK monorepo (`e2b-dev/E2B`)**
- Root `LICENSE`: Apache-2.0.
- Per package: `js-sdk`, `python-sdk`, `cli`, `code-interpreter-js`, `code-interpreter-python`, `desktop-js`, `desktop-python` are MIT (Copyright (c) 2025 FOUNDRYLABS, INC.); `acp-js`, `acp-python`, `dockerfile-utils-js`, `dockerfile-utils-python` are Apache-2.0.

## Key quotes
1. "The open-source runtime behind E2B, the AI agent cloud." (E2B Runtime README)
2. "No E2B account and no license key needed." (Embed README, "What you get")
3. "Embed is one machine, by design." (Embed README, "When one node is not enough")
4. "Embed answers over HTTP at the machine's own address, with no TLS of its own" (Embed README, Limitations)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/runtime: "E2B Embed (Apache-2.0, one machine, newer ...)", the named fallback if `sbx` fails spike 1 | Runtime and Embed Apache-2.0; one machine by design; no account or licence key | ✅ confirmed |
| Brief: "E2B licence (Apache-2.0?)" | Runtime Apache-2.0; SDK repo root Apache-2.0 but the main SDK packages are MIT | ⚠️ mostly: both permissive, but the SDKs are MIT, not Apache |

## Relevance to our framework
**docs/runtime (E2B Embed as the fallback to `sbx`).** Licence-wise E2B is the cleaner choice: Apache-2.0 runtime and MIT SDKs let us ship it in the factory Compose file, run it for clients in Line A for a fee, and leave it with the client, with no vendor account in the loop. Its costs are operational, not legal: Linux with KVM only, no TLS, one node.
- **(a) Pattern:** an open-source runtime with the same API as the vendor's cloud, so self-hosting and renting are one configuration change.
- **(b) Lightest adoption:** keep E2B Embed as the named fallback behind our sandbox interface; use it first for clients who refuse a Docker account, are air-gapped, or are served in Line A before Docker answers the service-provider question (S-559). Run it on the same Linux host as the factory, reachable only on the internal network, with our Envoy in front for egress.
- **(c) Values:** serves *borrow proven parts* (licence-wise; Embed itself is newer than E2B Cloud), *seams not vendors* and *the client owns it* (no account, no key: if we leave, it keeps running). Strains *thin by default* a little: one more service to operate on the host compared with `sbx`.
