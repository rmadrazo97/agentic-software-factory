# 12 Rules for a Software Factory That Doesn't Ship Slop

> **Source record**
> - **ID:** S-002
> - **Author / org:** Dex Horthy (Member of Technical Staff, Factory; formerly CEO/co-founder of HumanLayer, which had joined Factory about a week before the talk)
> - **Type:** talk
> - **Date:** Delivered at AI Engineer Code Summit 2026 (November 2026); video uploaded 2026-11-23
> - **URL:** https://www.youtube.com/watch?v=-NFMsM2y0Vk (+ talk page with full transcript, slide text and editorial write-up: https://ai.engineer/talks/-NFMsM2y0Vk-12-rules-software-factory-that-doesnt-ship ; markdown version: same URL + `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (full transcript from the ai.engineer talk page, plus OCR'd slide text; YouTube itself blocked automated subtitle download)
> - **Cited in:** landscape/01 §1; deep-dives/delivery-workflow/git-and-version-history.md (table row "Factory.ai / Dex Horthy")
> - **Content policy:** notes only (copyrighted)

## Summary
Horthy argues that a "software factory" is mostly good, decades-old engineering practice (tracker → implement → PR → CI → review → staged rollout → monitoring) with an agent swapped into the "someone builds the thing" step. He walks through a set of practices (announced as "12 great practices"; the on-screen deck was titled "12-Factor-Factories: Design Patterns for Agentic Coding" / "12 factor factories and the war on slop") for making such factories work, with special emphasis on the fact that unattended models do not maintain codebase quality over time, backed by SlopCodeBench data. The second half launches the Anti-Slop ("No AI Slop") Manifesto at slopmanifesto.com. His bottom line: spend human attention where it can change the outcome (hard-to-reverse decisions, plans, results), and do not equate output volume with value.

## Detailed notes

**Important caveat on "the 12 rules":** the talk does not present a clean numbered list. Only rules 1 and 2 are numbered on slides ("1. Loops = Forward Pressure + Backpressure", "2. Know your enemy"). The remaining practices are introduced verbally with phrases like "you should …". The list below is our reconstruction from the transcript, in spoken order. Our count reaches 11 clearly separated practices; the 12th is ambiguous (most likely "you can't buy verification / only you know how to test your code", or a split of "compound over time" into "eval everything" + "learn from past sessions"). No written version of the list was found (HumanLayer blog, GitHub and web searches were checked).

**Reconstructed list of practices (talk order, ~6:00–14:00):**
1. **Loops = forward pressure + backpressure** (slide-numbered). Forward pressure = what starts work automatically (route feature requests and production incidents into the factory). Backpressure = what lets the agent hill-climb before a human looks (agentic code review, agentic/regression testing, CI/CD, linters, formal verification).
2. **Know your enemy** (slide-numbered). Unattended, models do not do a great job of maintaining/improving codebase quality over time; if the codebase must live 3–6+ months, keep human understanding of the system.
3. **Plan before you build, sized by "expected pain"** = P(decision must change later) × cost of changing it. Don't argue about button colours; do get database schemas right.
4. **Align visually**: the `show-me` skill (HTML mock-ups, tables, charts instead of walls of text).
5. **Help agents test their work**: screenshots, browsers, video, curl; for an iOS app make sure the agent can build, run and test it in its environment.
6. **Fight slop with deterministic rules**: the "Anti-Slop" ESLint ruleset (~100 rules, by a Cloudflare principal engineer, name transcribed as "Dylan Moy"), Factory's ESLint plugin, and the Python quality rules from SlopCodeBench.
7. **Slop is a tool**: not all slop is bad (prototypes, vibe coding, side projects, things behind a flag to test demand).
8. **Give models a feature-flagging system** (PostHog, Statsig, LaunchDarkly) so agents can try variants and measure.
9. **Compound over time**: eval everything, learn from past sessions (turn past failures into eval cases).
10. **Unify your forge**: keep code, designs and decisions (Notion/Docs/session output) together, avoid copy-pasting agent answers between colleagues via Slack.
11. **You can't buy everything**: dev environment/VMs and the harness can be bought or customised (frontier harness vs. minimal one such as OpenCode or Pi); a control plane handles sessions, plans, automations, scheduling, events and governance.
12. *(ambiguous)* **Verification is yours**: nobody can sell you verification of your code; teams own the knowledge of what correct means, even if the infrastructure that runs checks is shared.

**Timeline of the talk:**
- **0:00–2:00 Intro and framing.** Title "12 Factor Factories" started as a joke. HumanLayer is now part of Factory. In June he had argued "read the code" from intuition; now he has data. SlopCodeBench (new data released the day of the talk, from a University of Wisconsin lab) is very unsaturated: he quotes GPT-5.5 at ~15% and "Astra" at ~16.3%. Cites a study (name transcribed as "Feros") reporting 30% of PRs merged without review, more incidents per PR and more bugs per developer. Clarifies that "Why Software Factories Fail" was not anti-factory.
- **2:00–5:40 "Software factories is just good engineering."** Describes the pre-AI factory loop (tracker, implement, PR, CI, human testing/review, canaries/flags, users, monitoring) and makes it agentic by replacing the builder with an agent; introduces forward pressure and backpressure (incident → PR waiting for the on-call engineer). Compares the effort to distilling "timeless" context-engineering ideas in 2025.
- **6:00–9:20 Rules 1–2 and SlopCodeBench.** Checkpoint-based benchmark measures evolving a codebase, not one-shot cloning. Metrics: cyclomatic complexity, lines per symbol, share of high-complexity functions; "200 custom rules", ~50 from established practice, the rest derived from comparing model code to pre-AI repos; also tests library/interface design. Findings: models learned to raise exceptions instead of returning tuples; several flagged patterns are more common in current models than in models from ~6 months earlier ("the slop is amplifying"); Claude and GLM write `%s` formatting instead of f-strings. Slide reproduces a blog post by Gabriel Orlanski ("Slop Is Moving Up the Stack", 12 Nov 2026): code-level slop mostly fixed, structural erosion improving, the new core issue is models rewriting libraries instead of using them (LibraryDesignBench). Anthropic prompting guidance: telling the model "this codebase is yours" makes it merge duplicates; Horthy has not tested this yet.
- **9:20–11:00 Plan before you build / expected pain** (rule 3) with a hypothetical: 2-sentence prompt (~50% rework chance) vs. 5-hour spec (~10%) vs. 20 hours by hand (0% agent-caused rework).
- **11:00–12:40 Rules 4–9** (show-me skill: "about 40,000 installs", slide shows 37.3K installs / 5.7K stars for `humanlayer/skills`; agent testing; anti-slop lint rules; slop as a tool; feature flags; compound/eval).
- **12:40–14:20 Rules 10–12** (unify the forge; can't buy everything; verification belongs to the teams who know the code). Explains he is excited to work with Factory because it covers more of the control-plane picture.
- **14:20–19:00 Anti-Slop Manifesto** (see separate record `horthy-slop-manifesto.md`): values, beliefs, resolutions; built with "Swyx and Philip"; says signers include people from ZoomInfo "and I think xAI and OpenAI".
- **19:00–20:00 Close**: "give a [expletive] about what you're doing".

### Additional details (from your copy of the transcript)
- Cites Eno (Factory): *the factory mindset is about standardizing the process, not just the output.*
- On the newest models: he hasn't yet tested the claim that telling Fable 5.2 it "owns the codebase" makes it keep the code clean; the benchmark was running at the time of the talk.
- "Unify your forge": compares today's habit of pasting agent answers between colleagues in Slack to the old practice of mailing patches around, before GitHub centralized code. Designs and decisions should live next to the code.
- The misspelling "Gabe Waransky" in our research documents comes from the auto-caption transcript; the author is Gabriel Orlanski.

> Text cross-checked on 2026-11-29 against your copy of the auto-caption transcript.

## Key quotes
1. "software factories is just good engineering" (2:20, also a slide)
2. "unattended models don't do a great job of maintaining and improving codebase quality over time" (6:25)
3. "how likely will this have to change later times how hard will it be to change" (10:40, on "expected pain")
4. "I don't think anyone can sell you verification of your code" (14:00)
5. "the cost of producing a thousand line PR or a 10-page doc is approaching zero, but the cost of reviewing it is still fairly constant" (16:05)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Author: former CEO/co-founder of HumanLayer, now part of Factory | Stated at 0:00–0:40 | ✅ confirmed |
| Venue: AI Engineer | AI Engineer **Code Summit 2026** (not World's Fair; his World's Fair 2026 talk was "Why Software Factories Fail") | ✅ confirmed (venue can be made more precise) |
| "The 12-rule stack for software factories" | Announced as "12 great practices"; only #1 and #2 are numbered; the full 12 must be reconstructed from speech (see list) and the 12th is ambiguous | ⚠️ differs (no explicit list of 12 in the source) |
| SlopCodeBench built with "Gabe Waransky's lab" at University of Wisconsin | Transcript says "Gabe Waransky", which is an auto-transcription error: the slide and paper name **Gabriel (Gabe) Orlanski**, UW–Madison | ⚠️ differs (name wrong) |
| Measures how models evolve a codebase across checkpoints | Confirmed | ✅ confirmed |
| Scores "200+ code-quality rules" and metrics like cyclomatic complexity | Talk: "200 custom rules" (~50 established, rest custom) plus CC, lines per symbol, high-CC share. The paper itself (v2) uses 137 AST-grep rules plus clone detection | ⚠️ differs slightly ("200", not "200+"; paper says 137) |
| GPT-5.5 reaches 15%, Astra 16.3% | Said verbally ("I think scored 16.3") | ✅ confirmed (as spoken; metric not specified) |
| Python 3 written with Python 2 idioms, `%s` instead of f-strings | Claude and GLM specifically | ✅ confirmed |
| "forcing exceptions where tuples would do" | Talk says models *learned to use exceptions instead of returning tuples*; the write-up presents it as one habit that "moved", without clearly calling it bad | ⚠️ differs (direction/valence is ambiguous in the source) |
| Forward pressure = automatic triggers (feature requests, Sentry incidents) | Feature requests and incidents from monitoring; Sentry is **not** named | ⚠️ differs (Sentry not mentioned) |
| Back pressure = agentic review, automated tests, linters, CI/CD; lets agents hill-climb | Confirmed, plus formal verification | ✅ confirmed |
| "show me" skill with >40,000 installs | "about 40,000 installs" spoken; slide shows 37.3K | ⚠️ differs (≈37–40K, not ">40K") |
| Manifesto with Swyx, Philip and leaders from OpenAI, xAI, ZoomInfo | Swyx and Philip (Kiely) credited; signer orgs mentioned tentatively ("I think xAI and OpenAI") | ✅ confirmed (tentative in source) |
| Manifesto asymmetry: 1,000-line PR costs nothing, review cost constant | Confirmed | ✅ confirmed |
| Up-front planning by "expected pain" | Confirmed | ✅ confirmed |
| Feature flags such as LaunchDarkly/PostHog | Confirmed (also Statsig) | ✅ confirmed |
| "centralized design forge" | "Unify your forge" (code + designs + decisions together) | ✅ confirmed |
| Background verification agents | Agentic review/testing as backpressure; but says verification knowledge can't be bought | ✅ confirmed |
| Deep-dive: "Proves why clean Git conventions … are vital" | Git conventions are not discussed; only "unify your forge" | ❌ not in source |

## Relevance to our framework
- **Control plane / intake:** forward pressure is a design requirement for intake (incident → PR for on-call).
- **Verification plane:** backpressure layering (deterministic lints → agent review → agent tests → human); "verification can't be bought" argues verification specs must be owned per repo/team.
- **Planning:** "expected pain" is a usable heuristic for deciding when a spec/plan gate is required (schemas, public interfaces) vs. skipped.
- **Quality/learning:** encode recurring review feedback as lint rules; turn past failures into evals; track code-erosion metrics (not just pass rates) over time.
- **New vs. our docs:** "slop is a tool" (explicitly allow prototype-grade output behind flags); "unify your forge" (decision provenance next to code); the "say the codebase is yours" prompting trick; library-reuse (rewriting libraries) as the next slop frontier.
