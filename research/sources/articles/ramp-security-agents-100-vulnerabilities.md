# We proactively fixed ~100 security issues in 6 days with 0 humans

> **Source record**
> - **ID:** S-022
> - **Author / org:** Eli Block, Ramp Security Engineering (Ramp Builders blog)
> - **Type:** article
> - **Date:** 2026-02-20 (per page metadata)
> - **URL:** https://builders.ramp.com/post/100-vulnerabilities-patched-with-0-humans (a JS-rendered page; the text was extracted from the site's published JS bundle)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (architecture diagram not viewed)
> - **Cited in:** landscape/02 §2 ("100+ security vulnerabilities in a single pass, including critical IDOR flaws"); landscape/06 ("bulk security remediation"); landscape/01 (Ramp "automatic vulnerability remediation")
> - **Content policy:** notes only (copyrighted). The post publishes sample prompts; they are summarised here, not reproduced.
> - **Companion record:** `ramp-inspect-background-agent.md`

## Summary
In a one-week experiment that started with a four-hour hackathon, Ramp Security Engineering ran a pipeline of home-grown agents. The pipeline found, validated and fixed "nearly 100" latent security issues in Ramp's backend, with no human involved until PR review. Earlier pentests, bug bounty, static analysis and trials of 10+ code-scanning vendors had not found these issues. Some were high severity, and all were patched within a week of discovery. The pipeline has four roles: specialised **detector** agents (one skill per vulnerability class), adversarial **manager/judge** agents that critique findings, a **validator** that writes a failing integration test, and a **fixer** that does TDD against that test and opens a PR. The fixer was an early version of Ramp Inspect.

## Detailed notes
- **Why build this.**
  - Tooling-based security programs follow Find → Validate → Fix → Confirm. Steps 2–4 are labour-intensive and involve hand-offs between teams.
  - Low-impact findings waste time and erode trust in the security team.
  - Agents reduce validation, fixing and confirmation to token cost, so a much broader set of findings becomes worth acting on.
- **Why not buy.**
  - Ramp trialled 10+ vendors and found their products "largely undifferentiated". Lab offerings are named: OpenAI Aardvark, Anthropic's Security Review, Google CodeMender.
  - In-house teams have the advantage of *context*, the same argument made for Inspect versus public coding agents.
- **Core patterns:**
  1. Specialised detectors, each an "expert" in one vulnerability class.
  2. Adversarial managers ("judges") that iterate with a detector before reporting.
  3. Integration tests for validation and confirmation.
- **Detector–manager pattern.**
  - A coordinator agent with one skill per targeted vulnerability category launches detectors in parallel.
  - Narrow detectors with focused context give much higher-signal findings than generic prompts.
  - Detector skills combine a class definition, the steps a human analyst would take, typical impact, and real examples from Ramp's codebase.
  - The post shows a sample **IDOR detector**: tenant-scoping checks, vulnerable versus secure patterns, and a structured output format.
- **Managers.**
  - Adversarial reviewers with general checklists plus class-specific ones. Examples: reject unexploitable "best practice" findings, reject timing attacks, reject findings about other endpoints, require a suggested fix. IDOR-specific rules include ignoring mitigated call stacks, intentionally shared data, and UUID enumeration.
  - In initial testing, managers **rejected 40%** of proposals, and human review confirmed all of those were false positives.
  - Managers only read code; letting them write and run code is future work.
- **Validation.**
  - Attempt 1, interactive testing against a live deployment acting as several users: it worked for simple cases but failed on complex preconditions and was abandoned. The human team now reuses that setup.
  - Attempt 2, test-based validation: the validator writes an endpoint-level integration test that reproduces the attack but asserts the secure behaviour. If the test fails, the finding is real; if it already passes, it is a false positive. This "captured nearly all of the false positive findings".
- **Automatic fixes.**
  - The fixer, an internal coding agent and "an early version of Ramp Inspect", gets codebase, style and pitfall context. It patches until the validator's test passes, without modifying the test, then opens a PR. A human reviews and lands it.
  - Fixer rules: smallest diff, no DB migrations, minimal comments, stay on task (no global audits).
  - Each PR carries a standard warning banner and a structured template (finding, repro, testing before and after). The word "critical" is banned.
- **Outcome.** "Nearly 100" issues were identified and fixed with a short hackathon plus about one week of one person's work.

## Key quotes
1. Intro: "Ramp Security Engineering proactively found, validated, and fixed nearly 100 latent security issues in our backend codebase without a human in the loop (until PR review)"
2. Intro: "Some of the issues were high severity. All were patched within a week of discovery."
3. Detector–manager: "managers rejected 40% of the original proposals, all of which were confirmed to be false positives by a human review."
4. Test-based validation: "This approach captured nearly all of the false positive findings produced earlier in the triage pipeline."
5. Automatic fixes: "we used an internal coding agent (an early version of Ramp Inspect)"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Autonomous bulk remediation of **100+** security vulnerabilities (landscape/02 §2) | "nearly 100" / "~100" issues found, validated and fixed over about 6 days, a 1-week experiment | ⚠️ differs: ~100, not 100+ |
| "in a single pass" | A pipeline run over about 6 days with a coordinator, detectors, managers, validator and fixer; humans reviewed every PR | ⚠️ differs: not a single pass; human PR review remained |
| "including critical insecure direct object reference (IDOR) flaws" | IDOR is the worked example of a detector skill. The post says "some of the issues were high severity" but does not say how many IDORs were fixed or call any finding "critical" (it bans that word in PRs). | ⚠️ partially: IDOR was a targeted class; "critical IDOR flaws fixed" is not stated |
| Remediation performed by Inspect (implied by landscape/02 §2 placing it under Inspect) | A separate security-agent pipeline. Only the fixer stage used "an early version of Ramp Inspect". | ⚠️ differs: Inspect was one component |

## Relevance to our framework
- **Verification plane:** two strong patterns. (1) An adversarial manager or judge in front of findings cut false positives by 40%. (2) Test-first validation, where an agent writes a failing test that encodes the secure behaviour, used as an objective oracle for both validation and fix confirmation.
- **Agent design:** narrow single-class detector skills built from definition, analyst steps and real in-codebase examples beat broad prompts. This matches our skill-authoring guidance.
- **Economics:** the case rests on validation and fix costs collapsing to tokens, which makes it worth handling low-severity findings too.
- **Governance:** human PR review remains the gate. PR templates carry an explicit LLM-generated disclaimer and banned hyperbole, a pattern for agent-authored PR hygiene.
