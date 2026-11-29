# I-022: Bootstrap verification, then save it as a skill

> **Idea** · **ID:** I-022 · **Status:** adopted · **Date:** 2026-11-29
> **Origin:** [S-149](../sources/platforms/selfqa-claude-code-verify-run-skills.md), [S-162](../sources/platforms/evidence-devin-testing-and-video-recordings.md), [S-155](../sources/articles/selfqa-cursor-cloud-agent-environment-cloud-doctor.md) · **Related:** [F-007](../findings/F-007-self-built-qa-gates.md), Q23

## The idea
The first time the factory verifies a project, it works out how to start and test it from the codebase. Once it works, it commits a project verify skill and driver script, and only updates them when they break.

## Why it matters
The factory builds its own QA gates per project without us shipping test tools.

## Verdict
Adopted 2026-11-29: the `verify-<app>` skill (F-007, onboarding).
