# AWS Transform custom (transformation definitions as skills, continual learning, `atx` CLI) and AWS Transform continuous modernization (scheduled analyses, findings, remediation PRs)

> **Source record**
> - **ID:** S-224
> - **Author / org:** Amazon Web Services (AWS Transform User Guide)
> - **Type:** platform/repository: product documentation (folder: `platforms/`)
> - **Date:** unknown (living docs; current as retrieved)
> - **URL:** https://docs.aws.amazon.com/transform/latest/userguide/custom.html ; https://docs.aws.amazon.com/transform/latest/userguide/custom-workflows.html ; https://docs.aws.amazon.com/transform/latest/userguide/continuous-modernization.html ; https://docs.aws.amazon.com/transform/latest/userguide/ct-working-with.html (Markdown `.md` versions read)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ `custom` and `continuous-modernization` pages read in full; 🟡 `custom-workflows` read for configuration, build/validation, learning and client-side skills sections; `ct-working-with` read for sources, repository conventions, analyses, finding matching and remediation sections. Not read: sharing-lessons, command reference in full, mainframe/.NET/VMware products, remediation-plans page.
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted)

## Summary
AWS Transform custom is an agent for large-scale code modernization (language/framework upgrades, API migrations, refactors, file-by-file translations, org-specific changes). A **transformation definition** is now an Agent Skill (`SKILL.md` + optional `references/` and `scripts/`), stored in an account-level **registry** with draft/published versions, shareable across accounts. Each run takes a repo path, a **build/validation command** and optional plan context; **continual learning** extracts "lessons" from every run (trajectories, developer feedback, fixes) and applies them to later runs, with humans curating lessons. **Continuous modernization** turns this into a standing service for platform teams: connect GitHub/GitLab/Bitbucket sources, run scheduled analyses (tech debt, security, **agentic readiness**, modernization readiness, custom), group findings across repositories, match each to a remediation transformation, and open one PR per repo. Nothing changes until a PR is merged.

## Detailed notes

### Transformation patterns (custom page)
- A table of patterns with complexity: API/service migrations (AWS SDK v1→v2, JUnit 4→5, javax→jakarta), language version upgrades (Java 8→17, Python 3.9→3.13, Node 12→22), framework upgrades (Spring Boot 2→3, React 17→18), framework migrations (Angular→React; high), library upgrades, refactoring (print→logging), script/IaC translations (CDK→Terraform), architecture migrations (x86→Graviton), language-to-language (Java→Python, C→Rust; very high), and org-specific transformations. Mainframe, .NET Framework and VMware have separate products.
- Four-phase workflow: **Define** (prompts, docs, code samples → definition, refined by chat) → **Pilot** on sample codebases to estimate cost/effort → **Scaled execution** via CLI with developers reviewing → **Monitor and review** lessons.

### Definitions, registry, categories
- Definition = skill directory; publishing allows only `SKILL.md`, `references/`, `scripts/`. CLI 2.0+ uses the skills format.
- Category `analysis` (read-only, reports findings) vs `remediation` (changes code). Findings are matched only to `remediation` definitions or AWS-managed ones (`AWS/...`). Matching reads the beginning of each definition first, so put the title and scope (what changes, where) first and keep one kind of change per definition.
- Recommended structure for an analysis definition: introduction (state read-only), entry criteria, scope (include/skip paths), what to report (one finding per issue with file and line), fixed categories, severity criteria, exit criteria (every in-scope file inspected, no file changed, what to report when nothing is found). Worked example: a Java-version detector producing findings matched to `AWS/java-version-upgrade`.
- Registry: list, execute across codebases, share via AWS RAM, versioned; drafts tied to a conversation, published versions discoverable by others.

### Execution inputs (workflows page)
- Modes: interactive, non-interactive (`-x`, for CI and bulk), headless. Flags include `-c/--build-command`, `-t/--trust-all-tools`, `-d/--do-not-learn`.
- Config file (YAML/JSON): `codeRepositoryPath`, `transformationName`, `buildCommand`, `additionalPlanContext` (free text, e.g. target version, internal framework constraints), `validationCommands`.
- The build/validation command is inferred if absent but explicitly recommended: a command that returns issues on failure is "very important" for quality and for learning.

### Continual learning
- Lessons are generated automatically after each run from explicit feedback (comments, code fixes in interactive mode) and implicit observations (issues hit while transforming and debugging). Lessons belong to one definition and its owning account; sharing a definition lets you choose whether others use and contribute lessons.
- `atx custom def learnings`: browse lessons by category, see impact and how many runs consulted each, archive/restore, delete. References (user-provided docs, text, ≤10 MB) vs lessons (accumulated).

### Client-side skills
- Extra skills discovered from `<project>/.aws/atx/skills/`, `<project>/.agents/skills/` (cross-client), `~/.aws/atx/skills/`, `~/.agents/skills/`, in that precedence. Project-level skills (committed) for repo-specific compliance checks, architecture fitness functions, internal-library migration guides; user-level for personal and org-wide checks. Scripts signal pass/fail by exit code; print actionable errors.

### Continuous modernization
- Built for central platform teams keeping many repos current. Runs analyses on a schedule in the customer's account; groups findings that share a problem across repos; one remediation plan fixes the group with one PR (or MR) per repo.
- Analysis types: tech debt rapid (manifests only), tech debt comprehensive (source), security, **agentic readiness ("Readiness for AI agents, scored on 56 criteria in five categories")**, modernization readiness, Graviton readiness, AWS Health readiness (traces lifecycle deadlines to code), custom.
- Findings have severity and status: open, dismissed (by you), obsolete (a later analysis no longer reports it; kept for audit), change ready. When no transformation fits a group, AWS Transform generates a "specialized skill" for it, which you review before it runs.
- Sources: GitHub org/user, GitLab group, Bitbucket workspace/project, or local directory (CLI). Repositories are discovered on connect, can be excluded, and can carry labels such as team or migration wave (CLI or chat).
- **Repository conventions** recorded per source (commit message format, branch namespace, commit author) so remediation pushes are not rejected by push rules or rulesets.
- Control: every change is a PR; groups need approval unless auto-approve is turned on; risks flagged before remediation (cross-repo dependencies, mixed environments, multiple transformations for one change); chat proposes one action at a time.

## Key quotes
- "Through continual learning, the agent improves from every execution and developer feedback" (custom, What is)
- "A transformation definition contains the instructions and knowledge needed to perform a specific code transformation. It is represented as a skill" (custom, Transformation Definitions)
- "Readiness for AI agents, scored on 56 criteria in five categories." (continuous modernization, Analysis types)
- "Nothing in your repositories changes until you merge a pull request." (continuous modernization)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — | No prior AWS Transform records | — |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase:** model onboarding as **analysis skills** (read-only, structured findings with file/line, category, severity, explicit exit criteria) feeding **remediation skills** that open PRs. Include an agentic-readiness analysis (AWS: 56 criteria, five categories; compare S-220). Recurring analyses keep findings current and mark fixed ones obsolete.
- **(b) Declaring stacks and apps as code:** the per-run config (`codeRepositoryPath`, `buildCommand`, `validationCommands`, `additionalPlanContext`) is exactly the minimal per-app declaration a factory needs: where the code is, how to verify it, and constraints in prose. Source-level "repository conventions" (branch and commit formats) are another declarable. These could become fields of an app/repo entry referenced from `factory.yaml`.
- **(c) Sharing context across apps:** grouping findings across repositories and fixing a group with one plan and one PR per repo is the multi-app pattern; lessons accumulated per transformation are shared context that improves every later repo, curated by humans (archive/delete). Compare our `sharing-learnings` ideas and the gstack/Capy learnings (S-058/S-059).
- **(d) Stack-agnostic:** the definition is prose + references + scripts; stack-specificity lives in the build/validation command and in skills, not in the platform.
- **Fit with `.factory/`:** analysis/remediation categories map onto skill metadata or naming conventions in a pack; the "one PR per repo per group" remediation respects our review budget (`maxOpenPRs`); "auto-approve is a setting you turn on" matches our Policy merge tiers. The skill discovery order (`.agents/skills/` cross-client first-class) supports keeping our skills as plain Agent Skills (S-210).
