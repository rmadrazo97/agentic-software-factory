# Factory docs: "Interaction Modes" (Normal, Spec and Mission Mode) and "Triage" automation

> **Source record**
> - **ID:** S-170
> - **Author / org:** Factory (product documentation, docs.factory.com, formerly docs.factory.ai)
> - **Type:** platform/repository (product docs) (folder: `platforms/`)
> - **Date:** unknown (living documentation; current as retrieved)
> - **URL:** https://docs.factory.com/autonomy-and-safety/specification-mode ; https://docs.factory.com/automations/triage (both read as `.md`; index via https://docs.factory.ai/llms.txt)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text of both pages read
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)
> - **Related records:** S-040 (Factory platform overview), S-110 (Factory Delegations in Slack/Teams), S-151 (Missions validation contract). This record covers only the **mode ladder** and the **Triage** intake automation.

## Summary
Factory gives each session one of three **Interaction Modes**, which map neatly onto request size: **Normal Mode** (do it now), **Spec Mode** (read-only research and a plan, then an approval call before any edit) and **Mission Mode** (an orchestrator with workers and validation milestones, for work "too large for a single linear session"). Spec Mode is recommended for architecture changes, migrations, security-sensitive work, or any task where you want to review the plan first; the request should state outcome, constraints, verification steps and patterns to follow. **Autonomy Level** (Off/Low/Medium/High) is a separate axis, chosen when the spec is approved and capped by org policy. Approved specs can be saved as dated markdown files in `.factory/docs`. Separately, the **Triage** automation ingests Linear, Slack and GitHub items, **classifies them by type, priority, repository, owning team and likely workflow**, removes duplicates, and routes each to a person, queue, Droid session or automation.

## Detailed notes

### Interaction Modes
- Table "Choose a mode": Normal = answer, edit, run or implement now; Spec = investigate and propose a plan before code changes, read-only, then calls `ExitSpecMode` to ask for approval; Mission = coordinate a larger effort with worker agents and validation via Mission Control.
- Spec Mode use cases: "architecture changes, migrations, security-sensitive work, or any task where you want to review the plan before Droid edits files."
- Steps: enter (menu, Shift+Tab, or `--use-spec`) → describe the outcome, constraints and how to verify → Droid researches and proposes a concrete plan → approve (return to Normal for implementation, optionally at a higher autonomy level) or keep iterating.
- During Spec Mode Droid "should not edit files, change configuration, make commits, start services, or write to external systems"; it can read, search, inspect linked artefacts and ask clarifying questions.
- "Make the request specific": example request names the outcome (password reset by email), a constraint (link expires after 24 h), required checks (rate limiting, tests for invalid/expired links) and a pattern to follow (existing background-job pattern).
- After the plan: proceed with manual approvals, proceed at Low/Medium/High autonomy, or keep iterating; the org's maximum autonomy level can hide higher options.
- Mission Mode: for multi-step work needing orchestration, workers, validation and progress tracking, "when a task is too large for a single linear session, or when you want explicit validation milestones". It is "not a planning toggle"; it upgrades the session to an orchestrator.
- Autonomy levels: Off (reads and allowed commands), Low (file edits and low-risk commands), Medium (plus reversible workspace changes: installs, builds, local commits), High (high-risk actions unless policy, sandbox or org control stops them).
- Defaults in `settings.json`: `interactionMode` (`auto` or `spec`), `autonomyLevel`, optional separate `specModeModel` and `specModeReasoningEffort` (a different model can plan). Headless: `droid exec --use-spec "Plan the migration, then ask for approval"`; `droid exec --mission --auto high`.
- **Save spec as Markdown:** approved plans saved to `.factory/docs` (or `~/.factory/docs`), named `YYYY-MM-DD-slug.md`.

### Triage automation
- A scheduled guided setup in Automations that "turns incoming issues, threads, and alerts into routed engineering work with enough context for a Droid or teammate to act."
- Four steps: **Ingest** (Linear, Slack, GitHub, support channels) → **Classify** (type, priority, repository, owning team, likely workflow) → **Reduce duplicates** (against recent issues, related threads, open PRs) → **Route** (teammate, queue, Droid session, or automation).
- What it reads per source: Linear (title, description, comments, labels, project, status → owning team, implementation session or duplicate closure); Slack (channel, thread, links, requester → incident response, bug investigation or follow-up issue); GitHub (repo, issue, PR, CI → code review, QA, security review or AutoWiki).
- Rollout advice: start narrow: "classify new bugs in one team queue and route only high-confidence matches."

## Key quotes
1. "Normal Mode works directly, Spec Mode plans before implementation, and Mission Mode coordinates larger work with an orchestrator." (Interaction Modes, intro)
2. "Use it for architecture changes, migrations, security-sensitive work, or any task where you want to review the plan before Droid edits files." (Use Spec Mode)
3. "Use Mission Mode when a task is too large for a single linear session, or when you want explicit validation milestones." (Use Mission Mode)
4. "Classify the request by type, priority, repository, owning team, and likely workflow." (Triage, What Triage does)
5. "classify new bugs in one team queue and route only high-confidence matches." (Triage, What to connect first)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief (Q1) lists "Factory.ai specification mode" | Now called Spec Mode, one of three Interaction Modes; plan approval via `ExitSpecMode`; specs optionally saved as markdown | ✅ confirmed (renamed) |
| S-151: Missions plan with a validation contract | This page positions Mission Mode as the top rung for work too big for one session | ✅ consistent |
| F-003: risk-tiered approvals | Autonomy level is chosen at spec approval and capped by org policy, separate from the planning mode | ✅ consistent |

## Relevance to our framework
- **(a) Classifying requests:** a ready-made three-rung ladder (direct / spec / orchestrated mission) with named triggers for the middle rung (architecture, migrations, security-sensitive) and the top rung (too large for one session, needs validation milestones). Triage's classification fields (type, priority, repo, owning team, likely workflow) are a good minimal schema for our intake record.
- **(b) How much to ask:** Spec Mode asks clarifying questions read-only; Factory's example request shows the four things worth asking for (outcome, constraints, verification, pattern to follow). Triage acts automatically only on high-confidence matches, which suggests a confidence threshold below which the factory asks a person.
- **(c) Spec format and approval:** the approval decision bundles **plan approval with the autonomy level** for execution, capped by org policy, which matches F-003's tiers. Approved specs are saved as dated markdown in the repo.
- **(d) Skills and markdown:** modes and autonomy are settings keys; the spec is a markdown file; a separate (cheaper or stronger) planning model can be configured per mode. Triage is configured as an automation prompt over connectors, not code.
