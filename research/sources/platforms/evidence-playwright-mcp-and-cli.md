# Playwright MCP (microsoft/playwright-mcp) and Playwright CLI (microsoft/playwright-cli)

> **Source record**
> - **ID:** S-157
> - **Author / org:** Microsoft (Playwright team)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** unknown (living README; read at playwright-mcp commit of 2026-11-18, package version 0.0.86; playwright-cli commit of 2026-11-24)
> - **URL:** https://github.com/microsoft/playwright-mcp (README.md read in full via shallow clone); also skimmed https://github.com/microsoft/playwright-cli (README.md, command list)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (playwright-mcp README); playwright-cli README skimmed for its comparison and evidence commands only
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes plus short quotes (both repositories are Apache-2.0)

## Summary
Playwright MCP is Microsoft's MCP server that lets an agent drive a real browser (Chromium, Firefox, WebKit, Edge) through Playwright. It acts on the page's accessibility tree ("snapshots") instead of pixels, so no vision model is needed, and it can also take screenshots, record videos with chapter cards and action callouts, record Playwright traces, save PDFs and run simple assertions. The README now steers *coding agents* towards the sibling **Playwright CLI + skills**, which it says is more token-efficient, and keeps MCP for long-running exploratory or self-healing loops. For our question it is the most common "browser runtime" an agent uses, and it already contains the primitives for evidence capture (screenshot, video, trace) as opt-in capabilities.

## Detailed notes

### Positioning: MCP vs CLI + skills
- The README opens with a comparison: coding agents "increasingly favor" CLI workflows exposed as skills, because CLI calls avoid loading large tool schemas and verbose accessibility trees into context.
- MCP "remains relevant" for loops that benefit from persistent browser state and rich page introspection: exploratory automation, self-healing tests, long-running autonomous workflows.
- Playwright CLI installs its own skills (`playwright-cli install --skills`, by default into `.claude/skills`, or `--skills=agents` for `.agents/skills`), or the agent can read `playwright-cli --help` without skills. Its demo prompt asks the agent to test a demo app and "take screenshots for all successful and failing scenarios". The CLI has the same evidence commands as MCP: `screenshot` (full page, element, hi-res), `tracing-start/stop`, `video-start` (size, fps, animated cursor), `video-chapter`, `video-show-actions`, plus a `show` dashboard with a live screencast of all running sessions.

### Key design choices
- Accessibility tree, not pixels: "Fast and lightweight", "LLM-friendly", "Deterministic tool application". Coordinate-based mouse tools exist only behind `--caps=vision`.
- Runs headed by default; `--headless` for servers; Docker image (headless Chromium only) for containerised use; HTTP transport (`--port`) for running the browser where a display exists and connecting from elsewhere.
- Profiles: persistent profile (default), `--isolated` in-memory profile per session (with `--storage-state` to preload cookies/local storage, e.g. a logged-in test user), or `--extension` to attach to the user's running Chrome/Edge.
- Device emulation (`--device "iPhone 15"`, `--mobile`), viewport size, geolocation/clipboard permissions, proxy, `--secrets` dotenv file, `--redact-url-params`, allowed/blocked origins (explicitly "not a security boundary"), `--init-script`/`--init-page` to prepare pages.
- `--codegen` (TypeScript default; Python, Java, C# or none): the server emits Playwright code for actions, which is how an exploratory session can be turned into a test.
- Security section: "Playwright MCP is **not** a security boundary."

### Evidence-capture tools (opt-in capability groups)
- Core: `browser_snapshot` (accessibility snapshot, preferred over screenshots for acting), `browser_take_screenshot` (viewport, full page or element; png/jpeg/webp; saved to the output dir as `page-{timestamp}` if no name), console messages, network requests.
- `--output-dir` collects auto-named files; `--save-session` saves the MCP session into it; `--output-max-size` evicts old files.
- `--caps=devtools`: `browser_start_tracing` / `browser_stop_tracing` (Playwright trace), `browser_start_video` / `browser_stop_video` (WebM, size, fps, optional animated cursor that paces actions), `browser_video_chapter` (full-screen chapter card with title/description), `browser_video_show_actions` (callout naming each action and highlighting the target element), `browser_highlight`, `browser_annotate` (a human draws annotations on the page; returns annotated screenshot plus ARIA snapshot), `browser_start_recording` / `browser_stop_recording` (record a human's demonstration as Playwright code), `browser_resume` (step through a paused test).
- `--caps=testing`: `browser_generate_locator`, `browser_verify_element_visible`, `browser_verify_list_visible`, `browser_verify_text_visible`, `browser_verify_value`.
- `--caps=pdf`: `browser_pdf_save`. Also opt-in groups for network mocking, storage and config.

## Key quotes
1. "This server enables LLMs to interact with web pages through structured accessibility snapshots, bypassing the need for screenshots or visually-tuned models." (intro)
2. "MCP remains relevant for specialized agentic loops that benefit from persistent state, rich introspection, and iterative reasoning over page structure, such as exploratory automation, self-healing tests, or long-running autonomous workflows" (Playwright MCP vs Playwright CLI)
3. "Add a chapter marker to the video recording. Shows a full-screen chapter card with blurred backdrop." (`browser_video_chapter`)
4. "Playwright MCP is **not** a security boundary." (Security)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Ephemeral environments run headless browser agents (Playwright) and capture UI screenshots and execution traces into PRs (S-054 §verification stage 3) | Playwright MCP/CLI provide screenshots, traces and annotated videos as files in an output directory; attaching them to a PR is not part of the tool and must be done by the harness | ⚠️ capability confirmed; PR attachment is the harness's job |
| PRs must attach "Playwright screenshots ... or brief screen recordings" (S-053, Factory PR rules) | The primitives exist (screenshot, WebM video with chapters and action callouts, trace) | ✅ technically feasible; the rule itself is our synthesis |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** the factory does not need to ship a browser harness. It can install Playwright CLI skills (or MCP) per project, explore a flow, and use `--codegen` or `browser_start_recording` to turn the exploration (or a human's demonstration) into checked-in Playwright code. `--storage-state` plus `--secrets` is the pattern for a seeded test login.
- **(b) Choosing the method per project:** the README itself gives a selection rule we can adopt: CLI + skill for routine verification inside coding runs (cheaper), MCP for long exploratory or self-healing sessions; `--device`/`--mobile` for mobile-web checks before reaching for a real emulator.
- **(c) Capturing and attaching evidence:** a ready-made evidence kit: an `--output-dir` per work item, video with `video_chapter` cards per acceptance criterion and `show_actions` callouts, trace for debugging, screenshots per scenario. The factory's job is the last mile: upload the output directory and link it from the PR or ticket.
