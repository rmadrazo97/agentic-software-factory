# Vibe engineering (Simon Willison) + Agentic Engineering Patterns chapters "What is agentic engineering?", "Writing code is cheap now" and "Hoard things you know how to do"

> **Source record**
> - **ID:** S-372
> - **Author / org:** Simon Willison
> - **Type:** article (blog post + three chapters of his online guide)
> - **Date:** "Vibe engineering" 2025-10-07 (with an update dated 2026-02-23); guide chapters undated (the guide is described as a living work in progress)
> - **URL:** https://simonwillison.net/2025/Oct/7/vibe-engineering/ + https://simonwillison.net/guides/agentic-engineering-patterns/what-is-agentic-engineering/ + https://simonwillison.net/guides/agentic-engineering-patterns/code-is-cheap/ + https://simonwillison.net/guides/agentic-engineering-patterns/hoard-things-you-know-how-to-do/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the post and the three chapters (the long embedded code listings in the "hoard" chapter skimmed). Other chapters of the guide (TDD, manual testing) are covered by S-154 and were not re-read.
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted)

## Summary
Willison separates **vibe coding** (Karpathy's original sense: prompt-driven, unreviewed, prototype-quality code where you "forget the code exists") from **vibe engineering**, later **agentic engineering**: professionals using coding agents while staying accountable for production-quality code. He argues agents **reward existing top-tier engineering practice**: automated tests (test-first works well in agent loops), planning in advance, good documentation, version control, CI/CD with **preview environments**, code review, manual QA and research. In the guide he adds that **writing code is cheap now but good code still costs**, listing what "good" means, and that practitioners should **hoard working examples** and have agents recombine them into new projects. For a new product this gives a clean rule: vibe coding is fine for throwaway prototypes; anything that becomes the product needs the engineering scaffolding from the start.

## Detailed notes

### "Vibe engineering" (2025-10-07)
- Vibe coding is established as the "fast, loose and irresponsible" end; the term gap is for experienced engineers accelerating with LLMs while staying accountable. 2026-02-23 update: "Agentic Engineering" is winning as the term.
- Working productively with LLMs on non-toy projects is difficult; coding agents (Claude Code Feb 2025, Codex CLI Apr, Gemini CLI Jun) iterate and test until a goal is met; experienced engineers now run several agents in parallel ("surprisingly effective, if mentally exhausting").
- His own tools collection was mostly vibe-coded (low-stakes, accept if it appears to work); production code he can maintain feels like a different process.
- Practices that LLMs reward: **automated testing** (robust test suites let agents "fly"; test-first is especially effective in loops); **planning in advance** (iterate on the plan, then hand off); **comprehensive documentation** (write docs first and the model may build the implementation from them); **good version control**; **effective automation** (CI, formatting, linting, **continuous deployment to a preview environment**); **code review culture**; "a very weird form of management" (clear instructions, context, feedback); **manual QA**; **research skills**; **ability to ship to a preview environment**; an instinct for what to outsource to AI; updated estimation.
- The human's job: research approaches, decide architecture, write specifications, define success criteria, design agentic loops, plan QA, review code. AI tools amplify existing expertise.

### "What is agentic engineering?" (guide chapter)
- Agents "run tools in a loop to achieve a goal"; for coding agents, code execution is the defining capability that lets them iterate towards software that demonstrably works.
- Human work that remains: choosing among many possible solutions, providing tools, specifying problems at the right level of detail, verifying and iterating. Agents can "learn" only if we deliberately update instructions and harnesses.
- "Isn't this just vibe coding?": keep the original definition; we need a term for unreviewed, prototype-quality LLM code as distinct from code brought up to production standard.

### "Writing code is cheap now" (guide chapter)
- Engineering habits (macro: design, estimation, planning; micro: whether to refactor, document, test an edge case) were built around expensive code; agents break those intuitions, parallel agents more so.
- **Good code still has a cost.** His list: it works; we know it works; it solves the right problem; it handles errors; it is simple and minimal (YAGNI, but don't block future change); it is protected by tests; it is documented at the current state; the relevant "ilities" (accessibility, testability, reliability, security, maintainability, observability, scalability, usability) for this class of software.
- New habit: when instinct says "not worth the time", fire off an asynchronous agent prompt anyway; the worst case is wasted tokens.

### "Hoard things you know how to do" (guide chapter)
- Knowing what is possible, proven by running code, is a key professional asset. He hoards it in his blog, TIL site, over a thousand GitHub repos of proofs of concept, a collection of single-file HTML tools, and a `research` repository of agent-produced investigations.
- Favourite prompting pattern: tell an agent to **build something new by combining two or more existing working examples** (his first tool, a browser OCR app, combined saved PDF.js and Tesseract.js snippets in one prompt). Coding agents make this stronger because they can read the hoard directly.

## Key quotes
- "LLMs actively reward existing top tier software engineering practices" ("Vibe engineering")
- "AI tools amplify existing expertise." ("Vibe engineering")
- "Delivering new code has dropped in price to almost free... but delivering good code remains significantly more expensive than that." ("Writing code is cheap now")
- "Agents run tools in a loop to achieve a goal" ("What is agentic engineering?")

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief for Q29: practitioner debate "vibe-coding vs spec-first for new products" | Willison does not frame it as vibe vs. spec; he frames vibe coding as fine for unreviewed prototypes and agentic engineering (tests, plans, docs, CI, preview deploys, review) for anything production | ⚠️ differs: the split is prototype vs. production, not spec vs. no spec |

## Relevance to our framework
- **(a) Idea to first spec:** allow an explicit **vibe-coded prototype** step in discovery (clickable throwaway to test the idea with the founder), clearly labelled as not the product. The spec for the real build then includes "planning in advance" and "documentation first".
- **(b) Stack and scaffold:** the scaffold must ship the practices agents need on day one: a test suite (even one end-to-end test), lint/format, version control conventions, and docs. "Hoard things you know how to do" is a strong argument for **stack packs as curated working examples** (template repos, known-good snippets for auth, payments, deploy) that agents recombine, rather than generating scaffolds from scratch.
- **(c) First deploy and handover:** CI plus **continuous deployment to a preview environment** is named twice as a precondition for productive agent work and review, so the first deploy path should include per-PR previews, not only production. His "good code" list is a usable checklist for the handover gate into normal lanes (tests, docs current, errors handled, relevant "ilities").
