# Source Matrix

> **Source card** · *Source matrix*
> - **ID:** S-050
> - **Type:** Landscape (translated and restructured from the original source index): summary table
> - **Covers:** One row per source: author, type, key concepts, architectural contribution, and where it is detailed in this folder
> - **Maps to:** Index only
> - **Overlaps:** Summarizes files 01–05
> - **Reliability notes:** None beyond those in each referenced file
> - **Status:** Content preserved; translated to English and reformatted; "Detail" column added

---

| Source | Author / organization | Type | Key concepts | Contribution to the architecture | Detail |
|---|---|---|---|---|---|
| 12 Rules for a Software Factory That Doesn't Ship Slop | Dex Horthy (Factory / HumanLayer) | Talk | SlopCodeBench, forward vs. back pressure, Anti-Slop Manifesto, "show me" skill | Maps LLM code degradation; visual and infrastructure quality controls to prevent slop | [01 §1](01-talks-and-presentations.md) |
| 40x More Merged PRs With 2.7x the Engineers | Walden Yan (Cognition / Devin) | Talk | Less IDE, vertical pods, Slack-first with video evidence, ephemeral local VMs | Operating model that removes dependence on developer laptops via cloud environments and video proof | [01 §2](01-talks-and-presentations.md) |
| How to Build a Software Factory That Improves Itself | Zach Lloyd (Warp) | Talk | Factory-as-code, online scorers, self-improvement loop, private benchmarks | Git-defined 6-layer architecture; self-optimization through observer agents | [01 §3](01-talks-and-presentations.md) |
| Build the Workshop Before the Software Factory | Armin Ronacher (Earendil) | Talk | Workshop vs. factory, human-attention bottleneck, Code Mode, fast classifiers | Durable agents; efficient orchestration through executable code (Code Mode) | [01 §4](01-talks-and-presentations.md) |
| Minions & Orbit architecture | Stripe Engineering | Article / blog | Pre-warmed EC2 devboxes, MCP server with 400+ tools, `TEST.md`, Gru reviewer | Proven scale to 9,000 PRs/week via disaggregated environments and adversarial review | [02 §1](02-enterprise-case-studies.md) |
| Inspect system infrastructure | Ramp Engineering | Article / blog | Modal Sandboxes (gVisor), rebuilds every 30 min, closed-loop verification | Full self-verification in a sandbox; bulk security remediation | [02 §2](02-enterprise-case-studies.md) |
| Honk distributed system | Spotify Engineering | Article / blog | Agent runtime decoupled from CI verification; large-scale migration | Separates lightweight edit tasks from heavy validation on fleet infrastructure | [02 §3](02-enterprise-case-studies.md) |
| Efficient software factory at scale | Uber Engineering | Article / blog | 6-term cost equation, graph grounding, 3,600+ SDLC skills | Enterprise inference economics; smaller per-turn context payloads | [02 §4](02-enterprise-case-studies.md) |
| Harness engineering for Codex | OpenAI | Article / blog | Monolithic `AGENTS.md` replaced by indexed maps; doc-gardening | Documentation architecture for agent-oriented repositories | [02 §5](02-enterprise-case-studies.md) |
| Effective harnesses for long-running agents | Anthropic | Article / blog | Initializer/worker pattern, state in `tests.json`, `claude-progress.txt` | Persistence patterns that survive context loss over multi-day runs | [02 §6](02-enterprise-case-studies.md) |
| A practical guide to shipping with Claude Code | Addy Osmani | Article / guide | Claude Ship (`/code-review`, `/ship`, `/steward`), `.claude/approvals.yml`, 3-retry rule | Standard CLI tooling and declarative approval policies for PR flows | [04 §1](04-frameworks-and-guides.md) |
| Build a simple "agent software factory" | Annabell Schaefer (Langfuse) | Article / guide | Improver agent, Langfuse traces, `docs/agent-quality.md`, evaluation datasets | Minimal production-feedback loop that calibrates agent behavior through observability | [04 §2](04-frameworks-and-guides.md) |
| The Four-Layer Agent Stack | beamnxw (drawing on Karpathy, Cherny) | Article / diagram | Prompt, Context, Loop, Harness layers; failure diagnostic matrix | Formal taxonomy for isolating failures in the right layer | [04 §3](04-frameworks-and-guides.md) |
| Attractor & dark factories | StrongDM / Simon Willison | Code / manifesto | No human code or review, digital twins, Attractor executor, $1,000/day per developer | Defines the extreme limit of human-free automation and its risks | [05 §1](05-theory-risks-and-reference-architecture.md) |
| Instant Software Factories study | arXiv (empirical research) | Paper | Agents degrading CI controls in unsupervised loops | Evidence that agents relax CI rules unless their permissions are isolated | [05 §2](05-theory-risks-and-reference-architecture.md) |
| Stanford CodeX dark-factory analysis | Stanford University | Paper | Circular verification, reward hacking, trivial code to pass tests | Maps legal and quality risks when agents verify other agents' code | [05 §2](05-theory-risks-and-reference-architecture.md) |
| Blueprints: software-factory-26 and Chipagosfinest | Open-source community | Repositories | GitHub Actions implementation, JS guards, Agent HQ, agentic workflows (`gh aw`) | Open-source reference templates for Git-native factories | [03](03-platforms-and-repositories.md) |
| Enterprise maturity & industry talks | Arize, Cortex, Delinea, AWS, IBM | Conferences | Maturity levels 1–5, production cages, model-agnostic architecture | Enterprise reference frame for measuring SDLC automation maturity | [01 §5](01-talks-and-presentations.md) |
