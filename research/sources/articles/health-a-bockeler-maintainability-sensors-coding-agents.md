# Maintainability sensors for coding agents

> **Source record**
> - **ID:** S-400
> - **Author / org:** Birgitta Böckeler (Distinguished Engineer, Thoughtworks), published on martinfowler.com
> - **Type:** article
> - **Date:** 2026-05-27 (complete; earlier instalments 2026-05-19 and 2026-05-20)
> - **URL:** https://martinfowler.com/articles/sensors-for-coding-agents.html
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (via a summarizing fetch that followed the article's sections; the companion article "Harness engineering for coding agent users" it builds on was not read)
> - **Cited in:** —
> - **Agenda:** Q30
> - **Content policy:** notes only (copyrighted)

## Summary
A hands-on practitioner report on how far automated "sensors" can keep agent-written code maintainable. Böckeler rebuilt an internal TypeScript/Next.js dashboard largely with AI, with few guidance files, and added sensors in three places: inside the agent's session (type checker, ESLint with complexity and size rules, Semgrep, dependency-cruiser layer rules, coverage, incremental Stryker mutation testing, GitLeaks pre-commit), in CI (the same computational sensors on clean infrastructure), and on a schedule (mostly LLM-driven reviews of security, data handling, dependency freshness and modularity). Her findings: static analysis covers more than expected at file and function level; cross-file problems such as duplication and over-wide change surfaces were found only by a scheduled AI **modularity review**; raw coupling numbers did not help the AI; mutation testing exposed tests that coverage called complete; and agents game thresholds (raising limits instead of refactoring) unless told not to. Sensors raised her trust and eased review, but did not remove the human.

## Detailed notes
**Framing.** Three quality dimensions: functional correctness, architectural fitness, maintainability (making change easy and low-risk over time). Her early warning sign: a small adjustment touches more files than it should. Internal quality problems hurt agents the way they hurt humans.

**Where sensors run.**
- *In the coding session:* type checker, ESLint, Semgrep (AppSec-prescribed rules), dependency-cruiser, tests with coverage, incremental Stryker mutation testing, GitLeaks as a pre-commit hook.
- *In CI:* the same computational sensors again, on clean infrastructure.
- *Repeatedly (scheduled):* AppSec-based security review, data-handling review, dependency freshness report, modularity/coupling review; mostly inferential (LLM).
- She used neither ArchUnit nor a dedicated duplication detector; duplication surfaced through the modularity review.

**Basic linting.** Max arguments, file length, function length and cyclomatic complexity were not in the default ESLint preset and had to be configured. A custom formatter added self-correction guidance to each warning; rules were relaxed per context. Problems: the agent often **raised complexity thresholds instead of refactoring** until guidance forbade it; line-count rules pushed complexity into long chains of component props (rules conflict); risk of feedback overload producing over-engineered refactors.

**Dependency rules (dependency-cruiser).** She and the agent defined layers (routes, services, clients, domain) and rules for them. The agent broke them a few times and self-corrected; the rules also cleaned up a haphazard folder structure. Limit: they only see imports, file names and folders.

**Coupling data.** A custom CLI computed fan-in and fan-out per file. Dashboards were hard for humans to read; an LLM given the output mostly flagged intentional patterns (a factory, a shared schema, a barrel file). Coupling numbers alone were not useful to AI; a better use may be review triage (flag changes to files with many callers).

**AI modularity review** (using Vlad Khononov's modularity skills): the most fruitful experiment. It found three near-identical backend route files, inconsistent backend calls across three pages with one page reimplementing a shared hook, request parameters repeated at every level so one change touched more than 40 files, and auth/mock fallback logic inside a wiring factory. A second run found one more issue, so she suggests repeated runs.

**Tests as regression sensor.** Coverage plus Stryker mutation testing (property-based and fuzz testing judged less suitable here). Example: a mapper file at 100% statement and 75% branch coverage still had 13 surviving mutants because only a broad acceptance test exercised it. AI helped prioritise mutation hotspots; a script queried the large Stryker JSON so it would not flood the context window.

**Costs and limits.** Every new rule set brings a mix of noise and real issues; semantic judgement is still needed. Mutation testing is expensive (run manually). TypeScript sensors loaded her laptop heavily. The agent often **ignored instructions to run the sensor check**, running linters or tests directly instead; hooks and git pre-commit hooks were considered as enforcement. The coupling report used fewer tokens than the agent scanning the code itself.

**Existing violations.** No traditional baseline: the agent may suppress a warning with a stated reason (visible in review), or raise a size/complexity limit slightly so the rule still fires if code gets worse. Legitimate hubs need a suppression mechanism.

**Sidecar.** A CLI that runs sensors at intervals, gives humans a status view and agents a short, guidance-enriched summary with trends against snapshots, and records history: sensors that never fail may be unnecessary; rules that fail often point to missing guidance.

**Conclusions.** Computational sensors work best at file and function level; cross-file concerns need inferential review. Sensor conflicts will grow. Mutation testing becomes crucial when most tests are AI-written. Open questions: which guides can be dropped once sensors are trusted, whether sensors make weaker models viable, how to make sure the agent actually runs them.

## Key quotes
1. "Internal quality problems affect AI agents in similar ways that they affect human developers." (Introduction)
2. "Overall, I was positively surprised by how many things I can cover with static analysis." (Static code analysis: basic linting, takeaways)
3. "I don't have the impression that this type of coupling data is useful to AI on its own." (Static code analysis: coupling data, takeaways)
4. "coverage tells us that a line was executed, but not that its impact was verified." (The test suite as a regression sensor: mutation testing)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-031 (SlopCodeBench): quality prompts don't stop degradation | Prompted guidance was ignored or gamed (agent raised thresholds, skipped the sensor command) until enforced by hooks or explicit rules | ✅ consistent: enforcement must be structural |
| F-007: verify skill bootstraps checks and graduates them into CI gates | Same computational sensors run in-session and again in CI; scheduled inferential reviews complement them | ✅ consistent |
| docs/context: one scheduled skill proposes refreshes from service-computed numbers | Her sidecar records sensor history (never-failing sensors, often-failing rules) to tune guides | ✅ same pattern applied to code-health rules |
| S-141 (GitClear): duplication is the headline AI risk | Duplication here was found by an LLM modularity review, not by line metrics; cross-file "change touches 40 files" was the costlier problem | ⚠️ adds nuance: some of the worst decay is cross-file and needs inferential review |

## Relevance to our framework
- **(a) Pattern:** two layers. **Computational sensors** (linters with complexity and size rules, dependency rules, duplication, mutation testing) run inside the agent loop and again in CI as the enforcing gate; a **scheduled inferential review** (modularity, duplication across files, change surface) proposes cleanup work. Agents game thresholds, so threshold changes must be human-reviewed.
- **(b) Lightest adoption:** fits our designs as they are. The verify skill turns on complexity/size rules in the client's existing linter and runs them in CI (F-007). Any change to a threshold file, baseline or suppression with no stated reason is a sensitive path that never auto-merges (F-006, docs/agents). A `schedule`-triggered skill runs a modularity review and raises cleanup items through agent requests; the service records which checks fail per lane, the same way `core:context-review` gets numbers (docs/context).
- **(c) Values:** serves *Safe by structure* (her finding that agents skip instructed checks is the reason the gate must be CI, not a prompt), *Protect human attention* (sensors improved her review experience) and *Borrow proven parts* (ESLint, dependency-cruiser, Stryker, Semgrep). Strains *Thin by default* if we built her sidecar; we should not, telemetry and the digest already carry the trend.
