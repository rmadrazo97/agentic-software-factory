# Mobile MCP (mobile-next/mobile-mcp) and the "From Mobile MCP to CI" guide (Mobilewright)

> **Source record**
> - **ID:** S-160
> - **Author / org:** Mobile Next (mobile-next/mobile-mcp)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** unknown (living README; read at commit of 2026-11-24; ROADMAP lists items shipped through 2026-10-18)
> - **URL:** https://github.com/mobile-next/mobile-mcp (README.md, ROADMAP.md, docs/mobilewright-ci.md, skills/mobile-automation/SKILL.md, and the screen-recording tool in src/server.ts read via shallow clone)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the files listed; Mobilewright's own site (mobilewright.dev) and Mobile Next Cloud docs not read; the end of the CI guide's workflow YAML was not read
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes plus short quotes (Apache-2.0)

## Summary
Mobile MCP is an MCP server (plus a Claude Code plugin and a `mobile-automation` skill) that lets an agent drive iOS simulators, Android emulators and real devices through one platform-agnostic tool set: list devices, install/launch apps, read the native accessibility tree, tap/swipe/type, save screenshots, record the screen to MP4, read device logs and crash reports. It can also reserve real devices from the vendor's cloud fleet. Its CI guide makes an important methodological point for Q23: an agent session is exploration, not a test; once the flow works, the agent should write it down as a deterministic **Mobilewright** test that runs in GitHub Actions on every PR without an agent or tokens.

## Detailed notes

### Runtime and targets
- Targets: iOS Simulator (Xcode, booted simulator), iOS real device (USB, trusted), Android emulator (Android SDK, `adb`), Android real device (USB debugging).
- Accessibility-first: acts on the native accessibility tree with stable `@ref` element ids; falls back to screenshots and coordinates only when needed (games, canvas UIs).
- Roadmap shows it replaced WebDriverAgent with its own "Device Kit" on iOS simulator and devices and embeds the Android agent in the binary so nothing is installed on the device; a background daemon keeps device connections warm.
- Transport: stdio by default; `--listen` serves stateless Streamable HTTP, with optional bearer token (`MOBILEMCP_AUTH`), which suits a shared device host.
- Cloud: `mobile_login_to_cloud_provider`, `mobile_list_remote_devices`, `mobile_allocate_remote_device`, `mobile_release_remote_device` for real devices from Mobile Next Cloud.
- Telemetry via PostHog and Scarf, on by default; `MOBILEMCP_DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` disables it.

### Evidence and diagnostics tools
- `mobile_save_screenshot` (to file), `mobile_take_screenshot` (for the model, optional clip region).
- `mobile_start_screen_recording` / `mobile_stop_screen_recording`: MP4 only, optional output path and time limit; one recording per device at a time (the code returns an actionable error otherwise).
- `mobile_get_device_logs` (logcat / iOS unified log, optionally to file), `mobile_list_crashes`, `mobile_get_crash`.
- App lifecycle for clean runs: `mobile_install_app` (.apk/.ipa/.app/.zip), `mobile_clear_app_data`, `mobile_launch_app` with locale, launch args and env vars.

### Skill (skills/mobile-automation/SKILL.md)
- Workflow: pick one device and use it for every call; prefer the element list over screenshots; act; "verify after every action" by re-listing elements before the next step; wait and re-check during animations.
- Use `mobile_save_screenshot` when the user wants an image file and the recording tools for videos; use the crash tools when the app dies.

### From agent session to CI (docs/mobilewright-ci.md)
1. Install Mobile MCP; boot a simulator/emulator or plug in a device.
2. Ask the agent to perform the flow in plain words (it can download and install the right build itself). "This is the time to fix the flow" before any test code exists.
3. In the same session, ask it to write what it did as a Mobilewright test using role/text locators, not coordinates, ending with an assertion. The agent already knows the labels it tapped.
4. Run locally with an HTML report.
5. In GitHub Actions, switch the driver to remote real devices when an API key is present, so the same config works locally and in CI; runs on every PR.
- Ongoing loop: keep using the MCP to explore new flows and debug failing tests; ask the agent to update the test when the app changes.

## Key quotes
1. "An agent session is not a test, though: it costs tokens on every run and the agent can take a different path each time." (docs/mobilewright-ci.md)
2. "From now on this flow runs in seconds, without an agent and without tokens." (docs/mobilewright-ci.md, step 4)
3. "Verify after every action." (skills/mobile-automation/SKILL.md)
4. "the same tools work across iOS and Android — simulators, emulators, and real devices." (README, Main Features)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — (no existing claim about mobile test runtimes) | — | — |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** adopt the "explore, then freeze" pattern: the agent first proves the flow interactively on a device, then writes a deterministic test from the locators it used, and that test (not the agent) becomes the CI gate. This keeps token cost and nondeterminism out of the repeated gate.
- **(b) Choosing the method per project:** for native apps the factory can choose between local simulator/emulator (cheap, per-PR in a macOS or Linux runner), and a cloud device fleet (real hardware, scale) via one config switch. Web-only mobile checks can stay with browser device emulation (S-157, S-159).
- **(c) Capturing and attaching evidence:** per-device MP4 screen recording plus device logs and crash reports give a full evidence bundle for mobile fixes; the HTML test report from the frozen test is the repeatable evidence on later PRs. Turn off vendor telemetry in factory runs.
