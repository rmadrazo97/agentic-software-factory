# Building verification loops in Claude Code with skills

> **Source record**
> - **ID:** S-150
> - **Author / org:** Delba de Oliveira (Claude Code team, Anthropic)
> - **Type:** article (folder: `articles/`)
> - **Date:** 2026-07-22
> - **URL:** https://claude.com/blog/building-verification-loops-in-claude-code-with-skills
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (page text checked directly; code samples not inspected line by line)
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes only (copyrighted)

## Summary
Anthropic's official guidance on turning recurring manual checks into **verification loops packaged as skills**. It lists the built-in loops (the `/verify` skill, toolchain errors, Code Review, GitHub Actions, spec validation against a Markdown spec, and grader rubrics in Managed Agents) and then shows how a team writes its own: write down the corrections you keep making, turn them into a `SKILL.md` (by hand or via the skill-creator plugin that interviews you), and decide where the check runs. The four placement patterns (standalone, embedded, chained, on every PR) are a simple model for how a factory composes project-specific gates.

## Detailed notes
- **What a loop is:** agentic coding cycles through gathering context, acting and verifying; a verification loop repeats checks (tests, linters, custom rules) and fixes failures before moving on. Packaging loops as skills makes them consistent.
- **Built-in loops:** `/verify` (build, run and observe the change in the app; see S-149); toolchain feedback, with a recommendation to list exact build and test commands in CLAUDE.md; Code Review (research preview, multi-agent PR review; fix by commenting `@claude`); GitHub Actions running Claude with a verification skill on every push/PR; spec validation (check each change against a Markdown spec in the repo and fix violations); rubrics in Claude Managed Agents (beta), where a separate grader agent checks outcomes and failures loop back.
- **Writing your own:** start from the manual follow-ups you repeat, in plain English; if unsure, ask Claude for best practices and edit them. Project-specific rules are the best candidates (example: reject migrations that drop columns without a backfill).
- **Make it a skill:** quickest path is the skill-creator plugin, which interviews the user; or hand-write `.claude/skills/<name>/SKILL.md`. Example `verify-log-hygiene`: error logs must include the request ID and must not include the request body; violations are fixed.
- **Where the check runs:** *standalone* (invoked deliberately, e.g. pre-commit security scan); *embedded* (appended to a producing skill, only for skills you can edit; example: eslint step appended to a component scaffolder); *chained* (one skill calls others; Anthropic's team chains `/code-review` (bugs), `/simplify` (cleans the diff), `/verify` (end-to-end behaviour) and a custom `/design` skill that checks against a DESIGN.md when UI was touched; a chain turns a suggestion into a contract ("/simplify always runs /verify"), and the human steps in only on escalation; chains raise token spend; a wrapper can add verification to a skill you can't edit); *on every PR* (run the chain in CI, but only once it is stable).
- **Closing procedure:** pick your most frequent manual follow-up, try `/verify` first, write the procedure, create the skill, test it on a new task, experiment with chaining.
- Not covered: how Claude discovers run/test commands, per-project-type methods, or evidence formats (those are in the skill texts, S-149). No metrics.

## Key quotes
1. "Verification is how agents check their work before responding."
2. "a verification loop is an iterative process where Claude checks and attempts to fix the work."
3. "The most common way to encode repetitive steps into a verification loop is to write it as a skill"
4. "chaining trades flexibility for automation." (Where the check runs, on when to skip chaining)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-015: team rules live in CLAUDE.md, REVIEW.md and verify/steward skills | Same layering; adds that build/test commands belong in CLAUDE.md and project checks become skills | ✅ confirmed |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** the "write down the corrections you repeat → skill" loop is how project-specific gates should grow after onboarding; the interview-driven skill-creator is a model for *human help* in writing them.
- **(b) Choosing the method:** less about method choice; more about *placement*. Use the four patterns as our gate composition model: per-skill embedded checks, a chained "done" sequence (review → simplify → verify), and promotion to every-PR CI only once a gate is stable (avoids flaky gates eroding trust).
- **(c) Evidence:** spec validation and grader rubrics imply evidence is checked against an artefact in the repo (spec or rubric); our gates should name that artefact in their result.
