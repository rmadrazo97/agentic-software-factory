# GitHub docs: "Best practices for using GitHub Copilot to work on tasks" (+ "Syntax for issue forms")

> **Source record**
> - **ID:** S-172
> - **Author / org:** GitHub (product documentation)
> - **Type:** platform/repository (product docs) (folder: `platforms/`)
> - **Date:** unknown (living documentation; current as retrieved)
> - **URL:** https://docs.github.com/en/copilot/tutorials/cloud-agent/get-the-best-results ; https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-issue-forms (both read as markdown via the docs article API)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text of the best-practices page read; issue-forms page read for top-level keys, input types and validations (remaining reference tables skimmed)
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (GitHub docs content is CC BY 4.0, but this record keeps to notes and short quotes)
> - **Related records:** S-041 (GitHub Copilot agents overview), S-111 (Copilot in Teams), S-163 (Copilot agent environment).

## Summary
GitHub's guidance for its cloud coding agent is a compact **intake rubric**. A well-scoped issue has three parts: a clear problem description, complete acceptance criteria (e.g. are unit tests expected?), and directions about which files to change; an assigned issue should be treated **as a prompt**. The page then lists **which task types to keep for humans**: complex and broadly scoped work (cross-repo refactors, legacy dependencies, deep domain knowledge, substantial business logic, large changes needing design consistency), sensitive and critical work (production-critical issues, security, PII, authentication, incident response), ambiguous tasks, and learning tasks. For anything needing agreement first, Copilot can research, plan and iterate on a branch before opening a PR. GitHub's issue forms (YAML in `.github/ISSUE_TEMPLATE/`) provide the structured-intake side: typed fields with `required` validations plus default labels, issue type, projects and assignees per form.

## Detailed notes

### Well-scoped issues
- Copilot "provides better results when assigned clear, well-scoped tasks". Ideal task: clear description of the problem or work; complete acceptance criteria on what a good solution looks like; directions on which files need changing.
- File paths are optional in practice because the agent has semantic code search.
- "think of the issue you assign to Copilot as a prompt": consider whether the description would work as an AI prompt.

### Choosing task types
- Start with simpler tasks: bug fixes, UI changes, test coverage, documentation, accessibility, technical debt.
- Keep for yourself:
  - **Complex and broadly scoped:** broad, context-rich refactoring needing cross-repository knowledge and testing; complex issues requiring understanding of dependencies and legacy code; deep domain knowledge; substantial business logic; large changes requiring design consistency.
  - **Sensitive and critical:** production-critical issues; security, PII, authentication repercussions; incident response.
  - **Ambiguous:** "tasks with ambiguous requirements, open-ended tasks, tasks that require working through uncertainty to find a solution".
  - **Learning:** where the developer wants deeper understanding.

### Plan before a PR
- Instead of a PR straight away, Copilot can research the repo, create an implementation plan and make iterative changes on a branch; useful to understand the codebase, "Agree on an approach with Copilot before any code is written", and review before a PR.
- Iterating on PRs: batch review comments ("Start a review") because Copilot starts on each submitted comment; only users with write access can steer it.
- Custom agents (e.g. testing specialist limited to read/search/edit) can be chosen when assigning an issue.

### Issue forms (structured intake)
- YAML files in `/.github/ISSUE_TEMPLATE`; responses are converted to markdown in the issue body.
- Top-level keys: `name`, `description`, `body` (required); `title` prefix, `labels`, `assignees`, `projects`, `type` (optional), e.g. a bug form auto-labels `bug`, `triage`.
- Body input types shown: `markdown`, `input`, `textarea`, `dropdown`, `checkboxes`, `upload`, each with `validations: required: true|false`.

## Key quotes
1. "it's useful to think of the issue you assign to Copilot as a prompt." (Making sure your issues are well-scoped)
2. "Complete acceptance criteria on what a good solution looks like (for example, should there be unit tests?)." (same section)
3. "Tasks lacking clear definition: tasks with ambiguous requirements, open-ended tasks, tasks that require working through uncertainty to find a solution" (Choosing the right type of tasks)
4. "Agree on an approach with Copilot before any code is written." (Researching, planning, and iterating before opening a pull request)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief (Q1) mentions "Copilot agent issue templates" | The agent guidance defines the well-scoped-issue triad; structured templates are GitHub's general issue forms with required fields and auto-labels (no agent-specific template found) | ⚠️ partly: no Copilot-specific issue template, but general issue forms fit |
| F-003: sensitive paths need extra human review | GitHub advises keeping security, PII, auth and production-critical work away from the agent altogether | ✅ consistent (stricter) |

## Relevance to our framework
- **(a) Classifying requests:** adopt GitHub's exclusion list as risk and type flags on intake: *complex/broad*, *sensitive/critical* (security, PII, auth, prod, incident), *ambiguous*, *learning*. Any flag moves a request off the fast path (to planning, to a human owner, or to a human-only lane).
- **(b) How much to ask:** the minimum viable request is the triad (problem, acceptance criteria, where in the code). The intake skill checks for those three and asks only for what is missing; file location can usually be found by the agent itself.
- **(c) Spec format and approval:** "issue as prompt" means the fast-path spec *is* the issue: problem + ACs. For medium work, a plan on a branch agreed before the PR is the approval point.
- **(d) Skills and markdown:** issue forms are declarative YAML in the repo: per-request-type forms with required fields and default labels/types give classification at the source, and the labels can then select the factory skill (cf. S-171's skill labels).
