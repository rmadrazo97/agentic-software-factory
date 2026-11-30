# jscpd: copy/paste detector for 220+ languages (README, "AI-Ready Integrations", Rust engine docs on baseline and health score)

> **Source record**
> - **ID:** S-398
> - **Author / org:** Andrey Kucherenko and contributors (`kucherenko/jscpd`)
> - **Type:** platform/repository
> - **Date:** v5 (Rust engine); repository last commit 2026-11-29
> - **URL:** https://github.com/kucherenko/jscpd (README.md, docs/ai-ready.md, docs/rust.md; docs site https://jscpd.dev)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (README, AI-ready doc, the baseline and health-score sections of docs/rust.md; the skills folder listed but individual SKILL.md files not read)
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (repository is MIT; full text would be allowed, notes are enough)

## Summary
jscpd is the de facto open-source duplication detector: about 10M npm downloads a month, bundled as the copy/paste check in GitHub Super Linter and MegaLinter and used by Codacy. Version 5 is a self-contained Rust binary that tokenizes 224 formats and finds exact, renamed (Type-2), near-miss (Type-3) and experimental semantic (Type-4, embedding-based) clones. The features that matter for an agent factory are the **clone baseline** (fail CI only on *new* clones, tolerate legacy ones), `--changed` (only the files a change touches), **boundaries** (a rule that logic such as money calculations may exist in only one module, failing on a copy even if rewritten), a 0 to 100 health score, and agent-facing outputs (a token-cheap `ai` reporter, an MCP server, agent skills). The README itself warns that gating on total duplication is why many teams switch the check off.

## Detailed notes
**Detection.**
- Language-aware tokenization per format, then a rolling Rabin-Karp hash over token sequences across files.
- Clone kinds: `exact`; `renamed` (`--ignore-identifiers`, `--ignore-literals`, `--ignore-annotations`, with consistent renaming required); `similar` near-miss clones (`--max-gap-lines`, `--similarity` on whole functions of 15+ languages via tree-sitter); experimental `--semantic` (embeds functions with a code model, local or via an API).
- `--compare a/ b/` pairs functions across two folders (port parity). `--skip-local` and `--skip-isolated` focus on cross-package or cross-team duplication in monorepos.
- **Boundaries:** rules in `.jscpd.json` keep code of a module, folder, file or method inside its boundary; a copy outside fails the run "whether someone copied it, edited the copy or wrote the logic again".

**Gating in CI.**
- GitHub Action (`kucherenko/jscpd@v5` with a `threshold`), SARIF upload to code scanning by default; Code Climate and OpenMetrics reporters for GitLab; pre-commit hooks; documented exit codes.
- **Baseline:** `--baseline .jscpd-baseline.json --update-baseline` records a content-hash fingerprint per accepted clone; `--fail-on-new-clones[=N]` fails only on clones not in the baseline, independent of `--threshold`; `--baseline-from-ref origin/main` does the same without a committed file.
- `--changed` reports clones of the files `git status` lists, matched against the whole project, marking new ones.
- **Recommended aggregator settings (README):** Super Linter and MegaLinter default to `threshold: 0`, which fails on any duplication including existing clones, "the most common reason projects end up setting `VALIDATE_JSCPD: false`". The README recommends `jscpd . --baseline-from-ref origin/main --fail-on-new-clones 0` instead.

**Beyond duplication.** `--dead-code` (unused files, exports, imports for JS/TS/Python via an import graph), `--complexity` and `--summary` (hotspot rankings), `--history` (duplication and health trend over the last 30 commits or a range), `--dashboard`.
- **Health score:** one 0 to 100 score from three shares of code lines (duplicated, dead, in files with complexity ≥ 50), each turned into a sub-score on a half-life curve `100 · 2^(−share/halfLife)` with half-lives of 8.5% duplication, 7.5% dead code and 50% in complex files, calibrated on 42 open-source projects so the median project scores 75 per dimension; small projects are mixed with a 2,000-line "typical project" prior. Prose, data and markup are excluded. `--health-input` adds coverage, test or security metrics.

**Agent integration ("AI-Ready").**
- `ai` reporter: compact clone locations plus a one-line summary, about 79% fewer tokens than the console reporter on the project's fixtures (≈1,100 vs ≈5,400 tokens).
- `--mcp`: an MCP server over stdio; an assistant can check a snippet against the codebase for all four clone types before writing it, list a file's clones, compare folders.
- `--lsp` language server; agent skills in the repo (`jscpd`, `dry-refactoring`, `codebase-refactoring`, `code-migration`, `compare-codebases`).

**Adoption evidence (README "Who uses jscpd").** Projects that run it in CI include JetBrains IntelliJ (Bazel-pinned, as a copy-paste test), AWS Toolkit for VS Code (every PR, keeps clones touching the diff), Microsoft MSTest (a workflow that has a model review the top findings), n8n, Prebid.js, a "duplication ratchet" that fails when duplication goes up, and baseline gates that fail CI on new clones. Elastic CLI uses a 5% threshold; another project 4%.

## Key quotes
1. "Clone baseline — gate CI on *new* duplication only." (README, Features)
2. "That is the most common reason projects end up setting `VALIDATE_JSCPD: false`." (README, Recommended aggregator settings)
3. "A copy of it in a place a rule keeps it out of fails the run, whether someone copied it, edited the copy or wrote the logic again" (README, Boundaries)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-141 (GitClear): "put a tripwire on duplicate blocks" (detail behind a form) | A free, widely used tool implements exactly that as a baseline gate on new clones, per PR | ✅ implementable with proven open source |
| S-031 (SlopCodeBench): agents rewrite existing code, duplication grows 96% | jscpd's renamed, near-miss and semantic modes target precisely "rewritten, not copied" duplication; plain exact matching would miss much of it | ✅ consistent; implies exact-only gates under-count agent duplication |
| F-006 implication 4: cleanup agents with code-health tripwires | jscpd provides the tripwire, a hotspot list, dead-code findings and a trend (`--history`) a cleanup skill can consume | ✅ supports |

## Relevance to our framework
- **(a) Pattern:** the **ratchet**: record today's clones as a baseline, fail only on new ones, and let the baseline shrink as cleanup lands; plus *boundaries* for business-critical logic that must exist once.
- **(b) Lightest adoption:** the onboarding/verify skill (F-007) adds one CI step to the client repo, `jscpd --changed --baseline-from-ref <base> --fail-on-new-clones 0` (no committed file needed), reporting as a required status. A scheduled maintenance item (the `schedule` trigger and `sre` lane in docs/agents) reads `--reporters ai --summary` and `--dead-code` output to propose consolidation PRs. The implementer may use the MCP check before writing a helper. Nothing is added to `core` except a default in the verify method skill.
- **(c) Values:** serves *Borrow proven parts* (MIT, 10M monthly downloads, already in Super Linter), *Safe by structure* (a CI exit code, not a prompt), *Protect human attention* (only new clones reach a person, as findings, not raw diffs). The semantic mode sends code to an embedding model; if enabled it falls under the client's `dataBoundaries`, so the default should be exact/renamed/near-miss only (*Safe by structure*, *The client owns it*).
