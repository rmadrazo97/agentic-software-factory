# Software Factory: Stop Looking at the Code

> **Source record**
> - **ID:** S-005
> - **Author / org:** Marcin Zubrzycki, Software Engineer, Delinea (formerly StrongDM; the session listing says "StrongDM"). He is also a student of Algorithmic Computer Science at Wrocław University of Science and Technology.
> - **Type:** talk (GOSIM Paris 2026, *Agentic OS & App* track, Junior Stage, 2026-05-05 10:50–11:20; video ~27:50)
> - **Date:** 2026-05-05 (talk); video uploaded 2026-05-18
> - **URL:** https://paris2026.gosim.org/schedule/software-factory-stop-looking-at-the-code/ (+ video https://www.youtube.com/watch?v=MKuzoBG6NNk ; slides PDF "Marcin Zubrzycki.pdf" in the official GOSIM slides folder https://drive.google.com/drive/folders/17DVn9kgIGpevlCjdbnYenreikBjJzgWN ; speaker page https://paris2026.gosim.org/speakers/marcin-zubrzycki/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial. The full slide deck (39 pages, text extracted), the official abstract and the speaker bio were read. The video transcript could not be retrieved (YouTube caption download blocked from this environment), so the spoken content and any Q&A are missing. PDF page numbers are used instead of timestamps.
> - **Cited in:** landscape/01 §5 (Marcin Zubrzycki bullet); 06-source-matrix row "Enterprise maturity & industry talks"
> - **Content policy:** notes only (copyrighted; no license stated on the slides)

## Summary
A practitioner report from inside StrongDM/Delinea on working with **Attractor**, StrongDM's multi-agent orchestrator that "walks a graph of nodes" defined in a dotfile. Zubrzycki claims Attractor-driven, non-interactive development shipped a Google Spanner driver in 1 week (down from 2 months) and a protocol-aware MSSQL driver in 2 weeks (down from 4 months). He also reports one-shotting a compiler and numerical-analysis tasks. His thesis: keep humans out of the bulk-work loop, put them at the start (deciding *what* to build), and replace code reading with a **validator** that proves behaviour through scenarios and digital twins. The definition of done and the validation strategy are key. He lists clear limits: ideation, visual and frontend taste, and security review still need humans.

## Detailed notes
Structure follows the deck's four parts.

**Title and motivation (PDF pp. 2–4).** Title: Stop looking at the code, a Software Factory story. Results claimed: a Google Spanner driver built and released in 1 week (down from 2 months); a PBAC protocol-aware MSSQL driver in 2 weeks (down from 4 months); an academic-language compiler in one prompt (down from a couple of days); and one-shotting every academic assignment at his university.

**Part 01 – Approach to AI (pp. 5–10).**
- Initial principles: if you didn't write it, you can't test or document it. Don't mix human and agent communication (agents work better writing for agents). Let the agent own the entire repo, including its taste for abstractions. With the right constraints and enough time, agents compound correctness.
- What is still hard is *ideation*. The agent can't tell a good idea from a bad one, or a bug from a feature. Business context and customer knowledge matter. Marketing is not solved either.
- Approach: keep yourself out of the bulk-work loop. Be present at the start to set direction, then let agents execute. He calls this non-interactive development (points to factory.strongdm.ai).
- Anti-patterns: copy-pasting between agents, answering clarifying questions mid-build, *reading the code to decide if it's done*, and gathering or indexing web research by hand. The principle: anything you can read as tokens, the model can act on.

**Part 02 – Agentic loops (pp. 11–20).**
- A minimal agent loop in pseudocode. Agentic loops trade up-front specification of inputs and outputs for constraints placed on intent, tools and feedback quality.
- **Builder agent:** implementation is easy once a detailed spec exists, and design is the hard part. The builder shouldn't be answering questions, and humans shouldn't fight its implementation choices. Treat the loop like a person: what can it see, what can it change, how does it know it succeeded? Convert everything into tokens it can consume: compiler output and VM, logs, screenshots, traces, diffs, HTTP responses, DB state, browser console, previous failed attempts, flaky behaviour over time, related incidents, recently changed files.
- **Validator agent:** trust no one. Use a duck-typing philosophy. Go from tests to **scenarios**: each scenario is a user story that agents empirically confirm users can complete. Design apps to be agent-operable through a CLI, and demand proof of work to fight reward hacking. Examples: screen-reader agents for accessibility; for drivers, give server, client and driver and compare results; for compilers, compile, run and compare outputs; for SDK ports, provide several clients plus the server.
- **Digital twin for integrations:** agents build a "good enough" replica of the external service, semantically ported from captured wire data. These are better-than-mocks replicas, desirable before but uneconomic until now, and they remove API cost and rate-limit concerns.
- **Validation is the hard part.** For the driver example, the builder may not declare success. The validator must prove that the driver connects, authenticates, runs queries, preserves types, handles errors, survives bad input, and matches official client behaviour.

**Part 03 – Orchestration (pp. 21–34).**
- **Attractor** is pitched as Claude Code plus more, and as glue. It removes the human as the message bus between agents and spawns and kills agents the way Claude restarts LLM calls. It consumes a prompt in the form of a **dotfile** (graph), works as an agentic OS, acts as a definition-of-done machine and abstracts away implementation.
- **Filesystem as memory and context management:** index system documentation hierarchically (`docs/L1-<system>/…/L2-<subsystem>/…`) with more/less-info levels, manage context in real time, and spawn a fresh agent with exactly-zoomed context for each step. Also save and index logs and an `inspirations/` folder.
- **Roles:** the Researcher compiles prior research and runnable experiments and downloads existing implementations. The Specialist uses different providers for their strengths (Gemini for search, Grok for real-time data, Claude/Codex for building) and synthesises. The Maintainer runs CI after the build and resolves merge conflicts. The Lumberjack cuts useless relay work. Core roles are Builder, Validator and Documenter. Advanced roles are Interviewer, Researcher and Planner.
- The usual flow: 0 research → 1 build → 2 validate → 3 judge → 4 document learnings (leave traces, maybe update the plan). The dotfile is generated per "campaign", and roles can be mixed and matched. Example dotfiles: "develop driver", "do a computer science assignment".
- Build your own attractor: ask Attractor to build the feature itself. It grows with you.
- Turn the knob to 11: run it on a server, link it to tickets, and reuse dotfiles for recurring task types.

**Part 04 – Observations (pp. 35–38).**
- Models have been good enough for a while. The Claude Code-style harness is the milestone after base LLMs, turning unreliable components into a reliable system. Real programming shifts to writing the ticket and choosing the workflow.
- Problems: agents won't learn for you, so you still need to be smarter than the agent. Visual/frontend taste needs a human designer. Security needs a human to enumerate attack vectors before release.
- Takeaways: definition of done is key; validation strategy is key; build to be testable by agents; invest in yourself; stop looking at the code means just use the thing when the agent is done; this works when code is not the end product; at some level the job stays the same.

## Key quotes
- p. 8 "Approach": "the agent is unstoppable at do. It is hopeless at what."
- p. 9 "Things you shouldnt be doing": "If you can read the tokens, the model can act upon them"
- p. 20 "The hard part: Validation": "The builder is not allowed to say 'the driver works.'"
- p. 36 "Observations": "Real programming still happens! it shifts to writing the ticket + picking the appropriate workflow"
- p. 38 "Takeaways": "Definition of done is key"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Marcin Zubrzycki (Delinea), GOSIM Paris 2026 | Confirmed: GOSIM Paris 2026, 5 May, Agentic OS & App track. Bio: Software Engineer at Delinea (formerly StrongDM). | ✅ confirmed |
| A "technical report" on using StrongDM's *Attractor* | It is a 30-minute conference talk with slides, a practitioner experience report rather than a written technical report. | ⚠️ differs (format) |
| Attractor as an "executable graph orchestrator" | Abstract: a multi-agent orchestrator that walks a graph of nodes. Slides: it consumes a dotfile, spawns and kills agents, acts as a definition-of-done machine. | ✅ confirmed |
| Used for "unattended development of database drivers" | Spanner driver in 1 week (down from 2 months); PBAC protocol-aware MSSQL driver in 2 weeks (down from 4 months); non-interactive development. | ✅ confirmed |
| …"and numerical algorithms" | The abstract mentions complicated numerical-analysis algorithm tasks. The slides add compiler development and university assignments. | ✅ confirmed (plus compilers, not in our docs) |

## Relevance to our framework
- **Verification plane (strongest input):** a builder/validator split, *scenarios* as user-story-level proof of work, and **digital twins** of external services as affordable "Mocks++". These are concrete patterns for our verification funnel and anti-reward-hacking design. A checklist-style validator-must-prove list per artefact type (e.g. drivers) is a reusable template.
- **Control plane:** a graph/dotfile-defined workflow per campaign, with roles as reusable nodes (Researcher, Specialist, Builder, Validator, Maintainer, Lumberjack, Documenter). The definition-of-done-machine framing matches our workflow-spec ideas.
- **Context/knowledge plane:** hierarchical L1/L2 documentation with zoom levels, a fresh agent per step with curated context, and indexed logs and inspirations.
- **Human role:** humans at the front (ideation, requirements) and at security and visual-design gates. Not at code reading. This supports a governed-autonomy position, with explicit exceptions our docs should record (security review, frontend taste).
- Cross-reference: `guides-and-research/strongdm-attractor-nlspecs-and-software-factory.md` for Attractor's own spec.
