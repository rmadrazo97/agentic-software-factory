# No AI Slop: A Manifesto (slopmanifesto.com)

> **Source record**
> - **ID:** S-017
> - **Author / org:** Collective: "Written by the speakers and attendees of AIE Code Summit 2026"; launched on stage by Dex Horthy (first listed signer). Special thanks to Philip Kiely, Swyx, Lucas Meijer, Rebecca Bakels, Tejas Kumar, Natalie Serrino, Francisco Javier Arceo, Kent C. Dodds, Ankit Jain, Brandon Waselnuk, Mihail Eric, Justin McCarthy, Raz Berman Gold, Yacine Mahdid, Justin Poehnelt, Lauren Tan, Kyle Mistele.
> - **Type:** article (manifesto web page)
> - **Date:** November 2026 (launched during AI Engineer Code Summit 2026; the page itself carries no date)
> - **URL:** https://slopmanifesto.com (signatures collected via a GitHub gist: https://gist.github.com/dexhorthy/4cc96f01be5b1208519e75dad250a948)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read
> - **Cited in:** landscape/01 §1 ("Anti-Slop Manifesto"); deep-dives/delivery-workflow/git-and-version-history.md (asymmetric review cost)
> - **Content policy:** notes only (copyrighted; no license stated)

## Summary
A short values document modeled explicitly on the 2001 Agile Manifesto ("four values and twelve principles"). It defines slop as output that took less effort to produce than it asks its consumer to spend understanding it, and argues that slop is asymmetric, compounding and often caused by organizational pressure. It commits signers to owning what they ship regardless of AI involvement, disclosing agent authorship, reviewing at least some subset of output in proportion to stakes, and fixing the system when a mistake recurs. At retrieval it listed 1,068 signatures. Its official title is "No AI Slop: A Manifesto"; the talk calls it the "Anti-Slop Manifesto".

## Detailed notes
**Preamble.** References the Agile Manifesto meeting at Snowbird (2001) and frames this as the equivalent response to AI-assisted writing of code, docs, plans and messages. Acknowledges that most people have both received and sent slop.

**Values (five "X over Y" pairs):**
- Outcomes over output
- Understanding over speed
- Our own thinking over a model's first draft
- Better work over easier work
- Improving the system over patching the output

**Beliefs (nine statements, paraphrased):**
1. AI is extremely useful, but a swarm of agents can produce more in a day than a person could review in a lifetime.
2. Definition of slop: less effort put into producing something than the consumer is asked to spend understanding it.
3. Using AI does not by itself make something slop; slop is passing AI output along without taking responsibility for quality or the reader's experience.
4. AI cannot replace human judgement; it amplifies judgement (or its absence).
5. Slop is asymmetric: producing a thousand-line PR or a ten-page doc costs almost nothing, reviewing it does not get cheaper.
6. In code, slop proliferates when problems are repeatedly worked around instead of solved; tools are biased toward adding rather than subtracting.
7. Much slop comes from pressure: companies push people to redefine what is humanly possible.
8. Slop compounds: what sits in the knowledge base, chat and code is read and copied by the next agent.
9. The more slop around a team, the more the will to fight it erodes; communication and quality degrade over time.

**Resolutions (paraphrased):**
- Treat human time and attention as the scarce resource and optimize for its wise use.
- Fight slop because AI should make work better, not just easier.
- Optimize systems, tools and products for efficient elicitation of human intent and efficient human understanding.
- Do your own thinking: explore resources, code and prior art to understand the problem before work starts.
- Own the intent, taste and consequences of what you ship, however much AI helped.
- Disclose when an agent wrote what you send, and check the parts that matter first.
- When you receive slop, say so kindly and ask the sender to review it first.
- There will always be value in reviewing *something*; as models improve, review may shift from code to plan, design or result.
- Agent reviews, linters and verifiers are useful but not sufficient; review some subset of outputs, chosen by stakes.
- What shipped, who uses it and how it helps matter far more than LOC, PRs merged, tokens spent or number of parallel agents.
- Unreviewed output is not always bad (one-shot prompts and vibe coding are high leverage); slop is bad when it undermines the outcome (a useful product, a maintainable system, saving people time).
- When a mistake shows up twice, improve the system and its guardrails; anything a linter, type checker or automated check can catch should be caught that way.
- Closing: nobody has this figured out; feedback is invited.

**Further resources linked:** swyx's "No More Slop" (AIE Code Summit), Tejas Kumar "Please stop the slop", Jake Nations "Vibe Coding Our Way to Disaster", the Ghostty AI usage policy, and Horthy's "Why Software Factories Fail".

**Signing:** via a comment on Horthy's GitHub gist; 1,068 signatures listed at retrieval (names and personal links only, no organizational affiliations shown).

## Key quotes
1. "Slop is when we put less effort into producing something than we ask the consumer to spend understanding it." (Beliefs)
2. "Slop is asymmetric. The cost of producing a thousand-line PR or a ten-page doc is approaching zero, while the cost of reviewing it remains constant." (Beliefs)
3. "Slop compounds. The more slop sits in our knowledge base, in chat, in code, the more of it the next agent reads and copies." (Beliefs)
4. "Agent reviews, linters, and verifiers are useful but not sufficient." (Resolutions)
5. "When a mistake shows up twice, we scale ourselves and our team by improving the system and its guardrails." (Resolutions)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Exists at slopmanifesto.com | Yes | ✅ confirmed |
| Name "Anti-Slop Manifesto" | Page title is "No AI Slop: A Manifesto"; "anti-slop manifesto" is how Horthy refers to it on stage | ⚠️ differs (official title) |
| Written with Swyx, Philip and industry leaders | Swyx and Philip Kiely are in the thanks list, along with ~15 others; authored by "speakers and attendees of AIE Code Summit 2026" | ✅ confirmed |
| Signers from OpenAI, xAI, ZoomInfo | The page lists only names, no affiliations; the org claim comes from Horthy's talk ("I think xAI and OpenAI") | ⚠️ not verifiable from the page |
| Core asymmetry: 1,000-line PR costs almost nothing, review cost constant | Verbatim belief | ✅ confirmed |
| Values outcomes over volume, understanding over speed, critical thinking over the model's first draft | Values are "outcomes over output", "understanding over speed", "our own thinking over a model's first draft" (+ two more our docs omit: better work over easier work; improving the system over patching the output) | ✅ confirmed (paraphrased; two values missing in our docs) |

## Relevance to our framework
- **Governance / human-in-the-loop policy:** gives citable principles for review-by-stakes, disclosure of agent authorship, and "mistake twice → fix the system" (which maps directly to a learning-plane rule: recurring review findings become lint rules/checks).
- **Metrics:** explicitly rejects LOC, PRs merged, tokens and agent count as success metrics; supports outcome-based KPIs in our observability plane.
- **Knowledge plane:** "slop compounds" argues for hygiene of agent-readable context (docs, chat, code) because agents copy what they read.
