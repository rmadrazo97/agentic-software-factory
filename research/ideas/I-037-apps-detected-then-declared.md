# I-037: Apps graph: detect, then declare only what's missed

> **Idea** · **ID:** I-037 · **Status:** candidate (revised) · **Date:** 2026-11-29
> **Origin:** [S-240](../sources/platforms/stackagn-cloud-native-buildpacks-detection-and-project-descriptor.md), [S-241](../sources/platforms/stackagn-railpack-providers-build-plan-and-detection.md), [S-226](../sources/platforms/brown-github-copilot-modernization-plugin.md), [S-236](../sources/platforms/multi-repo-and-west-polyrepo-workspace-manifests.md) · **Related:** [F-010](../findings/F-010-onboarding-and-multi-app.md), Q2

## The idea
An `apps` map in `factory.yaml` lists repos and paths; stack, environment, tasks and dependencies are detected and only overridden where detection is wrong. The client's own devcontainer and task files are reused.

## Why it matters
Stack-agnostic with almost no config, and one factory can hold many apps.

## Verdict
Revised by the Fable review: App keeps only repo, path and environment; tasks and contracts move to AGENTS.md, verify skills and CI checks. Still pending your verdict.
