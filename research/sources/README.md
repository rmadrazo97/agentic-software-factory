# Sources

The **inputs** of our research. One record per source, each with a stable ID (`S-NNN`) that findings and ideas cite.

- New sources: follow the workflow in [../README.md](../README.md) and the [template](_template.md).
- **Primary** sources (talks, articles, papers, posts, platforms) are the authority. **Secondary** sources ([`ai-syntheses/`](ai-syntheses/)) are AI-generated summaries; where they disagree with a primary record, the primary record wins (see [F-002](../findings/F-002-primary-source-verification.md)).
- Content policy: this repo is **public**, so records hold paraphrased notes plus at most 5 short quotes. Full text only where the license allows it.
- Status: ✅ full content read · 🟡 partial (the record says what is missing) · 🔴 not found.

## Your original source list

| # | Your source | ID |
|---|---|---|
| 1 | Dex Horthy: *12 Rules for a Software Factory That Doesn't Ship Slop* | [S-002](talks/horthy-12-rules-software-factory.md) |
| 2 | Walden Yan: *40x More Merged PRs With 2.7x the Engineers* | [S-013](talks/yan-40x-merged-prs.md) |
| 3 | *AI Software Factory Deep Dive* (your Gemini chat) | ⏳ not shared; listed in [../inbox.md](../inbox.md) |
| 4 | Addy Osmani: *A practical guide to shipping with Claude Code* | [S-015](articles/addy-osmani-practical-guide-to-shipping-with-claude-code.md) |
| 5 | Annabell Schäfer: *Build a simple "agent software factory"* | [S-034](social/langfuse-annabell-schaefer-build-a-simple-agent-software-factory.md) |
| 6 | Armin Ronacher: *Build the Workshop Before the Software Factory* | [S-010](talks/ronacher-build-workshop-before-software-factory.md) |
| 7 | beamnxw: *The Four-Layer Agent Stack* | [S-033](social/beamnxw-four-layer-agent-stack.md) |
| 8 | Langfuse loop diagram | Redrawn inside [S-034](social/langfuse-annabell-schaefer-build-a-simple-agent-software-factory.md) |

## Talks and videos (`talks/`), 13

| ID | Source | Status |
|---|---|---|
| S-001 | [The 5 levels of the AI software factory for enterprises (Cortex EVOLVE 2026 keynote)](talks/cortex-five-levels-enterprise-ai-software-factory.md) | 🟡 |
| S-002 | [12 Rules for a Software Factory That Doesn't Ship Slop](talks/horthy-12-rules-software-factory.md) | ✅ |
| S-003 | [Software Engineering Is Becoming Factory Engineering (slides: "Self-Improving Software Factories: The New Open Source Model")](talks/lloyd-factory-engineering-open-source.md) | ✅ |
| S-004 | [How to Build a Software Factory That Improves Itself](talks/lloyd-software-factory-improves-itself.md) | ✅ |
| S-005 | [Software Factory: Stop Looking at the Code](talks/marcin-zubrzycki-software-factory-stop-looking-at-the-code.md) | 🟡 |
| S-006 | [Harness Engineering: Building the Production Cage for Powerful Domain Agents](talks/mike-chambers-harness-engineering-production-cage.md) | ✅ |
| S-007 | [Patrick Collison on Claude Code at Stripe](talks/patrick-collison-claude-code-at-stripe.md) | 🟡 |
| S-008 | [Practitioner content: harness guides and critiques of unattended factories](talks/practitioners-harness-guides-and-critiques.md) | 🟡 |
| S-009 | [How Ramp engineers work with AI agents at every step (+ Geoff Charles, "What product looks like when coding is solved")](talks/ramp-how-engineers-work-with-ai-agents.md) | 🟡 |
| S-010 | [Build the Workshop Before the Software Factory (slides: "The Software Atelier")](talks/ronacher-build-workshop-before-software-factory.md) | ✅ |
| S-011 | [Stripe's Minions now ship 9,000 pull requests a week](talks/stripe-orbit-minions-9000-prs-talk.md) | 🟡 |
| S-012 | [Harnesses in AI: A Deep Dive](talks/tejas-kumar-harnesses-in-ai-deep-dive.md) | ✅ |
| S-013 | [40x More Merged PRs With 2.7x the Engineers](talks/yan-40x-merged-prs.md) | ✅ |

## Articles, blog posts and guides (`articles/`), 16

| ID | Source | Status |
|---|---|---|
| S-014 | [Comprehension Debt - the hidden cost of AI generated code.](articles/addy-osmani-comprehension-debt.md) | ✅ |
| S-015 | [A practical guide to shipping with Claude Code](articles/addy-osmani-practical-guide-to-shipping-with-claude-code.md) | ✅ |
| S-016 | [Effective harnesses for long-running agents](articles/anthropic-effective-harnesses-long-running-agents.md) | ✅ |
| S-017 | [No AI Slop: A Manifesto (slopmanifesto.com)](articles/horthy-slop-manifesto.md) | ✅ |
| S-018 | [Introducing Warp Factories - open, flexible infrastructure for building your software factory](articles/lloyd-introducing-warp-factories.md) | ✅ |
| S-019 | [Introducing Factory Benchmarks / WarpBench: Measuring Coding Agents](articles/lloyd-warp-factory-benchmarks.md) | ✅ |
| S-020 | [Harness engineering: leveraging Codex in an agent-first world](articles/openai-harness-engineering.md) | ✅ |
| S-021 | [Why We Built Our Own Background Agent (Ramp Inspect)](articles/ramp-inspect-background-agent.md) | ✅ |
| S-022 | [We proactively fixed ~100 security issues in 6 days with 0 humans](articles/ramp-security-agents-100-vulnerabilities.md) | ✅ |
| S-023 | [What is Codemode](articles/ronacher-what-is-codemode.md) | ✅ |
| S-024 | [How StrongDM's AI team build serious software without even looking at the code](articles/simon-willison-strongdm-software-factory.md) | ✅ |
| S-025 | [Spotify's background coding agent "Honk" (blog series Parts 1–4, plus QCon London 2026 talk)](articles/spotify-honk-background-coding-agents.md) | ✅ |
| S-026 | [Built by Agents, Tested by Agents, Trusted by Whom?](articles/stanford-codex-built-by-agents-tested-by-agents.md) | ✅ |
| S-027 | [Minions: Stripe's one-shot, end-to-end coding agents (Parts 1 and 2)](articles/stripe-minions-blog-series.md) | ✅ |
| S-028 | [Attractor (NLSpecs) and "Software Factories And The Agentic Moment"](articles/strongdm-attractor-nlspecs-and-software-factory.md) | ✅ |
| S-029 | [Running a Software Factory Efficiently at Uber Scale](articles/uber-efficient-software-factory.md) | ✅ |

## Papers (`papers/`), 2

| ID | Source | Status |
|---|---|---|
| S-030 | [Instant Software Factories](papers/jiang-lysenko-instant-software-factories.md) | ✅ |
| S-031 | [SlopCodeBench: Benchmarking How Coding Agents Degrade Over Long-Horizon Iterative Tasks](papers/orlanski-slopcodebench.md) | ✅ |

## Social posts (X) (`social/`), 3

| ID | Source | Status |
|---|---|---|
| S-032 | [Boris Cherny on self-verification loops (X post)](social/anthropic-bcherny-self-verification-loops-x-post.md) | 🟡 |
| S-033 | [Context vs Prompt vs Loop vs Harness Engineering: The Four-Layer Agent Stack](social/beamnxw-four-layer-agent-stack.md) | ✅ |
| S-034 | [Build a simple "agent software factory"](social/langfuse-annabell-schaefer-build-a-simple-agent-software-factory.md) | ✅ |

## Platforms and repositories (`platforms/`), 10

| ID | Source | Status |
|---|---|---|
| S-035 | [8090 Software Factory®](platforms/8090.md) | 🟡 |
| S-036 | [Agentastic.dev: "The multi-agent IDE for your AI software factory"](platforms/agentastic.md) | 🟡 |
| S-037 | [Software Factory (Chipagosfinest/software-factory)](platforms/chipagosfinest-software-factory.md) | 🟡 |
| S-038 | [Cursor Cloud Agents (formerly Background Agents)](platforms/cursor-cloud-agents.md) | 🟡 |
| S-039 | [Devin (Cognition)](platforms/devin.md) | 🟡 |
| S-040 | [Factory (factory.ai): Droid, Missions and Factory for Enterprise](platforms/factory-ai-droids.md) | 🟡 |
| S-041 | [GitHub Copilot cloud agent ("coding agent"), Agent HQ, and GitHub Agentic Workflows (`gh aw`)](platforms/github-copilot-agents.md) | 🟡 |
| S-042 | [Mastra Factory](platforms/mastra-factory.md) | ✅ |
| S-043 | [Software Factory 26 (kore4lyf/software-factory-26)](platforms/software-factory-26.md) | ✅ |
| S-044 | [Warp Factories (and the Oz / Automation Platform beneath it)](platforms/warp-factories.md) | ✅ |

## Secondary: AI syntheses (`ai-syntheses/`), 12

The research documents you provided (generated with Gemini from your original sources). Kept as-is for traceability; **don't cite their numbers**. Use the primary records instead.

| ID | Document | Kind |
|---|---|---|
| S-045 | [Talks and Presentations](ai-syntheses/landscape/01-talks-and-presentations.md) | Landscape index |
| S-046 | [Enterprise Case Studies](ai-syntheses/landscape/02-enterprise-case-studies.md) | Landscape index |
| S-047 | [Platforms and Reference Repositories](ai-syntheses/landscape/03-platforms-and-repositories.md) | Landscape index |
| S-048 | [Frameworks and Practical Guides](ai-syntheses/landscape/04-frameworks-and-guides.md) | Landscape index |
| S-049 | [Theory, Risks and Reference Architecture](ai-syntheses/landscape/05-theory-risks-and-reference-architecture.md) | Landscape index |
| S-050 | [Source Matrix](ai-syntheses/landscape/06-source-matrix.md) | Landscape index |
| S-051 | [Agent Specs, Role Definitions, and Factory Soul: The Autonomous Engineering Constitution](ai-syntheses/deep-dives/agent-design/agent-specs-and-constitution.md) | Deep dive |
| S-052 | [Skill Authoring & Lifecycle Architecture in Autonomous Software Factories](ai-syntheses/deep-dives/agent-design/skill-authoring-and-lifecycle.md) | Deep dive |
| S-053 | [Git & Version History Management in Autonomous Software Factories](ai-syntheses/deep-dives/delivery-workflow/git-and-version-history.md) | Deep dive |
| S-054 | [The Economics of Autonomous Engineering: ROI in AI Software Factories (v3)](ai-syntheses/deep-dives/economics/roi-and-maintenance-economics.md) | Deep dive |
| S-055 | [Living Context & Scheduled Sweeps: The Evolving Quality Flywheel](ai-syntheses/deep-dives/observability-and-learning/living-context-and-trace-sweeps.md) | Deep dive |
| S-056 | [Production Tracing & Observability in Autonomous Software Factories](ai-syntheses/deep-dives/observability-and-learning/production-tracing.md) | Deep dive |

## Known limitations

- **YouTube transcripts** can't be downloaded from the cloud environment (bot check). Talks were covered through official transcripts (ai.engineer), slides and companion posts. To complete a 🟡 talk, paste its transcript and the record is updated.
- Images embedded in originals are generally not inspected unless you provide them.
