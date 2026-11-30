# F-009: Factory as code — Kubernetes-style envelope, data not templates, guardrails that only tighten, manifest plus lockfile

> **Finding** · **ID:** F-009 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q24 · **Sources:** S-190 to S-219 · **Feeds:** [ADR-0004 (proposed)](../../docs/adr/0004-factory-as-code.md), [spec](../../docs/factory-as-code/README.md)

## Conclusion
Agent factories and mature config systems converge on the same rules: one envelope for every object [S-200]; strict schemas with a single extension point [S-202, S-206, S-218]; **config as data, not templates** [S-204, S-205; templating pitfalls in S-193]; settings that override but **guardrails that only tighten** [S-198, S-199]; content kept in its own files and referenced explicitly [S-190, S-208, S-210]; and a **manifest plus generated lockfile** with content hashes, installed frozen in CI [S-211, S-214, S-215, S-207]. Warp's `factory.yaml` [S-190], Kagent's Kubernetes resources [S-197], Microsoft APM [S-198] and Docker's agent YAML [S-196] already apply these to agents.

## How we got to the spec
Opus research (30 sources) → draft v0 (8 kinds) → three independent Fable reviews (correctness, thinness, safety) → Fable consolidation to **4 kinds**, one reuse mechanism, guardrails from the protected branch, git-only packs. Drafts and reviews: [docs/factory-as-code/drafts/](../../docs/factory-as-code/drafts/).

## Changelog
- 2026-11-29: created.
