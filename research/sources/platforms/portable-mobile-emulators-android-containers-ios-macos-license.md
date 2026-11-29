# Mobile emulators for agent testing: Android emulator containers (google/android-emulator-container-scripts, budtmo/docker-android with MCP) and the iOS limit (Apple's macOS 27 software license: two macOS VMs per Mac, 24-hour minimum leases for CI services; Tart macOS VMs)

> **Source record**
> - **ID:** S-277
> - **Author / org:** Google (Android emulator container scripts); budtmo (docker-android); Apple Inc. (Software License Agreement for macOS 27, EA2005, dated 07/11/2026); Tart maintainers (repository `cirruslabs/tart`; its README now links assets and issues under `github.com/openai/tart`)
> - **Type:** platform/repository: open-source READMEs + vendor license agreement (folder: `platforms/`)
> - **Date:** READMEs current as retrieved; Apple SLA EA2005 dated 07/11/2026
> - **URL:** https://github.com/google/android-emulator-container-scripts (README) ; https://github.com/budtmo/docker-android (README, LICENSE.md) ; https://www.apple.com/legal/sla/docs/macOS27.pdf ; https://github.com/cirruslabs/tart (README, `docs/faq.md`, LICENSE)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ both Android READMEs read in full (the budtmo use-case sub-documents not read); the Apple SLA's English sections 2 and 3 (license grant, virtualization, leasing) read from the PDF; Tart README and FAQ read. Not read: Apple's Xcode or Simulator documentation, hosted macOS CI pricing, Genymotion
> - **Cited in:** —
> - **Agenda:** Q8
> - **Content policy:** notes plus short quotes (the Google scripts are Apache-2.0; docker-android is a "Custom Apache 2.0 License" with fork and data-collection amendments; the Apple SLA is copyrighted; Tart is FSL-1.1-ALv2)

## Summary
Android emulators run well in Linux containers, but **only with hardware virtualization**: both projects need `/dev/kvm`, so the host must be bare-metal Linux or a cloud VM with nested virtualization (slower), and Docker Desktop on macOS/Windows is not supported for KVM acceleration. budtmo/docker-android packages emulators per Android version with a noVNC web view, ADB access from outside, Appium support and an **MCP server** so an agent can drive the emulator. iOS is different in kind: simulators need macOS, and Apple's current macOS license allows macOS only on Apple-branded hardware, at most **two additional macOS VMs per Mac** for development and testing, forbids running iOS itself in VMs, and lets CI providers lease Macs only for **at least 24 consecutive hours** to one customer, after notifying Apple. Tart runs macOS VMs on Apple Silicon and distributes them through OCI registries. So mobile Android testing fits our container model; iOS needs a separate Mac pool.

## Detailed notes

### google/android-emulator-container-scripts
- "a set of minimal scripts to run the emulator in a container"; marked experimental. Linux host with Python 3.10+, ADB, Docker Engine (non-root), Compose, and **KVM** (bare-metal Linux, AWS bare-metal instances, Azure sizes with nested virtualization, GCE with nested virtualization enabled). Nested virtualization reduces performance; images tested on Debian and Ubuntu; "Docker Desktop on macOS and Windows is not supported for KVM acceleration."
- Pre-built images in a public Google Artifact Registry (e.g. API 30 Google x64). Run with `--device /dev/kvm`, publish 5555 (ADB) and 8554 (gRPC), pass the ADB key; `adb connect localhost:5555`.
- `emu-docker` CLI lists published system images and emulator builds, generates Dockerfiles from chosen zips, and builds images.

### budtmo/docker-android
- Image "for everything related to Android": app development and testing (native, web, hybrid). Images per Android 11–14 (development and Play Store "production-like" variants), plus Genymotion and MCP images. Device profiles and skins (Samsung Galaxy, Nexus, Pixel C).
- Run: Ubuntu host only (macOS/Windows users need an Ubuntu VM with virtualization); check with `kvm-ok`; `docker run --device /dev/kvm -p 6080:6080 -e WEB_VNC=true budtmo/docker-android:emulator_14.0`; watch at port 6080; status via `device_status`. Optional NVIDIA GPU (`EMULATOR_GPU=host`, headless with black screen but ADB/Appium/tests unaffected). WSL2 setup for Windows 11 with nested virtualization.
- **Persistence:** "The default behaviour is to destroy the emulated device on container restart"; mount a volume at `/home/androidusr` to keep data.
- Features: VNC, web log viewer, `adb connect` from outside, Appium/Espresso UI tests, building Android projects, Jenkins and cloud deployment guides, an HTTP **docker-android MCP server** (beta), Appium MCP, and an AI agent using a local LLM (Ollama, vLLM); Compose examples for MCP + agent.
- A sponsor-only Pro image adds newer Android versions (15–17), proxy and language settings, root, Selenium 4 integration, and an AI agent. The free image collects anonymous usage data; the custom license requires forks to remove or stop that collection.

### Apple Software License Agreement for macOS 27 (EA2005, 07/11/2026)
- Title: "For use on Apple-branded Systems". Section 2B(iii): except as otherwise provided in writing by Apple, you may run "up to two (2) additional copies or instances" of macOS in virtual operating system environments on each Apple-branded computer you own or control that already runs macOS, for software development, testing during development, macOS Server, or personal non-commercial use.
- Virtualized copies may not be used for service bureau, time-sharing, terminal sharing or relay services except under Section 3; and you may not run "any Apple operating system software, including iOS, iPadOS, watchOS or tvOS, in virtual operating system environments" except as permitted in 2B.
- Section 2D: the software is supported only on Apple-branded hardware.
- **Section 3, leasing for Permitted Developer Services:** you may lease macOS (with its hardware) for "continuous integration services, including but not limited to software development, building software from source, automated testing during software development"; each lease must be at least **24 consecutive hours**, the lessee must have sole and exclusive use of the software and hardware during the lease, and the lessor must give Apple advance notice through Apple Developer Relations.

### Tart
- "a virtualization toolset to build, run and manage macOS and Linux virtual machines (VMs) on Apple Silicon", using Apple's Virtualization.Framework; push and pull VMs to any OCI-compatible registry; Packer plugin; CI integrations.
- FAQ: limited by Virtualization.Framework; nested virtualization only on M3/M4 with macOS 15+ and only for Linux guests (so no Android KVM emulator inside a macOS guest on older chips).
- License FSL-1.1-ALv2 (Functional Source License, converting to Apache-2.0 later).

## Key quotes
1. "Docker Desktop on macOS and Windows is not supported for KVM acceleration." (android-emulator-container-scripts README)
2. "The default behaviour is to destroy the emulated device on container restart." (docker-android README)
3. "up to two (2) additional copies or instances of the Apple Software … within virtual operating system environments on each Apple-branded computer you own or control" (macOS 27 SLA, §2B(iii))
4. "each lease period must be for a minimum period of twenty-four (24) consecutive hours" (macOS 27 SLA, §3A(ii))

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief: "iOS limits" for containerised testing | Confirmed by the license: iOS simulators need macOS on Apple hardware; at most two macOS VMs per Mac; CI leases at least 24 hours to one customer | ✅ confirmed with primary source |

## Relevance to our framework
- **(a) Factory deployment per client size.** A client with mobile apps needs extra capacity classes: a **KVM-capable Linux host** for Android (bare metal or a VM with nested virtualization; not Docker Desktop), and a **Mac pool** for iOS (owned Macs, or a macOS CI provider that complies with the 24-hour lease rule). Neither fits a generic container cluster; model them as separate runner pools with labels.
- **(b) Agent sandboxes.** Android: an emulator container per run (with `/dev/kvm`) is feasible and disposable by default; persist `/home/androidusr` only if a test needs state. Boot is slow, so warm pools matter here more than elsewhere. iOS: a macOS VM (Tart, OCI-distributed images) per run, capped at two per Mac; agents cannot get a fresh iOS sandbox on Linux, so iOS jobs must queue for Mac capacity, and long idle waits should release the VM.
- **(c) Booting and testing client apps.** Give agents mobile control through MCP (docker-android MCP, Appium MCP), parallel to Playwright MCP for web (S-276); keep screenshots/recordings as review evidence. Treat iOS UI testing as a gated, scheduled step (shared, scarce capacity) rather than something every agent run does.
- **(d) Thin and vendor-neutral.** Google's scripts are Apache-2.0; docker-android's free tier carries telemetry and fork conditions, and newer Android versions are Pro-only, so prefer Google's images or our own built from them. For iOS, Apple's license is the hard constraint; any vendor (hosted Mac CI, device clouds) works within it, and Tart is source-available rather than open source.
