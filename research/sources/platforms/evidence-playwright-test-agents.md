# Playwright Test Agents: planner, generator and healer

> **Source record**
> - **ID:** S-158
> - **Author / org:** Microsoft (Playwright team)
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** introduced with Playwright 1.56 (per the embedded video title); the doc notes VS Code v1.105, released October 9, 2025, as a requirement. Page itself undated.
> - **URL:** https://playwright.dev/docs/test-agents (doc source read from https://raw.githubusercontent.com/microsoft/playwright/main/docs/src/test-agents-js.md)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (doc source; the three prompt screenshots and the intro video were not inspected)
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes plus short quotes (Playwright repository, including docs source, is Apache-2.0)

## Summary
Playwright ships three agent definitions, **planner**, **generator** and **healer**, that a coding agent (VS Code Copilot, Claude Code, Codex, OpenCode) installs into a project with `npx playwright init-agents --loop=<client>`. The planner explores the running app and writes a human-readable Markdown test plan into `specs/`; the generator turns the plan into Playwright test files in `tests/`, checking selectors and assertions live; the healer runs failing tests, inspects the current UI and patches the test or marks it skipped if it believes the feature is broken. All three bootstrap from a project-specific **seed test** that runs global setup, fixtures and hooks. This is a vendor-supplied example of exactly what Q23 asks for: the framework stays a thin set of agent definitions, and the project-specific test suite is generated, reviewed as Markdown and code, and maintained by agents.

## Detailed notes

### Setup
- `npx playwright init-agents --loop=vscode|claude|codex|opencode` writes agent definitions into the repo. Definitions are "collections of instructions and MCP tools" and should be regenerated whenever Playwright is updated, to pick up new tools and instructions.
- VS Code needs v1.105 or later for the agentic experience.

### Planner
- Input: a clear request ("Generate a plan for guest checkout"), a seed test, and optionally a PRD.
- It runs the seed test (global setup, project dependencies, fixtures, hooks) to get the app into a testable state, and uses the seed as the example for all generated tests.
- Output: a Markdown plan such as `specs/basic-operations.md`. The example plan has an application overview and numbered scenarios, each naming its seed file, with concrete steps and expected results.

### Generator
- Input: a plan from `specs/`.
- It performs the scenarios live, verifying selectors and assertions as it goes; Playwright provides generation hints and a catalog of assertions.
- Output: test files under `tests/`, aligned one-to-one with specs where feasible. Each generated file carries header comments linking it to its spec and seed (`// spec: specs/basic-operations.md`, `// seed: tests/seed.spec.ts`), and the steps of the plan appear as comments above the code. Generated tests "may include initial errors" for the healer.

### Healer
- Input: a failing test name.
- Loop: replay the failing steps, inspect the current UI for equivalent elements or flows, suggest a patch (locator update, wait adjustment, data fix), re-run "until it passes or until guardrails stop the loop".
- Output: a passing test, or a skipped test if it believes the functionality is broken.

### Artifacts and conventions
- `.github/` agent definitions; `specs/` human-readable plans; `tests/` generated tests; `tests/seed.spec.ts`; `playwright.config.ts`. The doc calls this a "simple, auditable structure".
- Specs include steps, expected outcomes and data; they can start from scratch or extend a seed test.
- Minor inconsistency in the doc: the "Example for Claude Code subagents" uses `--loop=vscode`, although `--loop=claude` is listed in Getting Started.

## Key quotes
1. "Using them sequentially will produce test coverage for your product." (Introduction)
2. "Planner will run this test to execute all the initialization necessary for your test including the global setup, project dependencies and all the necessary fixtures and hooks." (Planner)
3. "A passing test, or a skipped test if the healer believes that functionality is broken." (Healer, output)
4. "These definitions should be regenerated whenever Playwright is updated to pick up new tools and instructions." (Getting Started)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Ephemeral environments run Playwright "against user journey specs" (S-054, verification stage 3) | Playwright's own agents use Markdown specs in `specs/` that map one-to-one to generated tests | ✅ consistent (spec-to-test pattern exists in the vendor tooling) |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** the cleanest pattern found for "the factory builds the gate". Adopt the three-step split: plan in Markdown (human-reviewable), generate code against the live app, heal on failure. The **seed test** is the one project-specific harness a human (or onboarding agent) must get right; everything else is generated from it. Note the risk in the healer: it may "fix" a test to pass against broken behaviour or skip it, so a healer patch should be reviewed or at least diffed against the spec.
- **(b) Choosing the method per project:** the factory can install these definitions when it detects a web front end with Playwright (or adds Playwright), instead of shipping its own browser-test generator. Regenerating definitions on each Playwright upgrade is a maintenance step the factory should own.
- **(c) Capturing and attaching evidence:** the `specs/*.md` plan plus the generated test and its run report are themselves evidence a reviewer can read; pairing each plan scenario with a screenshot or video chapter (see S-157) would give "acceptance criterion → test → visual proof" traceability.
