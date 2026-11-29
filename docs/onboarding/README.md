# Onboarding Existing Codebases and Multiple Apps — Design Draft v0

> Status: **draft for review** · 2026-11-29 · Evidence: [F-010](../../research/findings/F-010-onboarding-and-multi-app.md) · Extends: [factory-as-code spec](../factory-as-code/README.md) (ADR-0004, proposed)

## In one paragraph
The factory onboards any codebase, of any stack and size, with **skills plus fixed detectors**, not stack-specific code. It **detects** each app's stack, **reads the commit history** to learn how the team works and where risk lives, environment, tasks and dependencies; **declares only what detection misses** in `factory.yaml` under a new `apps` map; **scores readiness** per app, and that score gates which lanes may run; **bootstraps context** as drafts that an owner certifies; and does all of it in **one onboarding PR** that a human merges before anything else runs. One factory can hold many apps. A change that touches several apps is **one work item** with linked PRs, merged in a safe order and checked against the contracts between apps.

## 1. The onboarding flow (all skills)
| Step | What happens | Output | Sources |
|---|---|---|---|
| **1. Detect** | Fixed detectors find languages, package managers, build/test/run commands, CI, the dev environment, generated/vendored code, and the app graph from manifests | Draft `apps` entries | S-240, S-241, S-242, S-239 |
| **2. Score readiness** | Per app: build, tests, docs, CI health, security. Levels 1–5; gaps become fix PRs | Readiness report | S-220, S-224 |
| **2b. Analyse history** | Read the commit and PR history: how work is done (commit and PR conventions, change size, review habits, tests written with code), where risk lives (hotspots = churn × complexity, files that always change together, reverts), and who knows what (ownership, bus factor) | History report; draft conventions skill; risk map | user request, research pending (S-247+) |
| **3. Bootstrap context** | Repo map, `AGENTS.md` drafts per app and area, system map, glossary; marked **draft** | Context files | S-221, S-222, S-223, S-225 |
| **4. Verify** | Build and test each app; boot the whole system once (smoke check); save verify skills (F-007) | Verify skills, evidence | S-233, S-149 |
| **5. Onboarding PR** | One PR per repo with detected facts, readiness and context drafts. **Nothing else runs until a human merges it** | Merged `.factory/` | S-242 |

## 1b. What history analysis feeds
The history report is input, not just a document:
- **Keep the good practices:** observed conventions (commit style, PR size, branch flow, test habits) become a **project conventions skill** that agents follow, drafted for an owner to certify (I-034).
- **Fix the bad ones:** problems (huge PRs, no tests with changes, frequent reverts, hotspots) become **readiness gaps** and proposed fix PRs, never silent changes.
- **Risk map → policy:** hotspots, coupled files and single-owner areas become suggested `Policy.areas` with stricter merge tiers (F-006), and coupled files are reviewed together.
- **Ownership → routing:** who changes what suggests reviewers and assignees (F-003), alongside `CODEOWNERS`.
- **Baseline for value:** lead time, change size and revert rate at onboarding are the "before" numbers for proving value later (Q15).

Lanes are then enabled by readiness level, for example: level ≥2 for human hours and Propose-level requests, ≥3 for autonomous maintenance, ≥4 for autonomous development with auto-merge.

## 2. Declaring apps (proposed addition to the `Factory` kind)
`apps` is a map, like `runners` and `lanes`. Every field is optional except `repo`; anything left out is **detected**, and `factory explain` shows what was detected and where it came from.

```yaml
spec:
  apps:
    web:
      repo: https://github.com/acme/web          # or "." for this repo
      path: apps/web                              # subfolder in a monorepo
      environment: .devcontainer/devcontainer.json  # client's own file; detected if omitted
      tasks: { build: "//web:build", test: "//web:test", run: "//web:dev" }
      consumes: [api]                             # contracts it depends on
    api:
      repo: https://github.com/acme/api
      provides: { openapi: openapi.yaml }         # the contract other apps consume
      tasks: { test: "make test" }
    mobile:
      repo: https://github.com/acme/mobile
      consumes: [api]
```

Rules:
- **Use the client's own files** for environments (`devcontainer.json`) and tasks; no factory-specific build schema [S-238, S-239].
- **Detected, then corrected:** a declared field overrides detection; nothing is invented [S-240, S-241].
- **Single repo:** `.factory/` lives in the app repo. **Several repos:** `.factory/` lives in a small **factory control repo** that lists them; `factory.lock` pins the repos' onboarding commits like a frozen manifest [S-236].
- **Read across, write per repo:** agents may read sibling apps; every write is one branch and one PR per repo [S-234, S-230].

## 3. Changes that span apps
- **One work item, one plan, one agent per repo, linked PRs, one CI view** [S-232, S-229].
- **Safe order:** consumers of a contract merge before the provider changes it; enforced by a fixed check, not by an agent [S-232].
- **Contract checks before deploy:** consumer-driven contracts (Pact's `can-i-deploy`) or OpenAPI diffs added to `Policy.mergeTiers.*.require` [S-235].
- **Canary first:** large fleet changes go to one app first, then in paused stages [S-229].

## 4. Context that grows: one system, three layers
| Layer | What | Who writes it | Lives in |
|---|---|---|---|
| **Generated facts** | Repo map, symbol index, app graph, detected stack | Detectors and indexers, refreshed by the maintenance lane | `.factory/context/generated/` (never hand-edited) |
| **Curated knowledge** | `AGENTS.md` per app and area, architecture notes, glossary, decisions | Agents draft, owners certify (draft → certified, I-034) | App repos and `.factory/context/` |
| **Living specs and lessons** | Delta specs (F-008), run lessons with usage counters (I-027) | The factory, from usage | App repos (specs), `.factory/context/lessons/` |

- Context is **loaded on demand per app**, never all at once [S-230, S-231].
- All doors and agents reach it through one MCP tool set (search, get, cite), so engineers' own agents and factory agents read the same context (ADR-0003).
- **Code intelligence is layered and installed as packs:** tree-sitter repo map everywhere → LSP symbol tools where the language supports it → SCIP indexes for cross-repo references [S-243, S-244, S-245].
- **Data context** for client databases is an optional pack (I-033, S-246).

## 5. Large and legacy codebases
- **Fixed pipelines, model edits:** deterministic targeting of files, the model edits, validation errors are fed back for retries, and throughput is throttled to review capacity [S-228, S-227].
- **Sample, tune, sweep:** run a change on a sample, tune the skill, then sweep the rest [S-227].
- **Make the code readable first:** fix docs and tests before autonomous work [S-231].

## 6. Open questions
- Readiness level thresholds per lane: defaults above, or per client?
- Does the factory control repo also hold shared context for all apps, or does each app repo keep its own with the control repo only indexing?
- Which code-intelligence pack is the default (Serena, a SCIP indexer, or a plain repo map)?
