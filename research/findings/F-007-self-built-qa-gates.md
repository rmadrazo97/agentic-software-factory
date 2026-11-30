# F-007: Self-built QA gates — the factory writes each project's tests and evidence; the framework only ships the method

> **Finding** · **ID:** F-007 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q23 (and closes Q3, who writes acceptance tests) · **Sources:** S-149 to S-164 · **Ideas:** I-022 to I-024 · **Feeds:** Phase 3, 4, 5

## Conclusion
The framework ships **no test tools**, only a method in skills. For each project the factory: **(1) bootstraps** verification from the codebase (README, CI config, existing tests), then **saves it as a project verify skill** and updates it only when it breaks; **(2) writes a validation contract before code**, where each check names its tool (browser, emulator, VM, CI) and the evidence to capture, and a human approves it with the plan; **(3) explores a flow live, then freezes it** into a fixed test that becomes a CI gate; **(4) attaches evidence from executed runs** (screenshots, video, traces) to the PR and the requester's channel. The tools already exist and connect through MCP.

## Evidence
- **Bootstrap, then persist:** after a first successful cold start, Claude Code's `/verify` saves a project verify skill and a driver script, picks the method from a "surface" table and reports PASS/FAIL/BLOCKED/SKIP with evidence [S-149]. Repeated corrections become skills that run on every PR [S-150]. Devin opens a PR updating its project testing skill after each test [S-162]. Cursor's scheduled "Cloud Doctor" agent fixes misleading skills using traces [S-155].
- **Contract before code:** Factory's Missions write the validation contract first, with a tool and evidence per assertion, checked by black-box validators [S-151]. Kiro turns requirements into properties and generated tests linked back to each requirement [S-152].
- **Explore, then freeze:** the agent proves a flow once on a device, then writes a deterministic test that runs in CI without an agent [S-160]; Playwright's planner/generator/healer agents turn a Markdown spec into tests and repair failures [S-158]. Meta generates throwaway tests only for risky diffs [S-153].
- **Runtimes exist:** browsers (Playwright MCP and CLI with video and traces [S-157]; Chrome DevTools MCP [S-159]), mobile (simulators, emulators, real devices, device farms with MP4 recording [S-160]), VMs (Cursor gives each agent a VM and attaches video, screenshots and logs [S-161]; Copilot's ephemeral runner [S-163]), CI (Jenkins MCP server: trigger builds, read only failing tests [S-164]).
- **Evidence rules:** record after CI is green; large files go to an evidence folder, the agent gets a path and a one-line summary [S-159, S-162]. Build evidence only from executed commands; Willison caught agents faking a demo file [S-154]. Make harnesses agent-friendly: short output, grep-able errors, comparison with a known-good tool [S-156].

## Implications
1. **Framework content = skills, not tools:** a "how to verify" method skill, a test-method chooser, and evidence rules. Everything project-specific is generated and committed in the client repo.
2. **Q3 is answered:** the factory drafts the validation contract, a human approves it, and a separate validator (not the implementer) checks it. Paired eval cases (I-001) fit here.
3. **Verify skills are code:** they're reviewed and versioned in the repo, and can graduate into fixed CI gates.
4. **Evidence feeds the reviewer brief** (F-006, I-021).
5. **Advisory necessity check** (I-025): the verify method tries removing parts of the change and reruns the tests, but only reports what looks unneeded. It runs in shadow mode first and never deletes code by itself, because small clients' test suites are often thin.

## Changelog
- 2026-11-29: created from the Q23 research batch.
