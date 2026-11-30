# ADR-0004: Factory as code

- **Status:** Accepted (2026-11-29)
- **Date:** 2026-11-29
- **Note (2026-11-29):** aligned with the values audit: built-in defaults are a floor that only a local policy moves; packs can be mirrored by the client; `harness.type` is a registered name; door actions such as `factory ask` are service actions (ADR-0003), not among the three verbs. See the spec.
- **Spec:** [docs/factory-as-code/README.md](../factory-as-code/README.md) · **Evidence:** [F-009](../../research/findings/F-009-factory-as-code.md)

## Context
We want the whole factory defined in versioned files, like Kubernetes or Docker Compose define infrastructure: reviewable, installable from packs, pinned, validated, and still thin (ADR-0003).

## Decision
1. The factory is defined in a `.factory/` folder of YAML and Markdown files using a Kubernetes-style envelope (`apiVersion`, `kind`, `metadata`, `spec`), API group placeholder `asf.dev/v1alpha1`.
2. **Four kinds:** `Factory` (root: packs, runners, lanes), `Agent` (Markdown prompt with frontmatter), `Policy` (guardrails), `Pack` (publishable bundle). Processes stay in skills (Agent Skills `SKILL.md`), not in kinds.
3. **One reuse mechanism:** `extends` on agents, one level deep. No templating, no overlays.
4. **Settings request, guardrails bound:** `Policy` ceilings cap tools, egress, budgets and open PRs; values above a ceiling fail validation. Guardrails are read from the protected branch, never from the PR that changes them. `.factory/**`, `.github/**` and `CODEOWNERS` are always human-reviewed.
5. **Git-only packs in v1alpha1:** tag in `factory.yaml`, commit and content hash in the generated `factory.lock`, source allowlist in `Policy`. Signing and registries are deferred.
6. **Three CLI verbs:** `validate`, `install`, `explain`. Merging to the protected branch is the apply step.

## Consequences
- A newcomer can start with one file (examples/hello-world).
- The spec is reviewed and safe by default: nothing auto-merges unless a policy allows it.
- Accepted as written, with MCP pins, signing and deeper `extends` deferred: see the [decision log](../decisions/README.md).
