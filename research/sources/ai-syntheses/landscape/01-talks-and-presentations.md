# Talks and Presentations

> **Source card** · *Talks & presentations*
> - **ID:** S-045
> - **Type:** Landscape (translated and restructured from the original source index)
> - **Covers:** Conference talks by Horthy, Yan (Cognition), Lloyd (Warp) and Ronacher, plus Stripe, Ramp, Delinea, IBM/AWS, Arize and others
> - **Maps to:** All planes; strongest on Control, Execution and Learning
> - **Overlaps:** Lloyd and Ronacher content is also summarized in `02-deep-dives/`
> - **Reliability notes:** Secondary summaries of videos; metrics are unverified (e.g. SlopCodeBench scores, 40x/2.7x)
> - **Status:** Content preserved; translated to English and reformatted

---

## 1. Dex Horthy — "12 Rules for a Software Factory That Doesn't Ship Slop"

- **Author:** Dex Horthy (former CEO and co-founder of HumanLayer, now part of Factory)
- **Venue:** AI Engineer

**Key concepts**
- **The 12-rule stack for software factories:** systematizes agentic automation through proven software-engineering principles, strict governance and continuous quality control.
- **SlopCodeBench:** a benchmark built with Gabe Waransky's lab at the University of Wisconsin. It measures how well language models *evolve* a codebase over time across checkpoints, scoring 200+ code-quality rules and metrics such as cyclomatic complexity. Saturation is currently very low (GPT-5.5 reaches 15%, Astra 16.3%).
- **Code-degradation ("slop") metrics:** empirical evidence of cumulative degradation by models, e.g. modern models writing Python 3 with obsolete Python 2 idioms, increasing use of `%s` formatting instead of f-strings, and forcing exceptions where tuples would do.
- **Forward pressure vs. back pressure:** *forward pressure* is the automated triggers that start work (routing feature requests and Sentry incidents straight into the factory). *Back pressure* is the containment that lets agents hill-climb autonomously (agentic code review, automated tests, formal linters, CI/CD checks) without blocking human flow.
- **Visual alignment and the "show me" skill:** an executable skill (>40,000 installs) that produces HTML mock-ups, tables and live charts so developers understand changes visually instead of reading long blocks of text.
- **Anti-Slop Manifesto (slopmanifesto.com):** written with Swyx, Philip and industry leaders (OpenAI, xAI, ZoomInfo). It states the core asymmetry of slop: generating a 1,000-line PR costs almost nothing, while the human cost of reviewing it stays constant. It values outcomes over volume, understanding over speed, and critical thinking over the model's first draft.

**Architectural contribution:** a robust agentic factory does not require reinventing software engineering. It applies existing safeguards (up-front planning based on "expected pain", feature flags such as LaunchDarkly/PostHog, a centralized design forge) combined with background verification agents.

---

## 2. Walden Yan (Cognition) — "40x More Merged PRs With 2.7x the Engineers"

- **Author:** Walden Yan (CPO and co-founder of Cognition, makers of Devin)
- **Venue:** AI Engineer

**Key concepts**
- **Throughput multiple:** a 40x increase in merged PRs over 12 months with only 2.7x growth in the engineering team (>10x productivity gain per engineer while maintaining architectural quality).
- **Vertical pods:** individual ticket assignment was dismantled in favor of small autonomous pods (2–3 engineers) backed by agent swarms. Each pod owns the full vertical: customer support, QA, product management and the Linear board.
- **Slack-only interaction with video evidence:** a fully unattended operating interface. Tickets and incidents are forwarded from Slack to Devin, which implements the fix in the cloud and replies with a recorded video of the working application, so nobody needs to open an IDE or inspect a local environment.
- **Isolated local environments in microVMs / Docker Compose:** cloud test environments were replaced by containers in isolated VMs. They run mocks of every third-party service and are rebuilt hourly from the main branch. Devin repairs VM snapshots on its own when a build breaks because of recent code changes.
- **Toward goal-driven agents:** a shift from fixed missions to continuous optimization goals, e.g. systematically reducing P99 latency, or reaching full iOS/Android parity autonomously over 44 days while merging 40–50 PRs per day.

**Architectural contribution:** an infrastructure blueprint in which video evidence and ephemeral isolated containers fully replace dependence on the developer's laptop.

---

## 3. Zach Lloyd (Warp) — "How to Build a Software Factory That Improves Itself" / "AI Software Factory Deep Dive"

- **Author:** Zach Lloyd (founder and CEO of Warp, former Principal Engineer at Google)
- **Venue:** AI Engineer / Warp

**Key concepts**
- **From local interactive prompting to a cloud factory:** local agents on a developer's machine carry security risk (they inherit the user's credentials) and governance gaps (no central audit).
- **Three infrastructure pillars:** the factory must be **open** (support for multiple frontier models and harnesses), **adaptable** (fits existing CI/CD) and **defined in code** (factory-as-code: workflows, skills, MCP servers and environments strictly versioned in Git).
- **AI sovereignty:** full ownership of input/output data, execution on your own compute and inference, and compliance with zero-data-retention (ZDR) policies.
- **Online scorers and the self-improvement loop:** evaluator agents (LLM-as-a-judge) analyze completed runs to detect failure patterns (e.g. redundant test generation). Observer agents aggregate those failures and propose automated PRs that fix the factory's own configuration.
- **Private benchmarks:** internal test suites built from real past tasks are used to evaluate models and map the cost-vs-correctness frontier, which drives dynamic model routing.
- **Specialized engineering roles:** the team splits into *product engineers* (build features through the factory) and *factory engineers* (platform engineers who optimize harnesses, context and tooling).

**Architectural contribution:** the design pattern for self-optimizing factories: closed evaluation loops in the cloud plus Git-versioned control repositories.

---

## 4. Armin Ronacher (Earendil) — "Build the Workshop Before the Software Factory"

- **Author:** Armin Ronacher (creator of Flask, co-founder of Earendil / the Pi agent)
- **Venue:** AI Engineer

**Key concepts**
- **Workshop (atelier) vs. factory:** build a high-precision workshop of tools for engineers before scaling to massive unsupervised automation.
- **Human attention as the primary bottleneck:** P90 autonomous run time per task grew from 2.5 to more than 14 minutes, while the number of prompts per human per day stayed flat (~120–190).
- **Harness stability vs. model progress:** the core Pi harness has not needed structural changes in a year. The dramatic performance gains came from progress in the underlying models.
- **Preventing *Wildwuchs* (uncontrolled sprawl):** a warning against the disorderly proliferation of unattended codebases, the loss of interoperable standards and fork fragmentation in open source.
- **Code Mode orchestration and fast classifiers:** the agent writes and runs JavaScript/Bash to orchestrate tool calls dynamically without saturating the context window. Ultra-fast classifier models (such as "Jeff") handle cheap, low-latency logic decisions.
- **Durable agents:** the harness can suspend and resume sessions and sandboxes to take advantage of flexible inference scheduling (flex scheduling).

**Architectural contribution:** durable agents and lightweight orchestration through executable code (Code Mode), prioritizing context discipline and long-term maintainability over unattended generation.

---

## 5. Additional industry talks

- **Patrick Collison (Stripe):** large-scale operational rollout of Claude Code across Stripe's global developer infrastructure.
- **Geoff Charles / Ramp engineers:** Ramp's mixed architecture, combining interactive IDE agents with background agents for the delivery cycle and automatic vulnerability remediation.
- **Marcin Zubrzycki (Delinea), GOSIM Paris 2026:** technical report on using StrongDM's executable graph orchestrator *Attractor* for unattended development of database drivers and numerical algorithms.
- **Tejas Kumar (IBM) and Mike Chambers (AWS), AI Engineer 2026:** deep dive on harness engineering: production cages, operational safety boundaries in VPCs, tool-call governance and context management in the cloud.
- **Arize Observe / Cortex EVOLVE 2026 keynote:** a 5-level maturity model for the enterprise software factory, and the shift of the bottleneck from generated code to SDLC delivery and verification flow.
- **Practitioner content:**
  - *Austin Marchese, ZazenCodes, Owain Lewis:* practical guides to building deterministic harnesses and integrating Claude Code and Codex.
  - *Joe Maddalone, DevSecOps.fm:* technical critique of unattended factories' risks, the erosion of junior engineers' learning, and the need to control *inputs* rather than only auditing *outputs*.
  - *Tessl (AI DevCon NYC):* discussions on preserving architectural design in "dark factories".
