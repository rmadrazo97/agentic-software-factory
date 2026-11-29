# Best practices for Claude Code: "Interview me until you could write the spec", review against SPEC.md, and the pre-flight questions for unattended runs

> **Source record**
> - **ID:** S-179
> - **Author / org:** Anthropic (Claude Code documentation)
> - **Type:** article (official best-practices guide; folder: `articles/`)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://code.claude.com/docs/en/best-practices (read as https://code.claude.com/docs/en/best-practices.md)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the sections used here ("Write a specific prompt", "Brainstorm with Claude first", "Review against your spec", the reviewer-subagent example, "Let Claude run without you"); the rest of the page was skimmed
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
Anthropic's current Claude Code guide treats a spec as optional, scaled to how well the person already knows what they want. When the request is clear, a **specific prompt** (name the file, the symptom, what "fixed" looks like, the preferred approach) is enough. When the person "doesn't know exactly what they want yet", the guide's recommended move is to **let Claude interview them**: ask Claude to interview you until it could write the spec, have it write `SPEC.md`, then **start a fresh session** to build from it. The same `SPEC.md` becomes the input to a **review step**: a read-only reviewer subagent compares the diff with the spec, checks every requirement is implemented and every listed edge case has a test, and reports only correctness gaps. For unattended runs the guide lists five questions, the first being whether the run "knows what done looks like". This record complements S-182-range records from other groups on Thariq's "interview me" post; this one is the official documentation.

## Detailed notes

**When no spec is needed: the specific prompt**
- Before writing context down, test: could Claude find this by reading the code, and would it go and look? If both are yes, leave it out.
- Give what Claude can't see: the file, the symptom, what "fixed" means, and any preference between two reasonable approaches. Examples contrast "fix the login bug" with a prompt naming the timeout symptom, the folder and "write a failing test that reproduces it, then fix it".
- Claude reads requests conservatively and builds the smallest thing that satisfies them; saying "be ambitious" (with the scope you want: empty and error states, keyboard navigation…) communicates scope, "which only you know".
- Vague prompts are fine when exploring; the trade-off is more correction later.

**When the person is unsure: interview → SPEC.md → fresh session**
- Example prompt: adding rate limiting to a public API, "haven't thought it through yet", interview me until you could write the spec, then write it to `SPEC.md`.
- Claude asks **multiple-choice questions** about what isn't pinned down (per-user vs. per-key limits, behaviour over the limit, what's out of scope) and keeps going "until the answers add up to a spec".
- Then build in a **fresh session**: clean context plus "a written definition of done". The spec is also what the reviewer is pointed at later.

**Review against the spec**
- Prompt pattern: use a subagent to review the diff against `SPEC.md`, check every requirement is implemented and listed edge cases have tests, report gaps that affect correctness, skip style.
- Warning: don't drop "skip style"; a reviewer asked to find problems always finds something, and fixing every finding adds needless abstraction and tests for impossible cases.
- A reusable reviewer is one file, `.claude/agents/reviewer.md`, with `tools: Read, Grep, Glob` so it cannot edit (enforced by Claude Code, not requested in the prompt), and a short instruction to compare changed files with the given spec and report only correctness gaps.
- Ask for evidence (the command and its output, or a screenshot), not "all tests pass".

**Before letting Claude run without you (five questions)**
1. Does it know what done looks like? A goal condition, a spec file, or a failing test to turn green.
2. Can it check its own work? Tests, a Stop hook, a review step.
3. What may it touch? Permissions, sandbox, worktree, one branch.
4. What stops it? Turn or budget caps.
5. Where does the result go and who signs off? A PR or summary, then a person approving the merge, deploy, or anything irreversible.
- The parts that stay with the person: starting the run, deciding what "done" means this time, and approving the merge.

**Framework vs. content**
- No framework: the whole method is a prompt, a Markdown file (`SPEC.md`), the built-in question tool, and an optional subagent definition file.

## Key quotes
- "Interview me until you could write the spec, then write it to SPEC.md." (Brainstorm with Claude first, example prompt)
- "It keeps asking until the answers add up to a spec." (Brainstorm with Claude first)
- "start a fresh session to build from it, so the build begins with a clean context and a written definition of done" (Brainstorm with Claude first)
- "A reviewer that's asked to find problems will always find *something*." (Review against your spec)
- "Does it know what done looks like? A goal condition, a spec file, or a failing test it has to turn green." (Let Claude run without you)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q1: depth of questioning should match the request | Specific prompt when you know what you want; interview-to-spec when you don't; no size classes defined | ✅ consistent (judged by the person's certainty, not by size) |
| F-007: a separate validator, not the implementer, checks the contract | Recommends a read-only reviewer subagent that never saw the conversation, checking the diff against SPEC.md | ✅ confirmed |
| F-003: a person approves irreversible steps | "a person approving the merge, the deploy, or anything else you can't take back" | ✅ confirmed |

## Relevance to our framework
- **(a) Classifying requests:** the guide's split is by **how much the requester already knows**, not code size: clear ask → specific prompt (our "trivial/small" lanes), unsure → interview. Our classifier should score both size/risk and requester certainty.
- **(b) How much to ask:** "interview until you could write the spec" is a stopping rule we can encode: stop asking when the spec's required sections can be filled without guesses. Questions are multiple-choice.
- **(c) Spec format and approval:** a single `SPEC.md` that serves three roles (definition of done for the builder, input to the reviewer, artefact for the approver), built in a fresh session. The reviewer prompt ("every requirement implemented, every listed edge case tested, correctness only, skip style") is a ready validation-contract check.
- **(d) Packaging:** the five pre-flight questions are a natural checklist for our "ready for autonomous lane" gate, and the read-only reviewer is a one-file agent definition we can ship in our skill pack.
