# Claude Code docs: "Best practices" (specific prompts, interview-to-SPEC.md, unattended-run checklist) and "Permission modes" (plan mode)

> **Source record**
> - **ID:** S-169
> - **Author / org:** Anthropic (Claude Code product documentation)
> - **Type:** platform/repository (product docs) (folder: `platforms/`)
> - **Date:** unknown (living documentation; current as retrieved; refers to Claude Opus 5.5 as the default model)
> - **URL:** https://code.claude.com/docs/en/best-practices ; https://code.claude.com/docs/en/permission-modes (section "Analyze before you edit with plan mode") ; https://code.claude.com/docs/en/common-workflows (section "Plan before editing")
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text of the best-practices page and the plan-mode sections read (both pages fetched as `.md`); the rest of the long permission-modes page was skimmed for plan mode and `AskUserQuestion` only
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted)

## Summary
The current Claude Code docs no longer give a size threshold for when to plan; instead they describe three intake levels by what the person knows. **(1) Specific request:** name the file, the symptom and what "fixed" looks like, and just prompt. **(2) Unclear request:** ask Claude to **interview you until it could write the spec, then write it to `SPEC.md`**; Claude asks multiple-choice questions about unpinned parts (scope, edge behaviour, out-of-scope), and the build runs in a fresh session from that file, which is also what a read-only reviewer subagent later checks the diff against. **(3) Review before edits:** plan mode, which researches read-only and blocks edits until the human approves the plan (approve with auto mode, approve with manual edit review, or keep planning). For unattended runs the docs add a five-question checklist whose first item is "does it know what done looks like?".

## Detailed notes

### Best practices: what the defaults can't know
- Sessions usually go wrong because Claude lacks information it can't get from the repo, or has no way to check its work.
- **Write a specific prompt:** name the file, describe the symptom and say what "fixed" looks like; if you prefer one of two reasonable approaches, say so. Examples contrast "fix the login bug" with a prompt naming the symptom, the directory, a failing test first, then the fix.
- **Scope signal:** Claude reads requests conservatively and builds the smallest thing that satisfies them; "be ambitious" tells it about scope (edge cases, empty/error states), which "only you know". Vague exploratory prompts are fine when exploring.
- **Brainstorm first / interview:** when you don't know exactly what you want, ask Claude to interview you. Example prompt: add rate limiting, "Interview me until you could write the spec, then write it to SPEC.md." Claude returns multiple-choice questions (per-user vs per-key limits, behaviour over the limit, what's out of scope) and "keeps asking until the answers add up to a spec".
- Then **start a fresh session to build from `SPEC.md`**: clean context plus a written definition of done; the same file is what the reviewer checks against.
- **Review against your spec:** a custom subagent `.claude/agents/reviewer.md` with `tools: Read, Grep, Glob` compares changed files against the spec, checks that every requirement is implemented and edge cases have tests, and reports only correctness gaps. The read-only limit is enforced by the tool list, not the prompt.
- **Unattended runs** ("Before a run goes unattended…"): five questions: (1) does it know what done looks like (goal condition, spec file, or failing test); (2) can it check its own work; (3) what may it touch; (4) what stops it (turn/spend caps); (5) where does the result go and who signs off. The person keeps: starting it, "deciding what 'done' means this time", approving the merge.
- `/batch` for one big mechanical change splits it into 5–30 units and shows the plan for approval; each unit gets its own worktree and PR.

### Plan mode (permission-modes, common-workflows)
- "Plan mode tells Claude to research and propose changes without making them": reads files and runs exploratory shell commands, writes a plan, does not edit source; edits stay blocked until approval (except interactive terminal sessions with bypass permissions available).
- Mode table: `plan` is best for "Exploring a codebase before changing it". Common workflows: use it "For changes you want to review before they touch disk".
- Entry: Shift+Tab, `/plan` prefix for one prompt, `--permission-mode plan`, or `defaultMode: plan` in `.claude/settings.json` to make planning the project default.
- Approval options: approve and use auto mode; approve and manually approve each edit; **No, keep planning**. Ctrl+G opens the plan in an editor for direct edits; an optional setting adds "approve and clear the planning context".
- Plan mode keeps its blocks in non-interactive runs (`-p`), Agent SDK sessions and the VS Code chat panel.
- `AskUserQuestion` (the built-in tool for asking the user) is never auto-approved in any mode and is denied in `dontAsk` mode, so unattended runs cannot ask questions; the scheduled-task tip in common-workflows says such prompts must state what success looks like because the task "can't ask clarifying questions".

## Key quotes
1. "Interview me until you could write the spec, then write it to SPEC.md." (best practices, Brainstorm with Claude first; example prompt)
2. "It keeps asking until the answers add up to a spec." (same section)
3. "so the build begins with a clean context and a written definition of done." (same section)
4. "Plan mode tells Claude to research and propose changes without making them." (permission modes, plan mode)
5. "Does it know what done looks like? A goal condition, a spec file, or a failing test it has to turn green." (best practices, unattended runs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief (Q1) mentions "Claude Code plan mode and its guidance on when to plan" | Plan mode exists with an explicit approval step, but the current docs give no size rule for when to plan; the guidance is by situation (specific prompt vs interview-to-spec vs review-before-edit) | ⚠️ differs: no "when to plan" threshold in the current docs |
| F-003: autonomous lanes park questions for people | Docs confirm unattended runs cannot ask (`AskUserQuestion` denied in `dontAsk`), so done-criteria must be fixed before launch | ✅ consistent |

## Relevance to our framework
- **(a) Classifying requests:** a usable three-way split by *what the requester already knows*: specific (file, symptom, definition of fixed) → build; unclear → interview; risky or wide → plan with approval. "Is there a definition of done?" is the gating question for any unattended lane.
- **(b) How much to ask:** the interview stop rule is "until you could write the spec": questions are multiple-choice and target unpinned decisions (scope, edge behaviour, out-of-scope). Unattended lanes must resolve all questions before launch, because they cannot ask later.
- **(c) Spec format and approval:** a single `SPEC.md` per change, built in a fresh session and used as the reviewer's checklist (every requirement implemented, edge cases tested). Plan approval offers three choices (approve-autonomous, approve-supervised, keep planning), a pattern for tiered approval of the spec itself.
- **(d) Skills and markdown:** everything here is content: a prompt pattern for the interview, a markdown spec file, a read-only reviewer defined in one markdown file with an enforced tool list, and a settings key to make planning the default for a repo.
