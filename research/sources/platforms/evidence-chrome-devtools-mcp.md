# Chrome DevTools for agents (chrome-devtools-mcp)

> **Source record**
> - **ID:** S-159
> - **Author / org:** Google, Chrome DevTools team (ChromeDevTools/chrome-devtools-mcp)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** unknown (living README; read at commit of 2026-11-27, package version 1.14.0)
> - **URL:** https://github.com/ChromeDevTools/chrome-devtools-mcp (README.md, docs/design-principles.md, docs/tool-reference.md evidence and emulation sections, docs/debugging-android.md read via shallow clone)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for README and design principles; 🟡 tool reference read only for input, emulation, performance, debugging (screenshot, screencast, Lighthouse) sections; memory and extension tools only listed
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes plus short quotes (Apache-2.0)

## Summary
Chrome DevTools for agents gives a coding agent control of a live Chrome through Puppeteer, exposed both as an MCP server and as a `chrome-devtools` CLI, plus a set of bundled skills (accessibility debugging, LCP optimisation, memory leaks, cookies). Compared with Playwright MCP (S-157) its strength is *diagnosis*: performance traces with extracted insights, Lighthouse audits, network and console inspection with source-mapped stack traces, heap snapshots, network mocks, and emulation of CPU/network throttling, colour scheme and device viewports. It also records screencasts (MP4) and screenshots. Its published design principles, especially "Reference over Value" for heavy assets, are directly reusable for how a factory handles evidence.

## Detailed notes

### What it is
- MCP server and CLI over the same tools; skills installable as a plugin for Claude Code, Codex, Copilot/VS Code and Gemini CLI, or copied manually into the agent's skills directory.
- Officially supports Google Chrome and Chrome for Testing only.
- Recommended by the README as the base for products that want an integrated "browser subagent"; it points to Gemini CLI's browser agent as the reference implementation.
- Experimental: driving Chrome on a real Android device over `adb forward` and a WebSocket endpoint.

### Tool groups (from the tool reference)
- Input automation (click, fill, fill_form, drag, upload_file, press_key, dialogs), navigation (pages, wait_for).
- Emulation: `emulate` sets colour scheme, CPU throttling, network conditions (Offline to Fast 4G), geolocation, user agent, forced colours, reduced motion, viewport with mobile/touch/landscape flags; `resize_page`.
- Performance: `performance_start_trace` / `performance_stop_trace`, `performance_analyze_insight` (for example LCP breakdown).
- Network: list/get network requests; network mocks.
- Debugging: `evaluate_script`, console messages with optional stack traces, CSS styles, `set_logpoints`, `lighthouse_audit` (accessibility, SEO, best practices, "agentic browsing"; full reports saved to disk; performance excluded), `take_snapshot` (a11y tree, preferred over screenshots), `take_screenshot` (page or element, png/jpeg/webp, full page, optional file path), `screencast_start` / `screencast_stop` (MP4 video of the page).
- Memory: heap snapshot capture, comparison and analysis.

### Design principles (docs/design-principles.md)
- Agent-agnostic (standards like MCP), token-optimised ("LCP was 3.2s" beats 50k lines of JSON; files hold large data), small deterministic blocks rather than "magic buttons", self-healing actionable errors, output readable by both machines and humans, progressive complexity.
- "Reference over Value": heavy assets (screenshots, traces, videos) are returned as a file path or resource URI, not as raw data, with a possible exception for clients that display images inline.

### Data and privacy notes
- Usage statistics are collected by Google by default (opt out with `--no-usage-statistics`; disabled automatically when `CI` is set).
- Performance tools may send trace URLs to the CrUX API for field data (`--no-performance-crux` disables).
- The server exposes the whole browser's content to the MCP client.

## Key quotes
1. "Reference over Value: for heavy assets (screenshots, traces, videos), return a file path or resource URI, never the raw data stream." (Design principles)
2. "Token-Optimized: Return semantic summaries." (Design principles)
3. "Starts recording a screencast (video) of the target page." (`screencast_start`)
4. "Collection is disabled if `CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS` or `CI` env variables are set." (Usage statistics)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — (no existing claim about Chrome DevTools MCP) | — | — |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** for non-functional gates (performance budgets, accessibility, console-error-free pages), the factory does not need its own tooling: it can generate a project skill that runs `lighthouse_audit` and a performance trace on the changed pages and compares to a stored baseline.
- **(b) Choosing the method per project:** a simple rule: Playwright (S-157) for functional flows and cross-browser; Chrome DevTools for "why is it slow / broken / inaccessible" checks and for emulating poor networks, dark mode and reduced motion. The CLI form makes it scriptable inside CI as well as in an agent loop.
- **(c) Capturing and attaching evidence:** adopt "Reference over Value" as a factory rule: evidence lives as files (MP4 screencast, screenshot, Lighthouse report, trace) in an evidence folder, and the agent's context and the PR carry paths/links plus a one-line semantic summary ("LCP 3.2s → 1.9s"). Disable vendor telemetry in factory runs (`CI` set, or the opt-out flags).
