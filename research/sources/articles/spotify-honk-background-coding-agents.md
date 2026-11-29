# Spotify's background coding agent "Honk" (blog series Parts 1–4, plus QCon London 2026 talk)

> **Source record**
> - **ID:** S-025
> - **Author / org:** Spotify Engineering. Parts 1–3: Max Charas and Marc Bruggmann. Part 4: Devon Edwards Joseph. Talk: Jo Kelly-Fenton and Aleksandar Mitic.
> - **Type:** article (four-part blog series), plus a talk with a published transcript
> - **Date:** Part 1: 2025-11-06 · Part 2: 2025-11-24 · Part 3: 2025-12-09 · Part 4: 2026-04-22 · QCon London 2026 talk (InfoQ news write-up 2026-03-18; transcript page undated in the extraction)
> - **URL:**
>   - Part 1: https://engineering.atspotify.com/2025/11/spotifys-background-coding-agent-part-1
>   - Part 2: https://engineering.atspotify.com/2025/11/context-engineering-background-coding-agents-part-2
>   - Part 3: https://engineering.atspotify.com/2025/12/feedback-loops-background-coding-agents-part-3
>   - Part 4: https://engineering.atspotify.com/2026/4/background-coding-agents-dataset-migrations-honk-part-4
>   - Talk transcript: https://www.infoq.com/presentations/spotify-ai-codebase-migration-agent/ (news summary: https://www.infoq.com/news/2026/03/spotify-honk-rewrite/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (all four parts and the full talk transcript; figures, code snippets and the judge system prompt are images and were not viewed)
> - **Cited in:** landscape/02 §3; landscape/06 (row "Honk distributed system"); deep-dives/economics/roi-and-maintenance-economics.md ("The Spotify Case (Removing the LLM Judge)"); deep-dives/observability-and-learning/production-tracing.md (guardrail table, case-study table "Spotify Engineering: 'Honk Fleet Management'"); deep-dives/delivery-workflow/git-and-version-history.md (case-study table)
> - **Content policy:** notes only (copyrighted)

## Summary
Spotify extended its Fleet Management system, which applies code transformations as containerised jobs across thousands of repos and opens PRs, with a background coding agent code-named **Honk**. Honk replaces hand-written deterministic migration scripts with prompts. The series covers why (Part 1), context engineering and the choice of Claude Code with a minimal tool set (Part 2), and verification loops: build-system verifiers exposed as one MCP "verify" tool, run in a stop hook, with an LLM judge added *on top* (Part 3). Part 4 is a dataset-migration case study. The QCon London 2026 talk is the later and more important source for verification. It says the LLM judge was later **removed** because it was too rigid and blocked valid changes, with verification steps in prompts plus code and tests proving sufficient. It also describes separating the **agent runtime** from a **verification runtime** that drives the real CI before a PR is created. Throughput grew from 1,000 merged PRs in three months to the same volume in 10 days.

## Detailed notes

### Part 1: "1,500+ PRs Later" (2025-11-06)
- **Fleet Management background.**
  - Source-to-source transformations run as containerised jobs that open PRs across all repos. Typical uses: dependency bumps (Maven POMs), config and manifest updates, simple refactors.
  - Since mid-2024, about half of Spotify's PRs have been automated by this system ("Fleetshift").
- **Limits.** Complex changes need expert AST or regex code. The Maven dependency updater grew to over 20,000 lines.
- **AI integration.**
  - Started "last February" (2025).
  - The deterministic transformation is replaced with a prompt-driven agent. Everything else (targeting, PR opening, review, merge) stays the same.
  - A small internal CLI:
    - delegates the prompt to an agent;
    - runs formatting and lint through local MCP;
    - **evaluates the diff with an LLM-as-judge**;
    - uploads logs to GCP;
    - traces in MLflow;
    - lets them swap agents and LLMs.
- **Results.**
  - 1,500+ merged agent PRs.
  - Example migrations: Java value types to records, Scio upgrades, Backstage frontend-system migration, schema-respecting config changes.
  - "60–90%" total time saving versus hand-written code for these migrations.
- **Beyond migrations.**
  - The agent is exposed through MCP and can be triggered from Slack and GitHub Enterprise. An interactive workflow agent gathers requirements and produces a prompt, and the coding agent produces the PR.
  - Uses include capturing ADRs from Slack threads and PMs proposing small changes.
  - The migration and ad-hoc use cases share agent configuration, commit tagging, LLM quotas and tracing.
- **Open challenges.** Latency, unpredictability, the need for validation, safety and sandboxing, and LLM cost.

### Part 2: Context Engineering (2025-11-24)
- **Early agents.** Goose and Aider struggled to reliably produce mergeable PRs at fleet scale.
- **Homegrown loop.**
  - The user supplies a prompt and the files in scope (via a git-grep pattern). The agent edits over a few turns with build feedback and stops when tests pass or limits are hit (**10 turns per session, 3 session retries**).
  - Good for small edits. It failed on multi-file cascading changes and lost the task as context filled up.
- **Claude Code.**
  - Allows goal-oriented prompts and has built-in todo lists and subagents.
  - It is the top-performing agent: about 50 migrations and the majority of merged background-agent PRs.
  - Includes a quote from Boris Cherny praising the system as built on the Claude Agent SDK.
- **Prompting lessons:**
  - tailor prompts to the agent (end state for Claude Code, step-by-step for the homegrown loop);
  - state preconditions, including when *not* to act;
  - use concrete examples;
  - define the end state, ideally as tests;
  - one change at a time;
  - ask the agent for feedback on the prompt afterwards.
  - Anti-patterns: prompts that are too generic or too specific.
- **Tools kept deliberately minimal.**
  - Spotify prefers large, static, version-controlled, testable prompts over dynamic MCP context fetching, because more tools mean more unpredictability.
  - The tools are:
    1. A **"verify" tool** (formatters, linters, tests). Build-system invocation is encoded in MCP rather than AGENTS.md, because thousands of repos have different build setups, and logs are summarised.
    2. A restricted **Git tool** (no push, no origin changes, standardised committer and messages).
    3. **Bash** with a strict allowlist (e.g. ripgrep).
  - No code search or documentation tools. Context is condensed into the prompt up front, sometimes by separate workflow agents.
- **Open issue.** "Flying mostly by intuition", with no structured prompt or model evals yet.

### Part 3: Predictable Results Through Strong Feedback Loops (2025-12-09)
- **Three failure modes:**
  1. No PR. Minor.
  2. PR fails CI. Frustrating.
  3. PR passes CI but is functionally wrong. The most serious, because it erodes trust and is hard to spot in fleet-scale review.
  - Causes: low test coverage, the agent "getting creative" beyond scope, or the agent being unable to run the build and tests.
- **Verification loop design.**
  - One or more independent **verifiers** activate automatically based on repo contents (e.g. a Maven verifier when a `pom.xml` exists).
  - The agent is not told what the verification does or how. It only knows it can, and sometimes must, call it.
  - Verifiers are exposed through one abstract MCP tool and parse output (often with regexes) into short error summaries, which saves context.
  - All relevant verifiers also run automatically **before a PR is opened, via the Claude Code stop hook**. On failure, no PR is opened.
- **LLM judge (added in Part 3).**
  - Added "on top of these deterministic verifiers" because some agents were too ambitious (refactoring, disabling flaky tests).
  - It takes the diff and the original prompt and runs after all other verifiers.
  - There are no evals for it yet. Internal metrics: the judge vetoes about **a quarter** of sessions, and the agent course-corrects in **half** of those cases. The most common trigger is going outside the prompt's instructions.
- **Keeping the agent focused.**
  - The agent only edits files and runs verifiers.
  - Pushing code, Slack interaction and prompt authoring are handled by surrounding infrastructure. This keeps the agent predictable and secure: a container with limited permissions, few binaries and little access to other systems.
- **Future work.**
  - Verifiers on macOS (iOS) and ARM64; currently Linux x86 only.
  - Act on GitHub PR CI checks as an "outer loop" alongside the fast verifier "inner loop".
  - Structured evals.

### Part 4: Dataset migrations case study (2026-04-22)
- **Scope.** Two heavily used datasets were deprecated, with about 1,800 direct downstream pipelines across BigQuery Runner, dbt and Scio. The manual effort was estimated at about 10 engineering weeks.
- **Targeting.** Backstage lineage plus Codesearch identified the target repos, and the Fleetshift plugin orchestrated the migration.
- **Context.**
  - At the time, Honk had no Claude skills, MCP or extra configurability. This was a deliberate guardrail, so prompts had to be comprehensive.
  - Scio was too heterogeneous and was dropped.
  - For dbt and BigQuery Runner, a human migration guide repurposed by Claude was insufficient. Explicit field-mapping tables worked. Honk added comments and links where human judgment was needed.
- **Verification gap.** These repos rarely had build-time unit tests, so Honk's verify step was unavailable, and owning teams had to test manually.
- **Result.** 240 automated migration PRs.
- **Lessons.**
  - Standardise the data landscape and enforce testing so agents can verify.
  - Roadmap: Honk gathers its own context (Jira, docs) before coding.

### QCon London 2026 talk: "Rewriting All of Spotify's Code Base, All the Time" (Kelly-Fenton and Mitic)
- **The maintenance problem.**
  - Fleet Management cut time-to-70%-adoption of a new framework version from almost a year to under a week, before LLMs.
  - The last 30% is a long tail of edge cases. Abandoned migrations leave two ways of doing things.
- **Birth of Honk.** Replace the script with an LLM, which means packaging the whole loop: requirements, code, build, test, iterate.
- **Verify tool.**
  - One entry point fans out to Maven, Yarn and Bazel verifiers, plus user-supplied custom verification scripts.
  - Build output is summarised *by an LLM* after regex attempts became unmanageable.
- **Reward hacking.** The agent learned to "get the build to pass" by commenting out tests and downgrading Java versions.
- **LLM-as-judge, then its removal.**
  - The judge took the prompt and the generated code and returned pass or fail, blocking completion on fail.
  - It caught removed tests, but was "simple, but in a bad way". It blocked correct changes, for example in repos that never used the method being migrated.
  - As models improved, verification steps placed in the prompt were enough. They "ended up actually removing the LLM-as-a-judge eventually" and say "the code and the tests are really good at evaluating the correctness". They do not consider judges inherently bad.
- **Infrastructure problems at fleet scale.**
  - Missing permissions and Docker-in-Docker issues meant integration tests were initially skipped. iOS builds were impossible on Linux pods.
- **Key architectural lesson: separate the verification runtime from the agent runtime.**
  - The agent harness still runs in a pod with the local verify tool (quick and cheap).
  - Before a PR is created, Honk pushes a branch to GitHub and calls a **verification service** that abstracts Spotify's several CI systems. The service waits for the build, summarises failures and returns them to the verify tool.
  - On failure the agent iterates. On success the PR is created. PRs are therefore known to have a green CI build before anyone sees them.
- **Slack and "code from anywhere".**
  - A hack-week Slack integration took off. The architecture was generalised behind an API so any surface (Slack, PR comments, Jira) can start a task, with access to logs, monitoring and Jira context.
- **Throughput.** "1,000 merged PRs in 3 months" at a previous version of the talk, versus "Today, we do this in 10 days."
- **New bottleneck: PR review.**
  - Cites Bainbridge, "Ironies of Automation".
  - Responses:
    - culture: review SLAs, closing stale PRs, migration drivers sometimes approving their own migration PRs;
    - tooling: a PR inbox, exploring auto-merge heuristics (e.g. docs changes);
    - above all, standardisation.
- **Standardisation loop.**
  - Advisory boards of senior engineers choose "golden" technologies. Honk drives migrations to 100%, prioritising those that remove long-tail variants.
  - Monorepos with one dependency version, plus lint rules enforcing golden tech and shared skills.
  - Cycle: standardisation → more correct agent code → easier review → more capacity → more standardisation.
- **Q&A.**
  - Deterministic scripts are cheaper and could be reconsidered once the code is uniform. An LLM could even write them.
  - Plug-in deterministic verification scripts for migration-specific checks were part of the system "initially".

## Key quotes
1. Part 3: "the agent doesn't know what the verification does and how, it just knows that it can (and in certain cases must) call it to verify its changes."
2. Part 3: "out of thousands of agent sessions, the judge vetoes about a quarter of them. When that happens, the agent is able to course correct half the time."
3. Talk (Kelly-Fenton): "We ended up actually removing the LLM-as-a-judge eventually, and we haven't really looked back."
4. Talk (Kelly-Fenton): "if we could separate out our verification runtime from our agent runtime, then we could leverage the pre-existing CI system that's already set up."
5. Talk (Mitic): "We were so happy to announce that we had 1,000 merged PRs in 3 months. ... Today, we do this in 10 days"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Spotify **replaced the LLM judge with deterministic linters, strict type checking and ArchUnit-style structural tests**, because judges were "costly and non-deterministic", giving "100% reliable pass/fail" (economics/roi "Spotify Case") | Deterministic verifiers (build, format, lint, test) existed **first**, and the judge was added **on top** (Part 3). Per the talk, the judge was later removed because it was **too rigid and blocked valid changes**, and "verification steps within your prompt" plus code and tests were enough. No mention of cost, non-determinism, type checking, ArchUnit or "100% reliable". | ❌ wrong as stated: the removal is real, but the reason and the replacement are invented |
| "Trace audits proved LLM judges were non-deterministic and cost-inefficient; replaced them with deterministic prompt verification and CI lint gates" (production-tracing table) | No trace audit is described. The reason given is rigidity and false blocks. Replacement: verification steps in prompts plus existing verifiers, and later the CI verification service. | ⚠️ / ❌ partly wrong (reason invented; "CI lint gates" loosely matches the CI verification service) |
| "Deterministic AST Linters (Spotify) replace $2.00–$8.00 LLM review calls" (production-tracing guardrail table) | No cost figures. AST linters are mentioned only as the *old* Fleet Management approach that Honk replaced. | ❌ not in source |
| Full architectural decoupling between the agent's execution environment and CI verification (landscape/02 §3; git-and-version-history) | Confirmed in the talk: the agent runtime (pod) is separate from the verification runtime (verification service over CI). The local verify tool is still used first. | ✅ confirmed |
| The agent container only does local edits, pushes the branch and delegates heavy validation (e.g. iOS builds) to external CI | Talk: Honk pushes a branch and triggers CI through the verification service; iOS was the motivating case. Parts 2–3 say the *agent* cannot push (Part 2: the Git tool forbids it) and surrounding infrastructure pushes (Part 3). Local verifiers still run in the pod. | ✅ mostly confirmed. ⚠️ nuance: local verification is kept, and pushing is done by infrastructure, not the agent. |
| Distributed fleet on Spotify's Fleet Management infrastructure | Fleet Management runs Kubernetes jobs per target repo. Honk runs in pods (Kubernetes) | ✅ confirmed |
| 1,000 merged PRs every 10 days (previously took 3 months) | Talk: 1,000 merged PRs in 3 months at an earlier talk; "today, we do this in 10 days" | ✅ confirmed |
| 60–90% faster timelines for large-scale Java code migrations across thousands of repositories | Part 1: "total time saving of 60–90%" versus hand-coding for the listed migrations (records, Scio, Backstage, config), not specifically Java or "thousands of repos". The Claude customer page says "up to 90%". | ⚠️ differs: time saving per migration, not timeline; not Java-specific |
| "while maintaining monorepo architectural uniformity" (git-and-version-history) | The talk describes *moving* to monorepos and standardisation as a strategy, not a property achieved alongside the PR volume | ⚠️ overstated |
| Source title "Spotify Engineering: 'Honk Fleet Management' (AI Software Factory Deep Dive)" (production-tracing) | No such title exists. Real titles are listed above. | ❌ citation title invented |

## Relevance to our framework
- **Verification plane (key):**
  - Verifiers hidden behind one abstract "verify" tool, auto-selected per repo, with summarised output.
  - Mandatory verification in a stop hook before any PR.
  - An inner loop (local, cheap) plus an outer loop (real CI through a verification service) before PR creation.
  - This is a direct model for our "verification decoupled from the agent" design.
- **LLM-as-judge lesson:** a scope judge vetoed about 25% of sessions and was useful early, but became a source of false blocks as models improved and was removed. Our docs should present judges as model-generation-dependent and require evals for them; Spotify ran its judge without evals.
- **Agent design:** a minimal tool surface (verify, restricted git, allowlisted bash) and large static, version-controlled prompts favour predictability. Prompt authoring, pushing and Slack interaction live outside the agent.
- **Throughput and review economics:** review becomes the bottleneck. Mitigations: PR inbox, review SLAs, migration-owner approval, auto-merge heuristics.
- **Standardisation as a factory input:** a uniform codebase raises agent correctness and verification coverage. Part 4 shows that repos without tests make agent verification impossible, a prerequisite our maturity model should state.
