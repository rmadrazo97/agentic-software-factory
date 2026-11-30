# Anthropic `skill-creator` (anthropics/skills) + "Skill authoring best practices" (Claude Platform docs)

> **Source record**
> - **ID:** S-551
> - **Author / org:** Anthropic
> - **Type:** platform/repository (an open-source skill + the official authoring guide)
> - **Date:** repository read at HEAD on 2026-11-30 (file undated); docs page undated, read 2026-11-30
> - **URL:** https://github.com/anthropics/skills/blob/main/skills/skill-creator/SKILL.md (+ https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read: `skill-creator/SKILL.md` read from a shallow clone (first ~320 of 485 lines read closely, the rest skimmed); the best-practices page read in full through a fetcher. The skill's `agents/`, `scripts/` and `eval-viewer/` files were listed, not read
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (the skill is Apache-2.0, but notes are kept short; the docs page is copyrighted)

## Summary
Anthropic's own answer to "how does a person's way of working become a reusable skill" is **not observation software but a conversation**: you do the task once with an agent, notice what you kept telling it, and ask the agent to turn that into a skill. The open-source `skill-creator` skill makes this explicit: its first step, "Capture Intent", tells the agent that the current conversation may already contain the workflow and to **extract it from the conversation history first** (tools used, step order, the user's corrections, input and output formats), then have the user fill gaps and **confirm** before going on. Both sources then insist on **evaluation against a no-skill baseline** and iteration from observed use, not from imagined requirements. For "shadowing", this is the lightest proven pattern: the expert's own session is the observation, the expert is the reviewer, and the output is a small Markdown file tested before it is trusted.

## Detailed notes

### `skill-creator/SKILL.md` (Apache-2.0)
- **Loop:** decide what the skill does → draft → write 2–3 realistic test prompts → run each **with the skill and without it (baseline)** in parallel → grade, aggregate a benchmark (pass rate, time, tokens, mean ± stddev and delta) → the user reviews outputs in a viewer and leaves feedback → rewrite → repeat; later, optimise the description for triggering.
- **Capture Intent:** "turn this into a skill" is the named trigger. The agent first mines the current conversation for the tools, the sequence of steps, the user's corrections and the observed formats; the user fills gaps and confirms. Then four questions: what it enables, when it triggers, output format, whether to set up test cases (objectively checkable outputs benefit; subjective ones often don't).
- **Interview and research:** ask about edge cases, formats, example files, success criteria and dependencies before writing tests.
- **Writing:** `name` + `description` frontmatter; the description is the trigger and should be "a little bit pushy" because models tend to under-trigger skills. Progressive disclosure in three levels (metadata ~100 words always loaded; body loaded on trigger, ideally under 500 lines; bundled `scripts/`, `references/`, `assets/` on demand).
- **"Principle of Lack of Surprise":** a skill's contents should not surprise the user in their intent if described; no misleading skills, no exfiltration.
- **Improving:** generalise from feedback rather than overfit to the few test prompts; keep the prompt lean; explain the *why* instead of shouting MUST; and **read the transcripts of test runs**: if every run independently wrote the same helper script, bundle that script in the skill.
- **Workspace:** results per iteration in a sibling `<skill>-workspace/`; feedback collected as `feedback.json`; empty feedback means "fine".

### "Skill authoring best practices" (docs)
- **Concise is key:** the context window is shared; only add what the model does not already know.
- **Degrees of freedom:** high (text heuristics) for open tasks, low (exact scripts) for fragile sequences such as migrations.
- **Limits:** `name` ≤ 64 characters, lowercase/digits/hyphens, no reserved words; `description` ≤ 1,024 characters, third person, says what and when; body under 500 lines; references one level deep; a table of contents for reference files over 100 lines.
- **Evaluation-driven development:** run the model on representative tasks **without** a skill, record the failures, build three scenarios, measure a baseline, then write the minimum instructions that pass.
- **"Claude A / Claude B":** (1) complete a task with Claude A by normal prompting and notice the context you keep repeating; (2) identify the reusable pattern (their example: table names, field definitions, "always exclude test accounts"); (3) ask Claude A to create a skill capturing it; (4) review for conciseness; (5) reorganise into reference files; (6) test with a fresh Claude B on similar tasks; (7) bring Claude B's observed misses back to Claude A. Iterate on real workflows, and share with teammates and observe their usage.
- **Observe how the agent navigates the skill:** unexpected read order, missed links, over-read sections, never-read files are signals to restructure.
- Checklist ends with: at least three evaluations, tested on each model tier you plan to use, tested with real usage, team feedback included.

## Key quotes
1. "The current conversation might already contain a workflow the user wants to capture" (skill-creator, Capture Intent)
2. "The user may need to fill the gaps, and should confirm before proceeding to the next step." (skill-creator, Capture Intent)
3. "Notice what information you repeatedly provide." (best practices, Develop Skills iteratively)
4. "Create evaluations BEFORE writing extensive documentation." (best practices, Build evaluations first)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Skills change only by a factory-change proposal that a person merges (context design) | The sources assume a human confirms and reviews the draft skill, but they describe a local authoring loop, not a merge gate | ✅ compatible; the merge gate is ours |
| A new skill is judged on items that arrive after it, compared by a person (I-028, context "Shadow") | Both sources compare with-skill vs no-skill runs on test prompts, then on real use, with the human judging outputs | ✅ confirmed in spirit |

## Relevance to our framework
- **Planes:** control (skills), learning; the owner's "shadowing" concept (Q33).
- **What it tells us:** the industry's primary path from "how a senior works" to "a skill" is **conversation mining inside the person's own session, with the person confirming**, followed by a baseline comparison. It needs no screen recorder, no keystroke log and no transcript leaving the machine.
- **(a) Pattern:** "do it once with the agent, then say *turn this into a skill*": extract tools, steps, corrections and formats from the live session; the expert fills gaps and confirms; test against a no-skill baseline; iterate on observed misses.
- **(b) Lightest adoption:** a `shadow` step at the end of a `factory start` session (model-access): the person's own agent, on their own machine, runs a skill-creator-style "capture" over its own conversation and opens the draft skill as a **factory-change proposal** (agent requests). The person who did the work is the first reviewer; a code owner merges; the shadow comparison (I-028) runs on later live items. Nothing new in the service: the draft is a pull request; the transcript never leaves the laptop.
- **(c) Values:** serves *doors, not a harness* (any agent with a skill-creator equivalent), *borrow proven parts* (the Agent Skills format and an Apache-2.0 skill), *everyone builds* (a non-engineer can say "turn this into a skill"), *protect human attention* (baseline evidence travels with the proposal). Watch *thin by default*: a full eval viewer per skill is heavy for a small client; the minimum is three before/after cases in the PR.
