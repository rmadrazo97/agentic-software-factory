# Devin docs: "Testing & Video Recordings" and "Computer Use"

> **Source record**
> - **ID:** S-162
> - **Author / org:** Cognition (Devin documentation)
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** unknown (docs undated, current as retrieved)
> - **URL:** https://docs.devin.ai/work-with-devin/testing-and-recordings ; https://docs.devin.ai/work-with-devin/computer-use (both read as Markdown: append `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both pages); linked Skills, environment configuration, Outposts and browser-auth pages not read; the Cognition blog post on testing found in search was not read
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes only (copyrighted)

## Summary
Devin's docs describe a structured **testing mode** after a PR is created: set up the environment, write a minimal test plan grounded in the diff, wait for CI to be green and review comments addressed, then execute the plan on a full desktop while screen-recording, annotating key moments, and send the processed video to the user (web app or Slack). Recordings are meant to be a short sanity check of the single most important end-to-end flow, not a replacement for the test suite. After testing, Devin proposes a **testing skill** (a PR to `.agents/skills/`) capturing setup steps and how to verify the app, so each session's learning makes later testing faster. This is a direct, documented instance of "the agent builds its own project-specific QA harness with human help" plus "visual evidence attached when closing work". It is the product-side counterpart of Walden Yan's talk (S-013) and of Devin's platform record (S-039).

## Detailed notes

### Testing workflow (Testing & Video Recordings)
- Trigger: a **Test the app** button after PR creation; or "Pre-approve testing" in settings to test without asking; or a natural-language request at any time.
- **Phase 1, Setup:** read the PR and codebase; check for relevant skills under `.agents/skills/` and follow them; log into services; check which environments (staging, dev, local) exist and are reachable; ask for missing secrets up front and save them as secrets for future sessions.
- **Phase 2, Test planning:** identify the single most important end-to-end flow; write concrete, unambiguous steps; ground the plan in code by tracing the frontend to the exact UI path; add more flows only for a genuinely critical edge case; send the plan to the user before executing so they can correct it.
- **Phase 3, Recording and execution:** only after CI is green and review comments are addressed. Start full-screen recording; add text annotations at key moments ("Testing login flow", "Feature confirmed working"); execute in the browser; stop; the video is processed (slow-down around annotations, auto-zoom on clicks, idle time compressed) and attached to a message.
- Scope statement: recordings are a "quick sanity check" with one primary flow; exhaustive coverage belongs in existing test suites and CI.
- **Skill suggestions:** after testing, Devin writes down what it tried and what worked (setup, environment configuration, how to start the app) and proposes creating or updating a Skill via PR. Example skill `test-before-pr`: install deps, start Postgres via docker-compose, run migrations, start dev server and wait for the ready line; read the diff to find changed pages, open each, check console errors/layout/broken links, screenshot each at 1280px and 375px widths; run lint and tests; include screenshots in the PR description.
- Good vs vague instructions: "Test the checkout flow ... verify the order confirmation page shows the correct total" vs "Test everything".
- Troubleshooting: recording failures (app crash, processing timeout) can be retried; recordings are stored on Devin's machine; login walls are handled via secrets, the Interactive Browser for manual auth, or environment configuration.

### Computer Use
- Full desktop (not only a browser): web apps in Chrome, desktop apps (Electron, Java Swing, GTK/Qt; WPF/WinForms on Windows sessions; Mac apps and the **iOS Simulator** on macOS sessions), TUIs. Screen is 1024×768.
- Loop: screenshot → identify elements → act → wait and observe → repeat.
- Used after PR creation (testing workflow), on request, or autonomously when a task needs UI interaction.
- On customer-managed Outposts: Linux needs a running X display (`DISPLAY`, e.g. Xvfb); macOS needs Screen Recording and Accessibility permissions; capabilities degrade gracefully with actionable errors; screen recording needs `ffmpeg`.
- **Scripted browser use:** Devin's Chrome exposes CDP on port 29229; Playwright scripts can attach with `connect_over_cdp` to perform logins (SSO/OAuth) or inject localStorage state, and such scripts can live in `.agents/skills/` using secrets as environment variables, so every session starts authenticated.

## Key quotes
1. "The goal is a short recording that a code reviewer watches and immediately thinks "yep, it works" — then merges the PR." (Testing, How It Works)
2. "If you need more exhaustive coverage, use your existing test suites and CI rather than visual recording." (Video Recording Details)
3. "Over time, this means Devin gets better at testing your project — each session's learnings build on the last." (Skill Suggestions)
4. "Identifies the **single most important end-to-end flow** that proves the feature works" (Phase 2)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| "As demonstrated by Cognition (Devin) ... PRs must attach concrete visual artifacts: Playwright screenshots ... or brief screen recordings" (S-053) | Devin's video is attached to a **message** in the session (web app or Slack), not described as attached to the PR; testing is done with Computer Use (screenshot loop), with Playwright only as an optional CDP scripting aid. The example skill does tell Devin to include screenshots in the PR description. | ⚠️ differs (channel is the session/Slack; Playwright not the main mechanism) |
| Cognition: self-maintained test skills (S-013) | Confirmed in product docs: Devin proposes a testing skill PR after each testing session | ✅ confirmed |
| Slack-first video evidence (S-013) | Videos viewable in the Devin web app or Slack | ✅ confirmed |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** adopt the **test-then-propose-skill** loop: after each verification the agent writes a PR that updates a project testing skill (setup, start command, readiness signal, login script, what to check). The skill is reviewed by a human like code and becomes the project's QA harness over time. Store login/state-injection scripts alongside it.
- **(b) Choosing the method per project:** Devin's split is a good default policy: deterministic suites and CI for coverage; one recorded end-to-end flow for reviewer confidence; full desktop or iOS Simulator (macOS) when the product is not a web app. Sending the test plan to the human *before* executing is a cheap human-in-the-loop step for higher-risk changes.
- **(c) Capturing and attaching evidence:** record only after CI is green; annotate the video with labels per acceptance step; post-process (zoom, compress idle time) so review takes seconds; deliver where the requester is (Slack, ticket) and keep the raw file retrievable. Our evidence spec should name *both* the PR and the request channel as destinations.
