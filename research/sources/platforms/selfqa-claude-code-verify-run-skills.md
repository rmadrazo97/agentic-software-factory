# Claude Code bundled skills `/verify`, `/run` and `/run-skill-generator` (prompt texts as extracted by Piebald-AI/claude-code-system-prompts)

> **Source record**
> - **ID:** S-149
> - **Author / org:** Anthropic (skill texts, shipped inside Claude Code); extracted and versioned by Piebald LLC
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** skill texts tagged `ccVersion: 2.1.246` (read at Piebald commit `ac2b0db`, Claude Code 2.1.250); skill history traced from v2.1.87 to v2.1.263 in the repo's CHANGELOG; repo index current to Claude Code v2.1.331 (2026-11-23)
> - **URL:** https://github.com/Piebald-AI/claude-code-system-prompts — files read: `system-prompts/skill-verify-skill.md`, `skill-run-skill-generator.md` (both at commit `ac2b0db`), `skill-run-app.md`, `skill-run-skill-template.md`, `skill-run-browser-driven-web-app-example.md`, `skill-verify-cli-changes-example-for-verify-skill.md`, `system-prompt-frontend-browser-verification.md` (at `main`), plus `README.md` and `CHANGELOG.md`
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the files listed; 🟡 the Electron, TUI, server and library example files were not read; this is a third-party extraction, not Anthropic documentation
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes only (the Piebald repo is MIT-licensed, but the extracted strings are Anthropic's text, so we paraphrase)

## Summary
Claude Code shipped three cooperating skills that make the agent build its *own* project-specific verification harness. `/verify` checks a change by running the real app and observing it at its user-facing surface (CLI, socket, pixels, package boundary, CI run), explicitly refusing to treat tests or typechecks as evidence. When the repo has no recipe, it cold-starts from README, package.json and Makefile and then **persists the working recipe as `.claude/skills/verify/SKILL.md`**. `/run-skill-generator` goes further: it writes a `run-<unit>` skill plus a committed **driver script** (the harness), and is only "done" when the agent has launched the app, driven a real flow and looked at its own screenshot. `/run` picks a per-project-type method (CLI, server, TUI, Electron, browser, library) when no project skill exists. This is the clearest public design we found for "the factory builds its own QA gate per project".

## Detailed notes

### `/verify` (Verify skill, text at ccVersion 2.1.246)
- **Definition:** verification is runtime observation: build, run, drive to where the changed code executes, capture what you see. "Don't run tests. Don't typecheck": doing so only proves you can run CI. No "import-and-call" of internal functions either.
- **Find the change:** establish the full diff range (upstream, `origin/HEAD`, uncommitted, `gh pr diff`). The diff is ground truth; any description is a claim, and a mismatch is a finding.
- **Surface table (method selection):** CLI/TUI → terminal (type the command, capture the pane); server/API → socket (send request, capture response); GUI → pixels (drive under xvfb/Playwright, screenshot); library → public package boundary; prompt/agent config → run the agent; CI workflow → dispatch it and read the run. Internal functions are not a surface: follow the caller to one of these. No runtime surface (docs, types, tests-only) → verdict **SKIP**.
- **Get a handle (the self-built harness):** first look in `.claude/skills/` at the repo root *and* in each touched package directory (monorepos). A matching `verifier-*` skill is "the repo's evidence-capture protocol" (recording, screenshots, replay); a `run-*` skill gives build/launch primitives. If neither exists: cold start from README/package.json/Makefile, timebox about 15 minutes, and if stuck report BLOCKED with a filled-in `/run-skill-generator` prompt. If it worked, **write `.claude/skills/verify/SKILL.md`** at the right scope with the commands that worked, the flows worth driving and gotchas. An existing project verify skill is edited only when it steered the agent wrong or missed a needed step; no style rewrites.
- **Drive it:** smallest path that makes the changed code execute; read the plan back and reject it if it is all build/typecheck/test. End-to-end through the real interface ("If users click buttons, test by clicking buttons"). Destructive paths (delete, publish, send) are not driven live without a dry-run; say which path went unexercised.
- **Push on it:** at least one adversarial probe (🔍) per verification, chosen by change type (new flag, new route, error path, TUI, state/persistence, "wander").
- **Capture:** stdout, response bodies, screenshots, pane dumps; isolate shared state (tmux socket, ports, temp dirs).
- **Report:** fixed template: Verdict (PASS/FAIL/BLOCKED/SKIP), Claim, Method, Steps (each with evidence), one key screenshot or sample, Findings (friction and surprises, not just bugs). Evidence must reach the reader: on remote surfaces, send the screenshots/recordings as files instead of bare paths. "No partial pass"; "When in doubt, FAIL."
- **Evolution (CHANGELOG):** v2.1.87 replaced a "verification specialist" skill with `/verify`; v2.1.96 added SKIP; v2.1.109 added "check `.claude/skills/` first" and probes; v2.1.148 added the destructive-path guard and the pointer to a run skill; v2.1.167 required evidence to be delivered to the reader; v2.1.201 added bootstrapping of the project verify skill and end-to-end flows; v2.1.214 restricted when the project skill may be edited. v2.1.263 removed the Verify skill and Run skill generator from the extracted bundle (the changelog does not say why or where they went).

### `/run-skill-generator` (text at ccVersion 2.1.246)
- Output: `<unit>/.claude/skills/run-<unit-name>/SKILL.md` **plus a driver** (`driver.mjs`, `smoke.sh`…), or for web apps an inline `chromium-cli` script. "The driver is the deliverable"; SKILL.md is its man page. One skill per deployable unit, colocated in monorepos; ask the user if the unit boundary is unclear.
- **Definition of done:** (1) the agent launched the app in this container and interacted with it (a screenshot on disk for GUIs); (2) the harness is committed next to the skill; (3) SKILL.md documents the harness as the agent path; (4) every code block is a command run successfully in this session.
- **Discovery:** survey README, package.json, Dockerfile, Makefile, `.github/workflows/`, CONTRIBUTING; "CI configs are often more accurate than READMEs". Treat every doc claim as disprovable (e.g. "requires macOS" → try on Linux; feature gate → find and patch it locally, document the patch).
- **Cover the layer PRs touch:** look at recent merged PRs; if most touch internals, a direct-invocation path is the driver's main entry.
- Keep a NOTES.md of every error and fix, which becomes Gotchas/Troubleshooting. Finally verify the skill from a fresh shell, line by line. Red flags: no screenshot, no driver, skill reads like the README, "everything worked first try".
- **Graduation:** if the driver becomes useful to the project's own test suite, move it to `scripts/` or `e2e/`.

### `/run` (Run app skill) and the run skill template
- First probe for an existing project skill describing how to launch the app and follow it verbatim; if stale, offer to refresh via `/run-skill-generator`. Otherwise pick the pattern by project type: CLI (direct invocation, exit code), web server/API (background launch + `curl`), TUI (tmux `send-keys`/`capture-pane`), Electron/desktop (Playwright `_electron` REPL under xvfb), browser-driven (dev server + `chromium-cli`), library (smoke script at the package boundary). "Drive it, don't just launch it"; look at the screenshot.
- If the fallback needed installs/patches/a driver, recommend `/run-skill-generator` so the work is captured.
- The browser example: find the dev command from package.json/Makefile/README, poll the port instead of sleeping, script `chromium-cli` (`nav`, `wait-for`, `click`, `fill`, `screenshot`, `console --errors`).
- The template has sections Prerequisites (exact `apt-get` line), Setup, Build, **Run (agent path)** first, Run (human path), Test, Gotchas, Troubleshooting, and states where artifacts (screenshots, logs) land.
- A separate 86-token system-prompt fragment (ccVersion 2.1.161) tells Claude to start the dev server and use UI changes in a browser before reporting completion, and to say so explicitly if it cannot.
- Observation from this research session: a `run` skill with this description is still listed in the Claude Code session used to write this record (November 2026).

## Key quotes
1. "**Verification is runtime observation.**" (Verify skill, opening)
2. "Running them here proves you can run CI — not that the change works." (Verify skill, on tests)
3. "**persist what you learned**: create `.claude/skills/verify/SKILL.md`" (Verify skill, Get a handle)
4. "the driver is the deliverable." (Run skill generator)
5. "CI configs are often more accurate than READMEs." (Run skill generator, Discover)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-015: the verify skill describes how to start and exercise the app and screenshot it | Confirmed, and the built-in `/verify` itself writes that project skill after a successful cold start | ✅ confirmed (extends S-015) |
| S-013: Devin writes and maintains its own testing skills | Claude Code encodes the same pattern in a bundled skill (bootstrap, then edit only when wrong) | ✅ consistent (different vendor) |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** adopt the bootstrap rule directly: the first verification on a project cold-starts from README/CI config, and on success writes `verify` and `run-<unit>` skills plus a committed driver; later runs reuse them and edit only on failure. Definition of done = launched, driven, screenshot seen, every command re-run from a fresh shell.
- **(b) Choosing the method:** the "surface" table (terminal, socket, pixels, package boundary, agent, CI run) is a ready-made method selector keyed on where the diff reaches users, with SKIP for changes that have none and a destructive-path guard.
- **(c) Evidence:** a fixed report (verdict, claim, method, steps with evidence, one key screenshot, findings, ≥1 probe) and the rule that evidence must be delivered as files to the reader, not as local paths. This fits the "close work with evidence attached" requirement.
- Caution: the skill deliberately excludes tests from verification; our factory still needs CI tests as a separate gate (Q22 lanes).
