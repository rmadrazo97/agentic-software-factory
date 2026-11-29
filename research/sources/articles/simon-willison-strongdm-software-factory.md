# How StrongDM's AI team build serious software without even looking at the code

> **Source record**
> - **ID:** S-024
> - **Author / org:** Simon Willison (simonwillison.net)
> - **Type:** article (blog post) + one related link-blog post
> - **Date:** 2026-02-07 (main post, later updated with an HN quote from Jay Taylor and a "$1,000/day" section). Related: 2026-01-28 link post on Dan Shapiro's "Five Levels"
> - **URL:** https://simonwillison.net/2026/Feb/7/software-factory/ (newsletter version: https://simonw.substack.com/p/how-strongdms-ai-team-build-serious). Related: https://simonwillison.net/2026/Jan/28/the-five-levels/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both posts; screenshots not inspected)
> - **Cited in:** landscape/05 §1, landscape/06 (source matrix row "Attractor & dark factories", StrongDM / Simon Willison), landscape/03 (Attractor row, indirectly)
> - **Content policy:** notes only (copyrighted)

## Summary
Willison reports on StrongDM AI's public description of its Software Factory, which he had seen demoed in October 2025, under stealth, as a small invited guest. He frames it as Dan Shapiro's "Dark Factory" level, where no human looks at the code. He calls "Code must not be reviewed by humans" the most interesting rule and the key open question how to *prove* software works when agents write both the code and the tests. He highlights scenario holdouts (inspired by Cem Kaner's scenario testing) and especially the Digital Twin Universe, adding detail not on StrongDM's site: twins were built by feeding public API docs into the harness to produce self-contained Go binaries, and Jay Taylor's tip was to use popular public SDK client libraries as compatibility targets. He describes Attractor's spec-only repo and the CXDB release. He then pushes back on the $1,000/day heuristic: at ~$20,000/month per engineer the pattern becomes a business-model exercise, and he hopes it works with far less spend.

## Detailed notes

**Main post (2026-02-07)**
- **Context:** in his Jan 28 post he hinted at a demo from a team practicing Shapiro's "Dark Factory" level. It was StrongDM, now public via factory.strongdm.ai.
- Quotes StrongDM's thesis, kōan, two rules and the $1,000/day heuristic.
- **Most interesting rule:** "Code must not be reviewed by humans." How can that be sensible given LLMs' "inhuman mistakes"?
- **Timing:** many developers now cite a November 2025 inflection (Claude Opus 4.5, GPT 5.2). StrongDM's team (founded July 2025) acted on an earlier inflection (Claude 3.5 Sonnet's Oct 2024 revision). Their "no hand-coded software" rule was radical in July 2025, but Willison saw significant numbers of experienced developers adopting it by January 2026.
- **Core problem:** if nothing is written by hand, how do you know it works? Agent-written tests only help "if they don't cheat and assert true." He calls proving that software works, when agents write both implementation and tests, "the most consequential question in software development right now."
- **Scenarios:** inspired by scenario testing (Cem Kaner, 2003). He quotes the holdout and satisfaction definitions. Scenarios as holdout sets, "used to evaluate the software but not stored where the coding agents can see them," imitate aggressive external QA.
- **DTU (what impressed him most):** the software being built manages user permissions across connected services ("security software is the last thing you would expect to be built using unreviewed LLM code!"). Twins of Okta, Jira, Slack, Google Docs/Drive/Sheets. **How built:** as he understood it, dump a service's full public API documentation into the agent harness, have it build an imitation API as a self-contained Go binary, then add a simplified UI. **Update:** DTU creator Jay Taylor (on HN) said the key to fidelity was to use the most popular publicly available reference SDK client libraries as compatibility targets, always aiming for 100% compatibility. Free of rate limits, simulated testers "could go wild," and scenario tests became scripts that agents constantly execute against the systems being built. A Slack-twin screenshot shows a stream of simulated Okta users requesting access.
- **Techniques page:** Gene Transfusion, Semports and Pyramid Summaries.
- **Releases:** `strongdm/attractor`, the non-interactive coding agent "at the heart of their software factory." The repo "contains no code at all—just three markdown files describing the spec," and the README says to feed the specs to your coding agent. `strongdm/cxdb` is a traditional release (~16k lines of Rust, 9.5k Go, 6.7k TypeScript): an "AI Context Store" holding conversation histories and tool outputs in an immutable DAG, comparable to his LLM tool's SQLite logging.
- **A glimpse of the future:** he visited in October with a small group. The three-person team (McCarthy, Taylor, Chauhan), formed three months earlier, already had working demos of the harness, DTU clones of half a dozen services and a swarm of simulated test agents, before Opus 4.5/GPT 5.2. He describes engineers moving from building code to building and "semi-monitoring" the systems that build it: "The Dark Factory."
- **"Wait, $1,000/day per engineer?"** (added after first publication): if it adds $20,000/month per engineer, it becomes "far less interesting" and more a business-model exercise. Competitors can clone features with hours of agent work, which changes how sustainable software businesses look. He hopes the patterns work at much lower spend (he experiments on a $200/month Claude Max plan, without a 24/7 QA swarm). He remains invested in how agents can prove code works without line-by-line human review.

**Related link post (2026-01-28): Dan Shapiro's "Five Levels"**
- Shapiro's levels mirror driving automation: spicy autocomplete; coding intern; junior developer; developer (human as full-time reviewer); engineering team (human as manager, collaborating on specs); and the **dark software factory**, a black box that turns specs into software (named after the robot-staffed Fanuc "dark factory").
- Willison's notes on the (then unnamed) team: nobody reviews AI code, ever. The system's goal is to prove the system works, so much agent effort goes into testing, tooling, simulating related systems and demos. Humans design that system. It is a tiny team, some with 20+ years on high-reliability systems, "not … naive."

## Key quotes
1. "I think the most interesting of these, without a doubt, is 'Code must not be reviewed by humans'." (main post)
2. "Having the agents write tests only helps if they don't cheat and assert true." (main post)
3. "That idea of treating scenarios as holdout sets—used to evaluate the software but not stored where the coding agents can see them—is fascinating." (main post)
4. "security software is the last thing you would expect to be built using unreviewed LLM code!" (main post, DTU section)
5. "If these patterns really do add $20,000/month per engineer to your budget they're far less interesting to me." (main post, "$1,000/day" section)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Willison is a source for "No human code or review, digital twins, Attractor executor, $1,000/day per developer" (landscape/06) | All four elements are reported (quoting StrongDM). Willison is secondary commentary; the primary source is factory.strongdm.ai | ✅ confirmed (secondary) |
| "Dark factory" describes StrongDM (landscape/05 §1) | Willison applies Shapiro's "Dark Factory" level to StrongDM. StrongDM's own term is "Software Factory" | ✅ confirmed (term origin: Dan Shapiro) |
| Digital twins used for validation (landscape/05, 03) | Yes. Adds how they were built (API docs → Go binaries; SDK client libraries as compatibility targets) | ✅ confirmed (extra detail missing from our docs) |
| $1,000/day per engineer presented as consumption (landscape/05; economics §2) | Willison treats it as StrongDM's stated heuristic and explicitly questions its economics ($20k/month) | ⚠️ differs (our docs omit the critique and present it as a measurement) |
| Attractor executor (landscape/06) | "the non-interactive coding agent at the heart of their software factory," but the repo is spec-only ("no code at all") | ✅ confirmed (nuance: spec-only) |

## Relevance to our framework
- **Verification plane:** supports holdout scenarios hidden from coding agents as a design requirement, and adds a practical recipe for building dependency twins (public SDK clients as conformance targets). That gives our "twin fidelity" acceptance criterion a concrete definition.
- **Economics:** the $20k/month per engineer critique is a needed counterpoint for our ROI model. Factory designs should state token budgets and show value at lower spend.
- **Observability/context:** CXDB (immutable DAG of conversation and tool outputs) is a reference for our trace/audit store, alongside Langfuse-style traces.
- **Framing:** human role as "build and semi-monitor the systems that build the code" is a useful one-liner for our governance plane. The Willison post is also where most secondary write-ups (including Stanford CodeX) get their StrongDM facts, so cite StrongDM's site for primary claims.
