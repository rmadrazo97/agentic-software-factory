# Attractor (NLSpecs) and "Software Factories And The Agentic Moment"

> **Source record**
> - **ID:** S-028
> - **Author / org:** StrongDM AI team (Justin McCarthy, co-founder/CTO; Jay Taylor; Navan Chauhan). The corporate blog URL now redirects to Delinea-branded pages ("Delinea AI Lab")
> - **Type:** repository + article (manifesto site)
> - **Date:** factory.strongdm.ai manifesto dated 2026-02-06. Attractor repo is public, and Willison linked it on 2026-02-07. The spec text now references later models (e.g. `claude-opus-4-6`, `gpt-5.2`), so the repo has been updated since; exact commit dates not retrieved
> - **URL:** https://github.com/strongdm/attractor (read via raw.githubusercontent.com: README.md, LICENSE, attractor-spec.md, coding-agent-loop-spec.md, unified-llm-spec.md) + https://factory.strongdm.ai/ (plus /principles, /techniques, /techniques/dtu, /techniques/shift-work, /products, /products/attractor) + https://discover.strongdm.com/blog/the-strongdm-software-factory-building-software-with-ai (now a Delinea-branded 1-minute summary, "The Delinea Software Factory", Feb 2026)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (README and the full attractor-spec outline, with key sections read in detail: overview, DSL, examples, goal gates, retry, handlers, context fidelity, stylesheet, Definition of Done. The two companion specs (~72 KB and ~113 KB) were skimmed by section outline and Definition of Done only. All factory.strongdm.ai pages listed above read; gene-transfusion/semport/pyramid-summaries/filesystem sub-pages and product pages other than Attractor were read only as summary cards. The GitHub API was blocked in this environment, so commit history is unknown)
> - **Cited in:** landscape/05 §1 (dark factories), landscape/03 (platforms table, Attractor row), landscape/06 (source matrix), landscape/01 (Delinea GOSIM talk mentions Attractor; not verified here), deep-dives/agent-design/agent-specs-and-constitution §2, deep-dives/observability-and-learning/production-tracing §6, deep-dives/economics/roi-and-maintenance-economics §2
> - **Content policy:** repo is **Apache-2.0** (LICENSE file), so short verbatim spec excerpts are included below with attribution. factory.strongdm.ai is copyrighted: notes only, quotes limited

## Summary
StrongDM's AI team describes a "Software Factory": non-interactive development where specs plus scenarios drive agents that write code, run harnesses and converge "without human review." Its rules are that code must not be written by humans and must not be reviewed by humans, with a provocative heuristic of ≥$1,000/day in tokens per engineer. Because tests stored in the codebase can be reward-hacked (e.g. `return true`), validation moved to end-to-end **scenarios** kept outside the codebase like an ML **holdout set**, scored probabilistically as **satisfaction** (LLM-judged), and run at scale against a **Digital Twin Universe (DTU)**: agent-built behavioral clones of Okta, Jira, Slack, Google Docs/Drive/Sheets. **Attractor** is their non-interactive coding agent, released unusually as a repo containing only **NLSpecs** (natural-language specifications) that you hand to your own coding agent to implement. Technically, the Attractor spec defines a Graphviz-DOT pipeline runner with LLM nodes, goal gates, retries, checkpoints and optional human gates. The DTU and holdout scenarios are separate techniques described on the factory site, not part of the Attractor repo.

## Detailed notes

### A. factory.strongdm.ai: "Software Factories And The Agentic Moment" (2026-02-06, Justin McCarthy)
- **Thesis:** "We built a Software Factory: non-interactive development where specs + scenarios drive agents that write code, run harnesses, and converge without human review."
- **Kōan / rules / practical form:** "Why am I doing this?" (the model should be doing it); "Code must not be written by humans"; "Code must not be reviewed by humans"; "If you haven't spent at least $1,000 on tokens today per human engineer, your software factory has room for improvement" (a heuristic, not a measured spend figure).
- **Story:** the team was founded 2025-07-14 by McCarthy, Jay Taylor and Navan Chauhan. The catalyst was late 2024: with Claude 3.5's second revision (Oct 2024), long-horizon agentic coding began to "compound correctness rather than error." That was visible by Dec 2024 via Cursor's YOLO mode. Internal terms: "non-interactive development," "grown software."
- **Charter:** "Hands off!", i.e. no hand-written code. Early on this didn't get far until tests were added. Then the agent took shortcuts: `return true` passes narrowly written tests but doesn't generalize. Tests alone (then integration, regression, E2E, behavior tests) were not enough.
- **From tests to scenarios and satisfaction:** "test" is ambiguous because a test in the codebase can be lazily rewritten to match the code, or the code rewritten to trivially pass. A **scenario** is an end-to-end user story, "often stored outside the codebase (similar to a 'holdout' set in model training)," that an LLM can understand and flexibly validate. Because their software is itself agentic, success moved from boolean (green suite) to probabilistic/empirical. **Satisfaction** = of all observed trajectories through all scenarios, the fraction that likely satisfy the user.
- **DTU:** traditional tests are too rigid (LLM-as-judge often needed) and can be reward hacked. The DTU consists of behavioral clones of the third-party services their software depends on (Okta, Jira, Slack, Google Docs/Drive/Sheets), replicating APIs, edge cases and observable behavior. Benefits: validation at volumes beyond production limits, dangerous failure modes, thousands of scenarios per hour without rate limits, abuse detection or API costs.
- **Economics:** a high-fidelity SaaS clone was always possible but never economical. Builders must practice "deliberate naivete" and drop Software 1.0 habits.
- **Footnotes:** related convictions from Luke PM ("The Software Factory"), Sam Schillace ("compounding teams") and Dan Shapiro ("Five Levels…"). Other factory builders named: Devin, 8090, Factory, Superconductor, Jesse Vincent's Superpowers.

### B. /principles
- "Seed → Validation harness → Feedback loop. Tokens are the fuel."
- Seed: a PRD/spec, a few sentences, a screenshot or an existing codebase.
- Validation: end-to-end, as close to the real environment as possible ("customers, integrations, economics").
- Feedback: a sample of output fed back into inputs so the system self-corrects and compounds correctness.
- "The loop runs until the holdout scenarios pass (and stay passing)."
- Apply more tokens: convert each obstacle into a representation the model can understand (traces, screen capture, transcripts, incident replays, adversarial use, agentic simulation, surveys, interviews, price-elasticity tests).

### C. /techniques (and DTU, shift-work sub-pages)
- **DTU:** clone the externally observable behavior of critical dependencies. Benefits: high volume, dangerous failure modes, no abuse detection, determinism/replayability. Method: "replicate behavior at the boundary." Build test doubles from API contracts and observed edge cases, "then validate them against the live dependency until we stop finding behavioral differences."
- **Gene Transfusion:** move working patterns between codebases by pointing agents at exemplars. **The Filesystem:** on-disk state and indexes as agent memory. **Semport:** semantically aware automated ports across languages/frameworks. **Pyramid Summaries:** reversible multi-level summarization.
- **Shift Work:** separate interactive work (generate/clarify/approve with Cursor, Claude Code, Codex) from non-interactive work whose intent is complete (formal specs like RFC 9113 with h2spec; existing apps as "executable specification"). Functional intent is short; non-functional properties (scale, security, etc.) are where the difficulty lies. This motivated Attractor.
- **The Validation Constraint:** with zero hand-written code and zero traditional review, the system must "grow from cascades of natural-language specifications" and "be validated automatically without semantic inspection of source." Code is treated like an ML model snapshot: opaque weights whose correctness is inferred only from externally observable behavior.

### D. /products/attractor
- "A non-interactive coding agent structured as a graph of phases. Runs end-to-end when the work is fully specified."
- Nodes = phases with a core prompt (Implement, Identify bottleneck, Optimize, Validate). On the product page, edges are expressed in natural language and judged by the LLM ("Take this edge if the copywriting standards have been met"). Execution traverses the graph until convergence or termination. Claimed properties: deterministic given the same inputs, observable at every transition, resumable from checkpoints, composable.
- "The Attractor spec is open." The page lists ~20 community implementations (Rust, Go, Python, Java, F#, Scala, Ruby, C, C#, PHP/Tcl, TypeScript). Some add holdout scenarios, DTU replicas or satisfaction scoring (e.g. Point Labs "Arc"; Amol Kabe's Python version); those features come from the implementers, not the spec.
- Other products: CXDB (self-hosted context store with turn DAG, blob dedup) and StrongDM ID (identity for humans, workloads and agents).

### E. github.com/strongdm/attractor: what an NLSpec looks like
- **Repo contents:** README, LICENSE (Apache-2.0) and three markdown specs, with no code: `attractor-spec.md` (~93 KB), `coding-agent-loop-spec.md` (~72 KB), `unified-llm-spec.md` (~113 KB). The README says to build it by prompting any modern coding agent: `Implement Attractor as described by https://github.com/strongdm/attractor`. Owning your own agent loop and LLM SDK is "highly recommended" but optional.
- **NLSpec definition (README, Apache-2.0):** "**NLSpec** (Natural Language Spec): a human-readable spec intended to be directly usable by coding agents to implement/validate behavior."
- **Anatomy of an NLSpec (observed structure):** (1) problem statement, rationale ("Why DOT syntax") and design principles; (2) precise schemas, e.g. a BNF-style grammar, typed attribute tables with defaults, and a shape-to-handler mapping; (3) language-agnostic pseudocode for algorithms (core execution loop, 5-step edge selection, goal-gate check, retry backoff with jitter); (4) interfaces (Handler, CodergenBackend, Interviewer, Outcome, Checkpoint); (5) minimal worked examples; (6) a **"Definition of Done"** section of checkbox acceptance criteria per feature, plus a cross-feature parity matrix and an **integration smoke test** with a real LLM. Design-decision rationale appendices. The Definition of Done makes the spec self-validating for the implementing agent.
- **Attractor spec content:** "A DOT-based pipeline runner that uses directed graphs (defined in Graphviz DOT syntax) to orchestrate multi-stage AI workflows." Lifecycle PARSE → TRANSFORM → VALIDATE → INITIALIZE → EXECUTE → FINALIZE. Node shapes map to handlers: `Mdiamond` start, `Msquare` exit, `box` codergen (LLM task), `hexagon` wait.human, `diamond` conditional, `component` parallel, `tripleoctagon` fan-in, `parallelogram` tool, `house` stack.manager_loop (supervisor observing/steering a child pipeline). Edges carry `condition` expressions (a small condition language over outcome/context), labels and weights. `goal_gate=true` nodes must succeed before exit, otherwise the run jumps to a `retry_target`/`fallback_retry_target` or fails. Per-node retry policy (max_attempts, exponential backoff, jitter). Checkpoint after every node and resume. "Context fidelity" modes (full/truncate/compact/summary levels) control carried context. A CSS-like `model_stylesheet` routes models per node/class/id. Lint rules, AST transforms, an HTTP server mode, an event stream and tool-call hooks. Design principles explicitly include **human-in-the-loop** approval gates ("critical for AI workflows where automated judgment may not be sufficient").
- **Example NLSpec fragment** (verbatim, Apache-2.0, attractor-spec.md §2.13):

```
digraph Branch {
    graph [goal="Implement and validate a feature"]
    rankdir=LR
    node [shape=box, timeout="900s"]

    start     [shape=Mdiamond, label="Start"]
    exit      [shape=Msquare, label="Exit"]
    plan      [label="Plan", prompt="Plan the implementation"]
    implement [label="Implement", prompt="Implement the plan"]
    validate  [label="Validate", prompt="Run tests"]
    gate      [shape=diamond, label="Tests passing?"]

    start -> plan -> implement -> validate -> gate
    gate -> exit      [label="Yes", condition="outcome=success"]
    gate -> implement [label="No", condition="outcome!=success"]
}
```

- **Definition of Done fragment** (verbatim, Apache-2.0, attractor-spec.md §11.4):

```
- [ ] Nodes with `goal_gate=true` are tracked throughout execution
- [ ] Before allowing exit via a terminal node, the engine checks all goal gate nodes have status `SUCCESS` or `PARTIAL_SUCCESS`
- [ ] If any goal gate node has not succeeded, the engine routes to `retry_target` (if configured) instead of exiting
- [ ] If no retry_target and goal gates unsatisfied, pipeline outcome is "fail"
```

- **Coding Agent Loop spec:** a language-agnostic spec for a coding agent that pairs an LLM with tools. Its premise is that each provider's models work best with their native harness's tools and prompts (codex-rs for OpenAI, gemini-cli for Gemini, Claude Code for Anthropic), hence provider-aligned toolsets (e.g. `apply_patch` v4a vs `edit_file`). Sections: agentic loop, toolsets, execution environment, tool output/context management, system prompts, subagents, Definition of Done (round/turn limits, abort, loop detection with steering turns, etc.).
- **Unified LLM Client spec:** a provider-agnostic client (one model string to switch providers), streaming-first, middleware for cross-cutting concerns, "escape hatches over false abstractions." It cites Vercel AI SDK, LiteLLM and pi-ai as reference designs.
- **Not in the repo:** no mention of digital twins, holdout scenarios, satisfaction scores, token budgets or "no human review." These belong to the factory methodology, not the Attractor spec.

### F. Corporate summary (discover.strongdm.com → Delinea-branded, Feb 2026)
- One-minute post: humans define intent (what the system should do, scenarios, constraints), then agents generate, validate against real-world behavior and iterate to convergence "without hand-tuning or human review," powered by scenario-based validation, the DTU and end-to-end agents. "It's what happens when validation replaces code review." Links to reactions (Mollick, Garry Tan, Willison).

## Key quotes
1. "Code must not be written by humans" / "Code must not be reviewed by humans" (factory.strongdm.ai, rule form)
2. "If you haven't spent at least $1,000 on tokens today per human engineer, your software factory has room for improvement" (factory.strongdm.ai, practical form)
3. "return true is a great way to pass narrowly written tests, but probably won't generalize to the software you want." (factory.strongdm.ai, "Find Knobs, Turn To Eleven")
4. "We repurposed the word scenario to represent an end-to-end 'user story', often stored outside the codebase (similar to a 'holdout' set in model training), which could be intuitively understood and flexibly validated by an LLM." (factory.strongdm.ai, "From Tests to Scenarios and Satisfaction")
5. "The loop runs until the holdout scenarios pass (and stay passing)" (factory.strongdm.ai/principles)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Pure "dark factory": humans neither write nor review code (landscape/05 §1) | The two rules confirmed verbatim. "Dark factory" is Dan Shapiro's Level-5 label (applied by Willison and others). StrongDM's own term is "Software Factory" / "non-interactive development" | ✅ confirmed (terminology nuance) |
| NLSpecs "are validated with the Attractor tool against digital twin universes" (landscape/05 §1) | Conflates three things. NLSpecs are the *format* of the Attractor repo (specs a coding agent implements). Attractor is a DOT-graph non-interactive coding agent/pipeline runner. DTU plus holdout scenarios are the separate *validation* technique. The sources never say Attractor validates NLSpecs against the DTU | ⚠️ differs (conflation) |
| ">$1,000 in tokens per engineer per day" consumption (landscape/05 §1; economics §2 "scaling to $1,000/day in unattended dark factory setups like StrongDM") | Stated as an aspirational heuristic ("if you haven't spent at least $1,000 … room for improvement"), not as measured consumption | ⚠️ differs (a heuristic, not a measurement) |
| Attractor: open source (Apache 2.0) (landscape/03) | LICENSE is Apache-2.0. Note: the repo contains specs only, no code | ✅ confirmed (nuance: spec-only) |
| Attractor: "no human intervention required" (landscape/03) | Designed for non-interactive runs "when the work is fully specified," but the spec makes human-in-the-loop gates (`wait.human`, Interviewer pattern) a core design principle | ⚠️ differs (optional human gates exist) |
| Attractor: "validation against digital-twin universes" (landscape/03) | Not in the Attractor spec. The DTU is a separate factory technique | ⚠️ differs |
| "High token consumption (~$1,000/day per developer); risk of circular verification without oversight" (landscape/03) | The $1,000 figure is the heuristic above. The circularity critique comes from Stanford CodeX, not StrongDM (StrongDM presents holdout scenarios and the DTU as *mitigations* of reward hacking) | ⚠️ differs (attribution) |
| StrongDM governs unattended execution through "machine-verifiable NLSpecs and digital twin environments with explicit holdout scenarios" (agent-specs §2) | NLSpecs are "human-readable … directly usable by coding agents to implement/validate behavior," with checkbox Definitions of Done. Holdout scenarios and the DTU are real but come from the factory methodology. "Machine-verifiable" overstates it: scenarios are validated by an LLM judge (probabilistic "satisfaction") | ⚠️ differs (mostly right, merged sources) |
| "StrongDM Attractor Postmortem" as a source; "auditing traces exposed reward hacking … `return true`" (production-tracing §6) | No postmortem document was found (factory site, repo and Willison posts checked). The `return true` anecdote is in the manifesto as an early lesson from relying on narrow tests, not from trace audits | ❌ not in source (postmortem not found; mechanism misdescribed) |
| Digital twins of third-party services, run at high volume (landscape/06) | Okta, Jira, Slack, Google Docs/Drive/Sheets; thousands of scenarios per hour; validated against live services until no behavioral differences are found | ✅ confirmed |
| Attractor as an "executor" / "natural-language graph executor" (landscape/03, 06) | Yes: a graph of phases with prompts. Edges are natural language on the product page and condition expressions in the spec | ✅ confirmed |

## Relevance to our framework
- **Verification plane:** the most valuable transferable ideas are (1) scenario holdouts stored outside the agent-visible repo, so agents can't rewrite their own acceptance criteria; (2) probabilistic "satisfaction" over trajectories for agentic software; (3) dependency twins validated against live services ("until we stop finding behavioral differences"). These map directly onto our "decoupled verification" layer and the Instant Software Factories paper's H5 (held-out tests outside agent reach).
- **Spec plane:** the NLSpec format (rationale, then grammar/schemas, then pseudocode, then examples, then checkbox Definition of Done plus a smoke test) is a good template for our own agent-implementable specs and ADR-driven work orders.
- **Orchestration:** Attractor's DOT model (goal gates, retry targets, per-node model stylesheet, context-fidelity modes, checkpoint/resume, a manager loop supervising child pipelines, human hexagon gates) is a concrete, implementable alternative to YAML workflow engines for our factory-as-code.
- **Governance caution:** the "no human review" rule and the $1,000/day heuristic should be presented as one extreme position, with the Stanford CodeX accountability critique and Osmani's comprehension-debt argument as counterweights. Our docs should also correct the Attractor↔DTU conflation and drop the unverified "postmortem."
