# Architecture fitness functions as tests: "Fitness function-driven development" (Thoughtworks) + ArchUnit (README, user guide "Freezing Arch Rules") + dependency-cruiser (README, CLI `--baseline` / `--ignore-known`, metrics)

> **Source record**
> - **ID:** S-399
> - **Author / org:** Paula Paul and Rosemary Wang (Thoughtworks); TNG Technology Consulting (`TNG/ArchUnit`); Sander Verweij (`sverweij/dependency-cruiser`)
> - **Type:** platform/repository (+ article)
> - **Date:** Thoughtworks article 2019-01-11; ArchUnit 1.5.1 (repo last commit 2026-11-29); dependency-cruiser repo last commit 2026-11-25 (`--baseline` recommended since 18.3.0)
> - **URL:** https://www.thoughtworks.com/insights/articles/fitness-function-driven-development + https://github.com/TNG/ArchUnit (README.md, docs/userguide/008_The_Library_API.adoc; user guide https://www.archunit.org) + https://github.com/sverweij/dependency-cruiser (README.md, doc/cli.md)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: Thoughtworks article read via a summarizing fetch (definition, examples, adoption advice); ArchUnit README and the "Freezing Arch Rules" section read in full, rest of the user guide not read; dependency-cruiser README and the baseline, known-violations and metrics sections of doc/cli.md read in full. The book *Building Evolutionary Architectures* itself was not read
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (Thoughtworks article copyrighted; ArchUnit Apache 2.0; dependency-cruiser MIT)

## Summary
"Fitness functions" (from *Building Evolutionary Architectures*) turn architectural goals into automated checks that run in the delivery pipeline as gates. For code structure, the two proven open-source implementations are ArchUnit (Java/JVM bytecode: layers, slices, package dependencies, cycles, written as unit tests) and dependency-cruiser (JS/TS: forbidden/allowed dependency rules, cycles, orphans, missing packages, coupling metrics). Both solve the same practical problem the same way: in a grown codebase, a new rule has hundreds of violations, so both **freeze** the current violations in a committed file and fail only on new ones, and both shrink that file automatically as violations are fixed. This is the structural complement to duplication and complexity gates: it catches an agent wiring code across a boundary, which line-level metrics cannot see.

## Detailed notes
**Thoughtworks, "Fitness function-driven development" (2019).**
- Definition: fitness functions describe how close an architecture is to an architectural aim; an evolutionary architecture supports guided, incremental change across multiple dimensions.
- Examples span code quality (coverage above 90%, a maintainability rating), resiliency, observability, performance, compliance (no PII in logs), security (approved libraries only, no known CVEs, no plaintext secrets) and operability (runbook, README, alerts).
- Fitness functions are written as automated tests and run in delivery pipelines as gatekeepers; an initial check can verify that pipelines have the required stages and gates. Advice: gather the top five or six attributes from each stakeholder group, group them into themes and trade-offs, draft them in a testing framework, review them regularly.

**ArchUnit.**
- "A free, simple and extensible library for checking the architecture of your Java code": dependencies between packages and classes, layers and slices, cyclic dependencies; works by importing compiled bytecode into a Java model; rules are written with a fluent API and run in any Java unit-test framework (so they run wherever tests run, including CI).
- **Freezing Arch Rules:** when rules are introduced in grown projects there are often hundreds or thousands of violations; `FreezingArchRule.freeze(rule)` records all existing violations in a `ViolationStore` (plain text files by default, meant to be committed to version control), reports only new violations on later runs, ignores line-number shifts, and automatically reduces the stored violations when they are fixed, preventing regression.

**dependency-cruiser.**
- Validates JS/TS (and CoffeeScript, LiveScript) dependencies against your rules and reports violations in text for builds or as graphs. `--init` generates a `.dependency-cruiser.js` with sensible defaults: circular dependencies, dependencies missing from `package.json`, orphans, production code relying on dev or optional dependencies. Rules are `forbidden` (or allowed) `from`/`to` path patterns with a severity. The tool checks itself in its own build.
- **Baseline:** `--baseline` writes or updates `.dependency-cruiser-known-violations.json` and prints new / same / stale counts; `--baseline-mode shrink-only` only removes existing violations and never adds new ones; `--ignore-known` lowers known violations to `ignore` and reports how many were ignored. Severity changes don't remove baseline entries.
- **Metrics reporter:** per module and folder: afferent (Ca) and efferent (Ce) coupling and instability, i.e. the classic package-stability metrics.

## Key quotes
1. "Fitness functions describe how close an architecture is to achieving an architectural aim." (Thoughtworks article)
2. "When rules are introduced in grown projects, there are often hundreds or even thousands of violations, way too many to fix immediately." (ArchUnit user guide, Freezing Arch Rules)
3. "If violations are fixed, `FreezingArchRule` will automatically reduce the known stored violations to prevent any regression." (ArchUnit user guide, Freezing Arch Rules)
4. "\"shrink-only\": makes --baseline only _remove_ existing violations, and not add any new ones." (dependency-cruiser doc/cli.md, `--baseline-mode`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-141 (GitClear): new code is "less and less woven into the existing codebase" (falling connectivity) | Dependency rules and coupling metrics can enforce *where* new code may depend, not whether it reuses; they guard boundaries, not reuse | ⚠️ partial: fitness functions catch boundary violations, not isolation/reinvention |
| F-007: verify skills can graduate into fixed CI gates | Fitness functions are exactly that: rules written as tests, run as pipeline gates | ✅ consistent |
| docs/agents: no architect agent in `core`; a client that wants one writes it locally | Architecture rules can live as tests in the client repo without any agent | ✅ supports keeping architecture in checks, not in a role |

## Relevance to our framework
- **(a) Pattern:** *architecture as frozen tests*: the client's layer and boundary rules live in its repo as tests (ArchUnit) or config (dependency-cruiser), existing violations are frozen, only new ones fail, and the frozen list can only shrink.
- **(b) Lightest adoption:** at onboarding, the factory proposes (by PR, human-merged) a starter rule file in the client's own stack tool with the current violations frozen, and the verify skill runs it in CI as a required status. Decisions in `context/decisions/` (docs/context) that state a boundary can name the rule that enforces it. A scheduled cleanup item may only remove entries from the frozen list (shrink-only), never add.
- **(c) Values:** serves *Safe by structure* and *Autonomy inside bounds* (a fixed check, merged by a human, bounds where agents may wire code), *Borrow proven parts* (Apache/MIT tools in the client's ecosystem) and *The client owns it* (rules in the client's repo). Language-specific tools strain *Seams, not vendors* only mildly: the factory names the capability ("dependency rules with a frozen baseline") and onboarding picks the tool for the stack.
