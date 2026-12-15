# The Open Factory Spec (OFS) in ASF

The factory is moving its definition format to the **Open Factory Spec v0.1**, so the control repo's `.factory/` is a standard OFS tree. This page says what OFS is, which version we use, and how ASF reads it. The full design and work plan is [plan-ofs.md](../poc/plan-ofs.md). The decision is [draft decision 95](../decisions/drafts/ofs.md).

## What OFS is

- An open, declarative format for describing a software factory: workers, a blueprint of stages, skills, automations (triggers), runners and webhooks.
- Upstream: [`warpdotdev/open-factory-spec`](https://github.com/warpdotdev/open-factory-spec). The normative sources are `SPEC.md` and `schemas/*.schema.json`.
- License: **MIT**. We vendor the schemas, `SPEC.md` and `LICENSE` verbatim.

## The pin

| What | Value |
|---|---|
| Spec version | `schemaVersion: "0.1"` |
| Upstream commit | `a2e08ab586c0c962b19a74cec89781c8bd6f88fa` (2026-12-10) |
| Schemas | `automation`, `benchmark-suite`, `benchmark-task`, `common`, `factory`, `runner`, `scorer`, `webhook`, `worker` (`.schema.json`) |
| Vendored at | `core/packages/ofs/vendor/ofs-a2e08ab/` with a SHA-256 `CHECKSUMS` file checked by a test (WP1) |

Moving the pin is an ordinary PR that re-vendors the files and updates the checksums.

## How ASF uses it

- **Tree layout.** `.factory/` in the control repo is the OFS root: `factory.yaml`, `workers/`, `stages/`, `skills/`, `automations/`, `runners/` and `webhooks/`. `.factory/**` stays human-merged only.
- **Profile 1.** ASF reads OFS through the **ASF profile**, a *restricting* profile. Every tree ASF accepts is valid OFS 0.1, and ASF may refuse or narrow anything OFS allows. The OFS core fields are an upper bound on what a run gets: secrets, egress, skills and repositories.
- **`x-asf`.** ASF-only settings live under the `x-asf` extension key, moved verbatim from the legacy kinds. Profile 1 refuses every other `x-` key.
- **Fixed blueprint.** The pipeline stays the factory's deterministic one. The blueprint describes it, and each transition's `when` is a key from the closed `asf:` list. No model chooses a transition.
- **Everything as code.** Every setting that changes behaviour is a committed file. The host keeps only bindings, typed secret bindings and a few trust anchors.
- **Packs** become vendored OFS fragments, pinned by lock v2 and re-verified upstream at apply.

## Two validators

| Command | Checks |
|---|---|
| `factory validate --ofs-only <dir>` | Pure OFS 0.1 (schemas, the spec's invariants and resolution). Works on any OFS tree. |
| `factory validate` | OFS 0.1 plus ASF profile 1 (the profile table, `x-asf` schemas, the fixed blueprint, guardrails). |

> **Re-check when #210 merges.** Until then `factory validate` reads only legacy trees.

## Examples and release

- [Factory as code](../factory-as-code/README.md) is the full guide to the ASF profile.
- `docs/factory-as-code/examples` holds four trees: `hello-world` and `startup` are valid; `multi-app`
  and `pack` show what profile 1 and a pack may not do.
- [Release R1](../releases/r1-v0.9.0.md) is the dual-read release, with the packs at `v0.9.0`.

## Not covered

- **Running on Warp.** Warp's runtime reads only `v1alpha1` and rejects `x-` keys, so it cannot load ASF trees. We build no importer or exporter.
- **Refused in profile 1:**
  - scorers and benchmarks;
  - per-worker model, harness and runner overrides;
  - MCP servers;
  - GitHub, Slack, Linear and Jira automation triggers.

  They are listed as follow-ups in decision 95.
