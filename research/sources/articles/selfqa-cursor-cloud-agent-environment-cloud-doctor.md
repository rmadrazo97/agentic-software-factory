# How we set up our cloud agent environment

> **Source record**
> - **ID:** S-155
> - **Author / org:** Mathew Hogan and Arvind Saripalli, Cursor (Anysphere)
> - **Type:** article (company engineering blog, "research") (folder: `articles/`)
> - **Date:** 2026-07-30
> - **URL:** https://cursor.com/blog/cloud-agent-environment (also read for context: https://cursor.com/docs/cloud-agent/setup)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text read (the PR-share chart and the embedded demo video were not inspected); setup docs read via a summarising fetch
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes only (copyrighted)

## Summary
Cursor describes what it took for its own cloud agents to test their changes in Cursor's monorepo, and concludes that "the development environment is a product in its own right, only one whose users are agents". Skills documenting build commands helped "only on the margins", because the commands themselves were full of footguns. What worked was a single agent-facing CLI (`anydev`) with `--help` menus and a supervisor for long-running builds, plus computer use and a `recordScreen` tool so agents could test end to end and post recorded demos on PRs and in Slack. A **self-healing loop** keeps it working: agents inspect their own environment through Cursor Cloud MCP, and a scheduled "Cloud Doctor" automation reads other agents' traces, finds misleading skills and slow verification paths, and opens fixes. Cursor reports cloud agents went from about 1 in 10 merged monorepo PRs in December to more than half.

## Detailed notes
- **Goal:** give cloud agents computers so they can test their changes; step one was making them good at testing in Cursor's own codebase. Three requirements: cloud must match local development; the repo must be legible enough to run and test "without tribal knowledge"; the environment must stay healthy as code changes.
- **Matching cloud to local:** developers use Macs, agents use Linux VMs, so dev utilities and setup scripts were made OS-agnostic and dependencies baked into a Cursor-defined Dockerfile (starting image). Security work enabled safe secret injection: egress restrictions, scoped and proxied git access, secret scanning in commits and messages, and redaction of secrets from tool results.
- **A simpler interface for agents:** even on working VMs, agents were bad at running the code because of many build commands, flags and scripts. Skills for building/running parts of the system helped only marginally. Cursor built `anydev`: one CLI that starts all services, routes common utility scripts, has layered `--help` menus, and runs a supervisor that monitors and restarts long-running builds, "removing that responsibility from the model entirely". Skills then document how to use `anydev`.
- **Evidence:** with computer use, `recordScreen` and a working environment, agents test end to end, "prove the correctness of their work to the user", and share recorded demos in Slack (bug fixes) or on PRs. For many tasks engineers merge and deploy without checking out the branch.
- **Self-healing environment:** Cursor Cloud MCP (chosen for dynamically discoverable tools) lets agents inspect their own environment: setup failures, egress policy, changed secrets. **Cloud Doctor** runs periodically, separates transient from salient errors, does root-cause analysis and can open fix PRs "with high confidence".
- **Improving agent experience:** Cloud Doctor agents also read traces of other agents to see where they took "long or contrived routes to verify their changes": wrong skill, avoidable VM issues, systematically slow workflows. They then fix the skill, simplify the path or change the environment.
- **Readiness questions** for customers: do agents have the same tools and data as a developer; can they find skills that describe how developers actually work; can they test and verify core workflows?
- **Numbers (Cursor's own):** about one in ten monorepo PRs merged from cloud agents in December; "more than half" at time of writing.
- **Setup docs (context):** agent-driven setup installs dependencies, verifies the environment and creates the first Build while the user watches; manual setup uses a Dockerfile referenced from `.cursor/environment.json` with idempotent `install`, a `start` command and `terminals` (tmux) for services; cloud-specific setup and testing instructions can go in `AGENTS.md`. Agent-side environment tooling is covered in S-161.

## Key quotes
1. "the development environment is a product in its own right, only one whose users are agents." (intro)
2. "Skills can document the right commands, but those commands themselves were convoluted and filled with footguns." (A simpler interface for agents)
3. "Even with a healthy environment, agents sometimes take long or contrived routes to verify their changes." (Improving agent experience)
4. "Today, they write more than half." (intro, on share of merged PRs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-161 / S-038: Cursor cloud agents produce video/screenshot artifacts on PRs | Confirmed from the internal side: `recordScreen` demos posted on PRs and in Slack | ✅ confirmed |
| S-161: more than 30% of merged PRs from cloud agents (Feb 2026) | By July 2026 Cursor reports "more than half" of monorepo merged PRs | ⚠️ newer figure (different date) |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** when the project's run/test commands are messy, a skill alone is not enough. The factory should build (and commit, with human review) a **single agent-facing entry point** for the project (start all services, run tests, with `--help` and supervision of long-running processes), then write skills on top of it. Plus a scheduled "doctor" that mines verification traces to fix misleading skills and slow paths: the factory maintains its own QA harness from evidence.
- **(b) Choosing the method:** Cursor's readiness questions (same tools as a developer? discoverable skills? can agents verify core workflows?) are a usable onboarding check that decides which methods are even possible on a project (e.g. no computer use without a Debian/Ubuntu image).
- **(c) Evidence:** recorded screen demos attached to the PR or bug thread are what let engineers merge without checking out the branch; our close/fix step should attach the recording where the human already looks (PR, ticket, chat thread).
