# CodeScene documentation: "Technical Debt" (hotspots), "Change Coupling", "Knowledge Distribution", "Risk Analysis" and "Modus Operandi"

> **Source record**
> - **ID:** S-248
> - **Author / org:** CodeScene AB (behavioural code analysis; founded on Adam Tornhill's work, see S-247)
> - **Type:** platform documentation (folder: `platforms/`)
> - **Date:** living docs, version 7.5.21 (© 2026) at retrieval
> - **URL:** https://docs.enterprise.codescene.io/latest/guides/technical/hotspots.html ; https://docs.enterprise.codescene.io/latest/guides/technical/change-coupling.html ; https://docs.enterprise.codescene.io/latest/guides/social/knowledge-distribution.html ; https://docs.enterprise.codescene.io/latest/guides/pm/risk.html ; https://docs.enterprise.codescene.io/latest/guides/social/modus-operandi.html (also glanced at `ai-assistant/index.html`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the five pages were read in full as text, but figures (screenshots) were not seen; the "Modus Operandi" page was read only to its first section; the Off-Boarding Simulation, X-Ray and Code Health pages were not read
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted)

## Summary
CodeScene turns git history into prioritised risk: **hotspots** (where development activity concentrates) combined with **code health** give "technical debt friction", i.e. bad code that the team actually works in, which is where refactoring pays off. **Change coupling** shows files that change together (by commit, by author within a time window, or by ticket ID across repositories). **Knowledge distribution** shows knowledge islands, code by former contributors and coordination bottlenecks, and compares them with `CODEOWNERS`. **Commit risk** scores each commit 1–10 from its size and diffusion and the author's experience in this codebase. The docs repeatedly stress that the history, not just the snapshot, decides what matters.

## Detailed notes

### Hotspots and technical debt friction
- Most development activity lands in relatively few modules; a hotspot analysis finds where the team spends its time. Priority comes from activity, severity from code health: low health in a hotspot is expensive, low health in stable code has lower priority.
- "Technical Debt Friction" intersects unhealthy code with high activity; the docs argue static analysis alone produces long, wasteful lists, while this view adapts as focus moves.
- Refactoring targets are ranked by change frequency and low health, then raised if the hotspot must change with many other modules, involves developers from several teams, or is a coordination bottleneck. Red targets first, then yellow.
- Hotspots have three named uses: maintenance priorities for developers, **code review candidates**, and starting points for exploratory testing.
- **Defects:** a Defect Density view links hotspots to bug fixes. Defects come either from a PM tool's issue types or from **commit-message patterns** (a default heuristic, overridable). A dashboard example: prioritised hotspots were 1.2% of the code, took 12.5% of development effort and held 45% of fixed bugs (an example from the docs, not a study).
- Clusters of hotspots may indicate a whole component under heavy change. Views can be filtered by team or author.

### Change coupling
- Two modules are coupled in time if changed in the same commit, by the same programmer within a time window, or if their commits reference the same ticket ID. Ticket-level coupling is weaker but is the only way to see coupling **across repositories** (e.g. microservices), since separate repos never share a commit.
- Coupling is neither good nor bad: a file coupled to its test is a positive sign; widespread coupling suggests tightly coupled logic. Compare actual coupling with the intended architecture and investigate deviations.
- Trend colours show whether a dependency is strengthening, weakening or stable. A team overlay groups components by their main contributing team, exposing dependencies that cross team boundaries (coordination costs).
- "Sum of coupling" ranks architecturally central files. The hotspot map uses a fixed 20% coupling threshold and no filters.
- Suggested cadence: change coupling is an advanced analysis, useful in retrospectives or as weekly architectural feedback.

### Knowledge distribution
- Questions answered: key-personnel risk (code in one head), low system mastery (impact of someone leaving), coordination bottlenecks (multiple teams in one module, linked to merge conflicts and defect density).
- Knowledge is measured from each developer's contributions over the **deep history** of each file, not the last snapshot (which reformatting or renames would distort); original authors keep some credit after a rewrite. The docs warn about biases in author data.
- Dashboard metrics: **code familiarity** (share of code known by the current team) and **knowledge islands** (share known by one developer).
- Risk categories: knowledge island in a complex hotspot (onboard another person), knowledge island in healthy code, complex code by former contributors (schedule learning time), multiple active developers (healthy).
- Knowledge maps are pitched as onboarding support ("deeper than a plain git blame"). Pair/mob programming needs configuration to split credit. Team-level maps require mapping developers to teams; measure team metrics from the last reorganisation date, and use a longer window for technical analyses (two separate time spans).
- **CODEOWNERS** is read and compared: ensure critical code has owners and every hotspot has a single, clear owner. Owners are notified on failed quality gates.
- Knowledge loss: code dominated by ex-developers is flagged; the same analysis can simulate a planned departure (off-boarding simulation, not read).

### Commit risk
- Each commit gets a risk score of 1–10 (≥7 flagged as high by default, configurable). The profile is learned per codebase from what a typical change looks like: amount of code changed, number of files, diffusion across subsystems, plus the author's experience in this codebase. The same change is riskier from a newcomer.
- Uses: early warnings to focus review and testing, and a rolling risk trend as delivery feedback.

### Modus operandi and AI
- "Modus Operandi" analyses commit-message trends to reveal how a team works; the docs say the information is imprecise but prompts the right questions.
- An early-access page offers connecting an AI assistant to CodeScene through an MCP server to ask about analysis results (only the index page was read).

## Key quotes
1. "Low code health in a development hotspot is expensive. Prioritize improvements here." (Technical Debt, "What is a Hotspot?")
2. "Change coupling in itself is neither good nor bad" (Change Coupling, "Understand Change Coupling")
3. "CodeScene looks more at how a commit looks than the changed code itself." (Risk Analysis)
4. "Experience mediates risk." (Risk Analysis)
5. "you want to ensure that there's a single owner for any hotspots in order to avoid diffusion of responsibility." (Knowledge Distribution, "Visualizing code owners")

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Onboarding 2b: "hotspots = churn × complexity" (docs/onboarding §1) | CodeScene defines hotspots by development activity (change frequency) and combines them with code health for priority, not raw complexity × churn | ⚠️ same idea, different formula: activity × (low) health |
| Onboarding 1b: "hotspots, coupled files and single-owner areas become suggested `Policy.areas` with stricter merge tiers" | CodeScene uses hotspots as code-review candidates, flags knowledge islands in hotspots as key-personnel risk, and wants a single owner per hotspot | ✅ consistent (CodeScene recommends, it does not enforce merge tiers) |
| Moderne Prethink commits hotspots as facts next to the code (S-225) | CodeScene keeps them in its own service, now reachable from AI assistants over MCP | ✅ consistent pattern (facts exposed to agents) |

## Relevance to our framework
- **(a)–(d) in brief:** (a) hotspot × health ranking is the onboarding risk map; (b) areas and teams come from the `apps` map, `Policy.areas` and `CODEOWNERS`, not a new file; (c) ticket-level coupling links apps in separate repos; (d) history metrics are language-independent, only the health/complexity proxy needs per-language support (fall back to size or indentation when none exists).
- **Compute at onboarding:** per file and per area: change frequency (hotspot rank), a health or complexity proxy, coupling pairs (commit-level within a repo, **ticket-level across repos** for multi-app factories), knowledge metrics (main author share, knowledge islands, share by people no longer active, number of teams touching it), and a per-commit risk baseline (size, files, subsystems touched, author experience). Publish them as generated facts and as a short human report ranking the top risks.
- **Policy:** top hotspots with low health, knowledge islands in hotspots, and code by former contributors become suggested `Policy.areas` entries with `maxTier: full-review`; coupling across apps flags contract boundaries for the multi-app merge-order check. A per-change risk score (CodeScene style) can **raise** the review tier but never lower it, matching the spec's "a model may raise a change to more review, never lower it".
- **Routing:** compare mined ownership with `CODEOWNERS`; gaps (a hotspot with no owner or many owners) become onboarding PR suggestions, not silent edits. Main authors per area seed reviewer suggestions (F-003).
- **Context:** knowledge maps answer "who knows this?" and coupling answers "what else changes with this?" for the agent before it edits; agents must also be counted as authors, so the factory's own commits need an identity that the analysis can separate from humans (otherwise agent work erodes "code familiarity").
- **Skills:** hotspots tell the planning skill where to schedule refactoring and extra tests first (refactor before autonomous work in red hotspots); commit-message patterns let the analysis find bug-fix commits without a tracker.
- **Cross-app:** ticket-ID coupling is the practical way to see which apps change together, which feeds the "changes that span apps" design (one work item, linked PRs).
- **Fit with `.factory/`:** facts in `.factory/context/generated/`; suggested `Policy.areas` written into the onboarding PR for a human to accept. CodeScene itself could be an optional pack (via its MCP tools) for clients who already use it.
