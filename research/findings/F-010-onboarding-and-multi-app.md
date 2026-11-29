# F-010: Onboarding and multiple apps — detect, score readiness, bootstrap context as drafts, one onboarding PR; apps as a graph with shared, layered context

> **Finding** · **ID:** F-010 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q2 · **Sources:** S-220 to S-246 · **Ideas:** I-035 to I-039 · **Feeds:** [onboarding design draft](../../docs/onboarding/README.md), factory-as-code spec

## Conclusion
Top tools onboard existing code the same way: **detect** the stack with fixed detectors and let a small committed file correct them [S-240, S-241, S-242]; **score readiness** per repo and app before trusting agents [S-220, S-224]; **generate context deterministically, then curate it** [S-221, S-222, S-223, S-225]; and **verify** that each app and the whole system build and boot [S-233]. For several apps, they **derive an app graph and declare only what scanning misses** [S-226, S-232, S-236], treat a cross-app change as **one work item with linked PRs in a safe order** [S-229, S-232, S-235], and keep **shared context layered and loaded on demand** [S-230, S-231, S-234]. Large migrations use **fixed pipelines with model edits**, throttled to review capacity [S-227, S-228]. All of it fits our spec as skills plus an `apps` map in the `Factory` kind; no stack-specific code.

## Changelog
- 2026-11-29: design finalized after three Fable reviews and history research (S-247 to S-252): App has 3 fields (repo, path, environment); readiness gate proposed by `core:onboard` and merged by a human into `Policy`; privacy guardrails (`dataBoundaries`, model ceilings, cross-app readers); agents write nothing under `.factory/`; history step corrected (hotspots = change frequency × low health; many minor contributors is the defect risk; pseudonyms only). Cut: tasks/provides/consumes, lock apps, merge-order engine. See [final design](../../docs/onboarding/README.md).
- 2026-11-29: created from the Q2 research batch.
