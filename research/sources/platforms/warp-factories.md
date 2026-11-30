# Warp Factories (and the Oz / Automation Platform beneath it)

> **Source record**
> - **ID:** S-044
> - **Author / org:** Warp (Denver Technologies, Inc.)
> - **Type:** product page (product docs) + repository (examples)
> - **Date:** Oz launched 2026-02-10 (press release); Factories docs undated, current as retrieved
> - **URL:** https://docs.warp.dev/factories/ (+ https://docs.warp.dev/factories/how-factories-work/, https://docs.warp.dev/factories/factory-as-code/, https://docs.warp.dev/factories/self-hosting/, https://docs.warp.dev/factories/zero-data-retention/, https://docs.warp.dev/factories/measure-and-improve/scorers/, https://docs.warp.dev/factories/measure-and-improve/self-improvement/, https://docs.warp.dev/support-and-community/plans-and-billing/plans-pricing-refunds/, https://www.warp.dev/newsroom/2026/2/10/warp-launches-oz-the-orchestration-platform-for-cloud-coding-agents, https://github.com/warpdotdev/warp-factory-examples)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (docs pages fetched as Markdown via the `.md` suffix; examples README read via raw.githubusercontent.com). Per-backend self-hosting sub-pages and the public price list on warp.dev/pricing were not read.
> - **Cited in:** landscape/03 (row "Warp Factories")
> - **Content policy:** notes only (copyrighted product docs). The examples repository is MIT-licensed; only its example list is summarized.

## Summary
Warp Factories is Warp's product for running a team's "software factory": a standing team of cloud agents ("workers") attached to a set of repositories, coordinated by a "foreman" and a declarative workflow ("Blueprint") with human gates. It is built on Warp's Automation Platform (the cloud-agent platform launched in February 2026 as **Oz**; the docs now include a "Transitioning from Oz" page, so Oz appears to have been folded into or renamed under the Automation Platform / Factories branding). A factory is fully declarable as code: a versioned tree of YAML and Markdown files rooted at `factory.yaml` that can live in a customer-owned GitHub repository and be changed via PR with schema-validated checks. It ships LLM-judge "Scorers", benchmarks, and a Self-improvement loop that opens PRs against application code *or the factory definition itself*. This is the closest commercial match to our "factory-as-code" concept found so far.

## Detailed notes

### Product naming and lineage
- **Oz** (press release, 2026-02-10): "the orchestration platform for cloud coding agents". Run hundreds of cloud agents in parallel; schedule recurring jobs (flag cleanup, doc updates, security checks, incident response); build apps on top of agents. Agents run in sandboxed, Docker-based cloud environments with multi-repo changes; every run yields a shareable link and audit trail available via CLI/API behind access control. Environments could run on Warp infrastructure or be self-hosted by enterprise customers.
- Current docs: "Warp Factories" (team workflows) and standalone cloud agents both run on the **Automation Platform** (CLI is still called the `oz` CLI; self-hosted worker binary is `oz-agent-worker`).
- The Warp terminal client itself is now open source in `warpdotdev/warp` (AGPL v3, with UI crates MIT); the Factories control plane is a hosted service (no source found).

### Core concepts (overview + "How Warp Factories work")
- **Work item**: one request (issue, support thread, PR, scheduled job, Factory MCP task); keeps source context from intake to handoff.
- **Foreman**: coordinates the top-level workflow, delegates stages to workers, relays questions and answers through the originating tool (Slack, Linear, etc.). The foreman shares the factory's handle (factory `payments` -> `@payments`).
- **Workers**: configured agents, each with model, harness, instructions, skills. Five default agents are created per factory (per examples repo).
- **Blueprint**: defines stages, what happens in each, who does the work, transitions (prose conditions evaluated by the coordinating worker), and **gates** where a human decides. Default lifecycle: Intake -> Triage -> (Planning -> human plan approval) -> Building -> Reviewing (advisory verdict, loops back for revision) -> Human handoff -> Complete/Cancelled (completion only after merge notification). Concept diagram shows the loop triage, spec, implement, review, verify, ship, monitor.
- **Default human checkpoints**: approving the spec, answering questions (foreman asks instead of guessing), merging. Docs stress that workflow policy does not grant merge access; branch protection and repository permissions enforce human-only merges.
- **Work sources**: Slack, Microsoft Teams, GitHub, GitLab, Azure DevOps, Linear, Jira; custom webhooks, factory endpoints (API), scheduled automations; **Factory MCP** lets a local coding agent send work to a factory, take it over locally, and hand it back.
- **Sizing guidance**: one factory per set of repositories that ship together; do not split the same repos across factories by team; specialize with custom workers and skills instead.

### Factory definition as code
- A factory definition is a versioned tree rooted at `factory.yaml`, with `agents/<name>/agent.md` (or `workers/<name>/worker.md`), `automations/<name>/automation.md`, `runners/<name>.yaml`, `routers/<name>.yaml` (complexity- or prompt-based model routing), `benchmarks/<suite>/suite.yaml` + `tasks/*.yaml`, `scorers/<name>/scorer.md`, `skills/` (incl. `SKILL.md`), `webhooks/<name>.yaml`, and MCP server declarations.
- `factory.yaml` fields include `blueprint`, `credentialStrategy`, `automations`, `codeForges`, `repositories`, `secrets`, `networkPolicy` (factory/agent scope, deny-all outbound, built-in policies, Kubernetes support), `mcpServers`, `cloudProviders`, `integrations`, `scorerDefaults`, `selfImprovement`, `agentDefaults` (model, harness, workerHost, computerUseModel).
- Hosting: **Warp-managed** (default; editable in web app or by cloning its Git repo) or **GitHub** (paid plans; merges to the production branch update the factory; web app shows read-only view). Schema versions published as JSON Schema (`v1alpha1`) at app.warp.dev; validation via PR checks, a local/CI validator script, a Warp Agent `factory-files` skill, or Factory MCP.
- The definition repo stores configuration only; execution hosting and run-data storage are configured separately. Work items, runs and metrics live in the web app.

### Models, harnesses and neutrality
- Harness per agent: `oz` (Warp Agent), `claude` / `claude-code`, `codex`, `pi`. Third-party harnesses authenticate via managed secrets or (self-hosted) the worker environment. Examples repo has a multi-harness factory (Warp Agent coordinates, Claude Code implements, Codex reviews).
- Models: `model: auto` or explicit model IDs; team-managed BYOK keys and custom inference endpoints (e.g., Fireworks-hosted open models via `custom:<model>`). Personal device BYOK keys are not available to factory runs.
- Note: the `warpdotdev/warp` README states OpenAI is the founding sponsor of the open-source repo and that its agentic management workflows are powered by GPT models (this refers to the open-source project's own workflows, not a Factories restriction).

### Execution, sandboxes, sovereignty
- Every worker run is an ordinary cloud agent run. Default: Warp-hosted compute. **Enterprise**: managed self-hosting via `oz-agent-worker` (MIT-licensed repo) with Docker, Kubernetes (Job per task), Direct (on host), Command (dispatch to an external job API/queue) and One-shot Direct backends. Worker connects outbound only; **Warp still hosts the control plane** and retains control-plane data (configuration, run metadata, operational logs, billing).
- Transcripts, artifacts, prompt attachments default to Warp-managed storage; Enterprise admins can route selected categories to their own bucket.
- ZDR page: provider ZDR depends on model and whose provider account serves inference; Warp-managed inference has a provider ZDR policy for supported models; with customer keys/endpoints the customer must verify ZDR. Some factory features use models other than the worker's model; "contact Warp" if full coverage is required. Self-hosting execution does not establish ZDR or move run data.

### Measure and improve
- **Scorers**: LLM-judge evals of completed runs for selected agents; judge instructions, judge model, classification labels with scores, pass threshold, and a **sample rate** (automatic evaluation of a percentage of completed runs) plus on-demand scoring. Definable as files.
- **Benchmarks**: compare model/runner configurations on the same tasks (suites with starting repo refs and a correctness scorer).
- **Self-improvement**: per-Scorer; by default triggers after 25 distinct unreviewed failures for an agent or 7 days; groups failures into a follow-up run that proposes fixes to application code or the factory definition (prompts, skills, config) as PRs with a "Regressions addressed" section; one reviewer requested; nothing adopted without review.
- Factory dashboard: PR activity, autonomy, cycle time, cost.

### Plans and pricing
- Factories plans: **Start** (usage-based, Warp-hosted), **Scale** (monthly team subscription with shared included usage; third-party harnesses such as Claude Code/Codex; customer-owned definition repo), **Enterprise** (custom terms, advanced admin, customer-hosted infrastructure). Prices are on warp.dev/pricing (not read). Customer-supplied inference is billed by the provider but Warp platform and hosted-compute charges still apply.

### Examples repository (MIT)
`warpdotdev/warp-factory-examples` (schema `v1alpha1`): default agents; single-repo quickstart; SDLC issue-to-PR with scoring; multi-harness; code-review only; UI verification (browser, screenshots); common automations (CI failure triage, weekly dependency audit); self-hosted worker; Slack-to-PR; versioned GitHub skill; Linear-to-PR.

## Key quotes
1. "A factory is a team of cloud agents attached to a set of repositories." (docs search snippet / overview)
2. "A factory definition is a versioned tree of YAML and Markdown files rooted at `factory.yaml`." (Factory definition as code)
3. "Workflow policy does not grant merge access; repository permissions and branch protection control approval and merging." (Overview, Stages and checkpoints)
4. "Every proposal arrives as a pull request for your review; nothing is adopted on its own." (How Warp Factories work)
5. "Oz moves agents into the cloud so companies can run hundreds of agents safely and with full oversight." (Zach Lloyd, Oz press release)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Core focus: cloud factory infrastructure as code | Definitions are YAML/Markdown trees in Git (Warp-hosted or customer GitHub), PR-reviewed and schema-validated | ✅ confirmed |
| Model- and harness-agnostic | Harnesses `oz`, Claude Code, Codex, Pi; BYOK and custom endpoints (team-level) | ✅ confirmed (third-party harnesses need Scale or higher; personal BYOK not usable) |
| Defined in Git | Yes; GitHub-hosted definitions on paid plans, Warp-managed definitions are also cloneable Git repos | ✅ confirmed |
| Built-in online LLM scorers | Scorers are LLM judges that automatically evaluate a sampled percentage of completed runs | ✅ confirmed ("online" = sampled post-run evaluation, not in-loop) |
| Self-improvement loops | Self-improvement turns repeated Scorer failures into PRs against code or the factory definition, human-reviewed | ✅ confirmed |
| Data and inference sovereignty | Enterprise only: self-hosted execution, optional self-hosted storage of transcripts/artifacts, team BYOK/custom endpoints; control plane and control-plane data stay with Warp; ZDR depends on model/provider | ⚠️ partial; overstated if read as full sovereignty |
| Closed source | Factories control plane is hosted, no source found; but the Warp client (AGPL/MIT), the self-hosted worker (MIT) and examples (MIT) are open source | ⚠️ mostly true for the platform; nuance needed |
| Requires a cloud environment | Control plane is always Warp-hosted; execution can be self-hosted on Enterprise | ✅ confirmed (for control plane) |
| Oversized for individual developers | Not stated; there is a usage-based Start plan and a quickstart for a single repo | ⚠️ opinion, not in source |

## Relevance to our framework
- Direct precedent for **factory-as-code**: a typed, schema-versioned definition (Blueprint stages/transitions/gates, workers, skills, runners, routers, scorers, benchmarks, network policy) under PR review. Worth mirroring: separation of *definition* vs *execution host* vs *run-data storage*; prose-condition transitions; gates as first-class; model routers by complexity.
- **Governance plane**: merge authority deliberately left to branch protection, not workflow policy; foreman asks rather than guesses.
- **Evaluation/improvement plane**: sampled LLM-judge Scorers -> thresholded Self-improvement -> PRs against the factory itself, with traceability to failing runs. This is a concrete, shipping version of the "factory improves itself" loop.
- Sovereignty caveat for regulated clients: hybrid model (Warp control plane + customer workers) and ZDR is per-model/per-provider.
