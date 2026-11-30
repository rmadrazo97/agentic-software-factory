# Does your code match your spec? (+ Kiro docs: "Correctness with Property-based tests")

> **Source record**
> - **ID:** S-152
> - **Author / org:** Aaron Eline, Kiro Applied Science (AWS) (blog); Kiro docs
> - **Type:** article (company blog + product docs) (folder: `articles/`)
> - **Date:** 2025-11-17 (blog); docs page updated 2026-08-04
> - **URL:** https://kiro.dev/blog/property-based-testing/ ; https://kiro.dev/docs/specs/correctness/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 prose of both pages read in full; the code examples and screenshots are loaded dynamically and were not visible
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes only (copyrighted)

## Summary
Kiro's spec-driven flow has the agent write a requirements document (EARS-style acceptance criteria) that the human iterates on *before* code is written. Kiro then turns those requirements into an **"executable specification"**: it rewrites each testable criterion as a universal "for any…" property, generates a property-based test (Hypothesis in the Python example) plus its input generators, and links each test back to its requirement and task. When a property fails, the minimal shrunk counterexample goes back to the agent, and where the spec, code and test disagree Kiro asks the developer to choose which to fix. It is a concrete answer to "who checks that the AI's tests match the spec?".

## Detailed notes

### Blog (Nov 2025)
- Problem: Kiro already generated unit tests with the code, but that is a "chicken-and-egg problem": someone must check which requirement each test covers and whether it matches. Property tests are closer to the spec, because many requirements already *are* properties.
- Flow: spec (requirements with acceptance criteria) → textual property ("for any …") → property-based test. The user can navigate from the requirement text to the test that checks it.
- Example: a traffic-light simulator requirement "no two directions are ever green" becomes a safety-invariant property over random sequences of operations.
- Kiro knows common property "shapes": invariants, round trips (parsers/serialisers), idempotence (e.g. deleting twice equals deleting once).
- Kiro writes both the property code and the input generators (Hypothesis strategies, shared across tests); pytest runs 100 generated cases per property by default. Input diversity and coverage were inspected with the Tyche tool; the post warns coverage is not proof.
- Shrinking: a failing input is reduced to a minimal counterexample, which helps the agent find the root cause.
- **Human decision point:** if the implementation seems right but disagrees with the spec, or the generated code looks fundamentally wrong, Kiro surfaces it so the developer decides: fix the code, the spec, or the property test.

### Docs (updated Aug 2026)
- Available in the Kiro IDE only (not CLI, Web, Mobile).
- Properties are extracted from EARS requirements (example: "THE System SHALL allow authenticated users to view active car listings"); Kiro determines which are logically testable.
- Design phase: properties and test cases are generated; hovering a property shows its linked requirement and task. Execution phase: PBTs run against the implementation; **PBTs are optional by default**.
- On failure Kiro identifies the failing scenario and surfaces it for review; the user chats with Kiro to choose the fix (implementation, test, or requirement). Kiro can also apply some fixes automatically.
- Stated limits: evidence not proof; weak or wrong properties pass while behaviour is wrong; external-service or non-deterministic requirements may need mocks or example tests.
- Claimed benefit: defining properties before tests run "forces the requirement to be precise".

## Key quotes
1. "Kiro then translates your requirements document into an 'executable specification'" (blog, The importance of specification)
2. "Kiro will surface this to the developer to make a choice: fix the code, fix the spec, or fix the PBT." (blog, Counterexamples and shrinking)
3. "A property that is too weak, or that states the wrong invariant, will pass while the real behavior is still wrong." (docs, Strengths and limitations)
4. "PBTs are optional by default so you can focus on your core implementation first." (docs, Executing tasks)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-028: StrongDM uses NL specs plus scenarios as the acceptance mechanism | Kiro takes a different route from spec to acceptance: requirements → properties → generated PBTs, with requirement traceability | — (complementary, not a check of S-028) |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** generate acceptance tests *from the approved spec*, keep a link from each requirement to its test, and have the human approve the requirement and property text (readable), not the test code. The three-way choice on failure (code / spec / test) is a good escalation rule for our "Needs you" queue.
- **(b) Choosing the method:** property-based tests fit pure logic, data structures, parsers and API invariants; the docs themselves say external services and non-deterministic flows need mocks or example tests. So PBT is one method the factory picks per *requirement*, not per project.
- **(c) Evidence:** the evidence here is the requirement → property → test link plus the shrunk counterexample on failure. Attach the counterexample to the ticket when closing or escalating.
