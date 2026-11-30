# Review B — simplicity and thinness

> Reviewer B of 3, 2026-11-29. Reviews `v0.md`. Angle: cut.

## Verdict
**Not thin yet.** v0 describes a package manager, a registry, a policy engine and a Kubernetes-style API machine. The goals need far less: **3 kinds, 1 reuse mechanism, git-only packs, 2 CLI verbs.** The schema, the lockfile, tighten-only policy and "manifests are data" are right and stay.

## Cuts and merges

1. **Blocker — delete `Intake`.** F-008 says intake is "three skills, no framework code". `when: "trivial and low risk"` is prose a schema can't check: it is a prompt stored in YAML. Routes, question caps and risk flags move into the `triage` skill's `SKILL.md`. Change: remove the kind and `intake.yaml`; the lane names the skill (see 3).

2. **Blocker — delete `Door`.** Doors are thin clients of one API with the same actions (ADR-0003); their settings (OAuth, Slack workspace) are deployment config of the service, not a definition of the factory. Change: remove the kind and `doors/`.

3. **Major — merge `Runner` and `Lane` into `factory.yaml`.** Each is under ten lines and a factory has two or three. Separate files buy only cross-file reference checks. Map key is the name.

4. **Blocker — one reuse mechanism: `extends`. Delete overlays and typed parameters.** Two merge systems plus three precedence levels is Kustomize. No finding asks for per-environment factories. Replace rule 3 with: *"Reuse: install a pack, then `extends: <pack>:<name>` on an Agent. Merge rule: each field set locally replaces the pack's field whole (lists are not merged); a non-empty body replaces the pack's body. One level only: a preset cannot itself extend. Otherwise copy the file."* Rule 4 becomes: *"Local replaces pack. Policy only tightens; missing data fails closed."*

5. **Blocker — git-only packs, no `Pack` kind, no ranges, no registry, no signing.** A pack is a git repo with the same layout (`agents/`, `skills/`, `policies/`). Name = repo, version = tag, publish = `git tag`. Packs cannot depend on packs, so there is no resolver. The lock stores the commit SHA, which already gives immutability and integrity. Delete rule 8 and §6's `pack.yaml`, `exports`, `dependencies`, OCI, `signer`, `registry.asf.dev`.

6. **Major — delete validation layer 3 (org policy bundle)** and CEL. A deny/warn engine with counted exceptions is a product; `Policy` already is the org rule. Replace §7 with: *"(1) JSON Schema per kind, unknown keys are errors. (2) `factory validate` checks that every reference resolves (agent, runner, skill, pack, policy) in plain code."* Defer SchemaStore; `$schema` points at a raw file in our repo.

7. **Major — CLI: two verbs.** Keep `factory validate` and `factory install` (`--frozen` in CI, `--update` rewrites the lock). Cut `init` (a template repo), `diff` (`git diff`), `apply` (merging to the default branch *is* apply; the service reads that commit and keeps the last valid one), `update` (Renovate or a skill opens the PR), `migrate` (nothing to migrate until v1beta1), `pack publish` (`git tag`).

8. **Major — shrink the envelope.** Drop `metadata.labels`, `annotations`, `x-` keys (nothing selects on them; unknown keys are simply errors), and `owner` (CODEOWNERS is the one source; delete rule 10). The name is the file name or map key, so `metadata` and the `spec` wrapper go. Files are `apiVersion`, `kind`, then fields. This also keeps Agent frontmatter close to Claude Code subagents.

9. **Minor — shrink `Policy`.** Drop `promotion` (shadow-mode scoring is service state and method, F-006; defer to v1beta1). Keep `permissionLevels`, `areas`, `shippingLanes`. Multiple policy files combine strictest-wins; a pack policy can never be loosened locally.

10. **Minor — rule 6 becomes one line:** *"`v1alpha1` may break between releases; the tool refuses unknown `apiVersion`s. Deprecation policy and `migrate` arrive with v1beta1."*

11. **Minor — references.** Bare name = local, `<pack>:<name>` = pack. Drop `local:`. `tools` are names the harness resolves; the framework never defines MCP servers.

## Resulting v1alpha1

```
.factory/
  factory.yaml   factory.lock
  agents/<name>.md      # frontmatter + prompt
  policies/<name>.yaml
  skills/<name>/SKILL.md
```

```yaml
apiVersion: asf.dev/v1alpha1
kind: Factory
name: acme-web
packs:
  core: { git: https://github.com/asf-packs/core, ref: v1.2.3 }
policies: [core:baseline, acme]
runners:
  default:
    harness: { type: opencode, version: "1.8.x" }
    model: coding-mid
    sandbox: { type: container, egress: package-mirrors-only }
    limits: { maxTurns: 40, maxBudgetUsd: 6, timeoutMinutes: 30 }
lanes:
  development: { on: [backlog], agent: implementer, intake: core:triage }
  maintenance: { on: [alert, ci-failure, dependency-update], agent: sre, maxOpenPRs: 5 }
  human-hours: { on: [session] }
```

```markdown
---
apiVersion: asf.dev/v1alpha1
kind: Agent
extends: core:implementer
runner: default
skills: [core:verify, checkout-flow]
tools: [github, playwright]
---
You implement approved specs. Keep diffs small.
```

```yaml
# factory.lock (generated)
lockVersion: 1
packs:
  core: { git: https://github.com/asf-packs/core, ref: v1.2.3, commit: 4b1e0a7… }
```

`selfApprove` and `questionsTo` are gone from lanes: "autonomous lanes never approve their own gates" (F-003) is an invariant of the service, not a setting anyone may flip.

## Answers to §9
- **Eight kinds too many?** Yes. Three: `Factory`, `Agent`, `Policy`. `Door` goes nowhere (deleted). `Intake` is not a Lane field; it is a skill the lane names.
- **`extends` vs overlays?** `extends` only, one level, replace-whole-field.
- **Agent format?** `.md` with frontmatter. One file, prompt reviewed next to its settings, matches the tools people already use.
- **OCI?** No. Git-only; revisit only when a client cannot reach git.

## Platform smells to keep out
A hosted registry, signing, a version resolver, a rules engine, a patch engine, an `apply` loop with computed `status`. If v1alpha1 needs more than a schema file, a reference checker and a `git clone` at a pinned SHA, it is too big.
