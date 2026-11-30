# Effective harnesses for long-running agents

> **Source record**
> - **ID:** S-016
> - **Author / org:** Justin Young, Anthropic (with acknowledged contributors; code RL and Claude Code teams)
> - **Type:** article
> - **Date:** 2025-11-26 (per page metadata)
> - **URL:** https://www.anthropic.com/research/effective-harnesses-for-long-running-agents (canonical). The `/engineering/` path serves the same page with the `/research/` canonical.
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (screenshot figure not viewed; the companion "quickstart" code was not reviewed)
> - **Cited in:** landscape/02 §6; landscape/06 (row "Effective harnesses for long-running agents"); deep-dives/agent-design/agent-specs-and-constitution.md (org table, linked directly); deep-dives/delivery-workflow/git-and-version-history.md (§B machine-readable state files; case-study table "Anthropic (Boris Cherny)")
> - **Content policy:** notes only (copyrighted)

## Summary
Long-running agents work in discrete context windows with no memory between them, and compaction alone is not enough. Opus 4.5 on the Claude Agent SDK, looping with only a high-level prompt ("build a clone of claude.ai"), failed in two ways: it tried to one-shot the app and ran out of context mid-feature, and later sessions declared the job done too early. Anthropic's fix is a two-part harness. An **initializer agent** sets up the environment on the first run: an `init.sh`, a `claude-progress.txt` log, an initial git commit, and a comprehensive JSON **feature list** with every feature marked failing. A **coding agent** then makes incremental, one-feature-at-a-time progress each session and leaves clean state: git commits, progress notes, and features marked passing only after end-to-end browser testing.

## Detailed notes
- **The problem.**
  - Work that spans hours or days needs bridging across context windows, like "engineers working in shifts" with no memory.
  - The Claude Agent SDK has compaction, but in practice the agent still failed.
  - Failure 1: trying to do too much at once and running out of context with half-implemented, undocumented features.
  - Failure 2: a later instance sees progress and **declares victory early**.
- **Two-part solution.**
  - The *initializer agent* uses a special first-session prompt to create `init.sh`, `claude-progress.txt` and an initial git commit.
  - The *coding agent* makes incremental progress in every later session and leaves structured updates.
  - Footnote: they are "separate agents" only in having different initial user prompts. System prompt, tools and harness are identical.
  - Key insight: a fresh context gets up to speed quickly through the progress file plus git history, modelled on what good engineers do.
- **Environment management (tied to the Claude 4 prompting guide's advice to use "a different prompt for the very first context window").**
  - **Feature list.**
    - The initializer expands the user prompt into a comprehensive feature-requirements file: over 200 features for the claude.ai clone, all initially "failing".
    - The JSON example has fields for category, description, steps and `passes`.
    - Coding agents may only flip the `passes` field, under a strongly worded instruction not to remove or edit tests.
    - **JSON was chosen because the model is less likely to inappropriately change or overwrite JSON than Markdown.**
  - **Incremental progress.**
    - One feature at a time is "critical".
    - End each session in a clean, merge-ready state: commit to git with descriptive messages and write a progress summary. Git also allows reverting bad changes.
  - **Testing.**
    - Claude tended to mark features complete after unit tests or curl but without end-to-end checks.
    - Prompting it to use browser automation (Puppeteer MCP) and test as a human user would "dramatically improved performance".
    - Limits remain: vision limits, and browser-native alert modals are invisible to Puppeteer MCP.
- **Getting up to speed (session start routine).**
  - `pwd`; read git logs and the progress file; read the feature list and pick the highest-priority unfinished feature.
  - Run `init.sh` to start the dev server and do a basic end-to-end smoke test before new work, so the app is never built on a broken state.
  - The sample transcript reads `claude-progress.txt` and `feature_list.json` and later refers to a `tests.json`. The post is not consistent about the file name.
- **Failure-mode table (four rows):**
  1. Early victory → initializer writes the feature list; coding agent reads it and picks one feature.
  2. Buggy or undocumented state → initial git repo and progress file; agent reads notes and log, runs a smoke test, ends with a commit and progress update.
  3. Features marked done prematurely → feature list plus self-verification before marking "passing".
  4. Time wasted figuring out how to run the app → `init.sh`.
- **Future work.**
  - Unclear whether a single general agent or a multi-agent set-up (testing, QA, cleanup agents) is better.
  - The demo is optimised for full-stack web apps; generalising to science or finance tasks is open.

## Key quotes
1. "The long-running agent problem": "compaction isn't sufficient."
2. Same section: "a later agent instance would look around, see that progress had been made, and declare the job done."
3. "Feature list": "the model is less likely to inappropriately change or overwrite JSON files compared to Markdown files."
4. Footnote 1: "We refer to these as separate agents in this context only because they have different initial user prompts."
5. "Testing": "Providing Claude with these kinds of testing tools dramatically improved performance"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Two-agent pattern: initializer agent and worker agent (landscape/02 §6) | Initializer agent plus **coding agent**. Per the footnote, they differ only in their first user prompt; same system prompt, tools and harness. | ✅ confirmed (the source says "coding agent", not "worker") |
| Initializer "analyzes the environment and creates the plan" | Initializer *sets up* the environment (`init.sh`, progress file, git commit) and writes a comprehensive feature list | ⚠️ roughly; "plan" means the feature list |
| State externalised through `init.sh` | Yes | ✅ confirmed |
| Structured feature lists in **`tests.json`** (landscape/02 §6; landscape/06; git-and-version-history) | The file is described as a feature list. The sample transcript reads `feature_list.json` and later mentions `tests.json`. No canonical name. | ⚠️ partially: `feature_list.json` is the primary name in the text |
| JSON avoids the accidental overwrites seen with Markdown (landscape/02 §6; git-and-version-history "agents overwrite and corrupt unstructured Markdown far more frequently than structured JSON") | "the model is less likely to inappropriately change or overwrite JSON files compared to Markdown files", an experimental observation and not quantified | ✅ confirmed qualitatively. ⚠️ "far more frequently"/"corrupt" overstates it |
| Handoff logs in `claude-progress.txt` | Yes | ✅ confirmed |
| `prd.json` state machine (agent-specs table; git-and-version-history) | Not mentioned | ❌ not in source |
| Repo-level `CLAUDE.md` (agent-specs table) | Not mentioned | ❌ not in source |
| "Eliminated premature victory declarations" (landscape/02 §6; agent-specs) | Presented as a mitigation of a failure mode. No claim of elimination and no metrics. | ⚠️ overstated |
| "Runs can last for days across multiple context resets" | The intro says tasks increasingly span "hours, or even days". No reported run length. | ⚠️ framing only, not a measured result |
| "Multi-turn Git checkpointing" (git-and-version-history) | Commit progress to git with descriptive messages at the end of each feature or session, and revert bad changes | ✅ confirmed |
| Attributed to "Anthropic (Boris Cherny)" (git-and-version-history table) | Written by Justin Young; Boris Cherny is not mentioned | ❌ wrong attribution |
| "Effective Harnesses for Long-Running Agents, 2026" (git-and-version-history) | Published 2025-11-26 | ⚠️ wrong year |

## Relevance to our framework
- **State and memory plane:** externalised state as a trio of a progress log, git history and a structured JSON feature list whose only mutable field is a pass flag. Plus `init.sh` as the canonical "how to run me" script. A cheap, robust pattern for multi-session work.
- **Execution plane:** separate initializer and coding roles through the first-session prompt only (same harness). A standard session-start routine: orient, read state, smoke test, then pick one feature.
- **Verification plane:** end-to-end, user-level testing (browser automation) before marking done. Unit tests and curl were not enough.
- **Agent design:** prompt-level guards against tampering with the test list, together with JSON's resistance to overwrites.
- **Corrections to our docs:** fix the author attribution (Justin Young, not Boris Cherny), the year (2025), the file name (`feature_list.json`), and remove `prd.json` and CLAUDE.md from this citation.
