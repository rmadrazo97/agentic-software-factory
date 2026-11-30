# Mining a developer's own agent sessions: Claude Code `/insights` and auto memory, Lance Martin's "Claude Diary", and the rise and removal of Cursor Memories

> **Source record**
> - **ID:** S-552
> - **Author / org:** Anthropic (Claude Code docs); Lance Martin (blog + MIT plugin); Cursor / Anysphere (changelog 1.2, rules docs, forum staff reply)
> - **Type:** platform/repository docs + practitioner article + changelog/forum
> - **Date:** Claude Code docs undated (read 2026-11-30); "Claude Diary" 2025-12-01; Cursor changelog 1.2 2025-07-03; Cursor forum staff reply 2025-11-25
> - **URL:** https://code.claude.com/docs/en/costs#analyze-your-usage-patterns (+ https://code.claude.com/docs/en/commands, https://code.claude.com/docs/en/memory#auto-memory, https://rlancemartin.github.io/2025/12/01/claude_diary/, https://cursor.com/changelog/1-2, https://cursor.com/docs/context/rules, https://forum.cursor.com/t/are-my-memories-gone/144057)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: Claude Code pages read in full (relevant sections); the Diary post read through a summarising fetcher; Cursor pages read through a fetcher. The old Cursor Memories docs page (docs.cursor.com/context/memories) now redirects to the docs home, so its original text was not read. The claude-diary repo itself was not read
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (copyrighted)

## Summary
Coding agents already record a developer's way of working: every Claude Code session is a local transcript. Three shipped or practitioner patterns turn those transcripts into reusable guidance, and all three keep the data **on the developer's machine** and the developer **in the loop**. Claude Code's `/insights` analyses up to 200 recent local sessions into an HTML report of friction points and CLAUDE.md suggestions; its **auto memory** saves typed notes (user, feedback, project, reference) in a **machine-local** folder. Lance Martin's "Claude Diary" writes per-session diary entries and a manual `/reflect` step that proposes one-line rules, reviewed before they enter CLAUDE.md. Cursor went the other way first, with a background model **watching chats** to extract "Memories" stored on Cursor's servers, then added **user approval** for background memories (July 2025), and **removed** the feature in 2.1 (November 2025), telling users to export memories into reviewed **rules files**. The arc points to the lightest safe shadowing pattern: the person's own agent distils their own sessions, locally, into a reviewed file.

## Detailed notes

### Claude Code `/insights` (docs: commands, costs)
- Generates an HTML report "analyzing your recent sessions on this machine": which projects, how you use Claude Code, where things go wrong (misunderstood requests, buggy code), features to try.
- One run analyses **up to 200 sessions** it hasn't seen and skips very short ones; the header shows e.g. "200 sessions (412 total)".
- Report written to `~/.claude/usage-data/report.html`, timestamped copies kept; deleted with other session data after `cleanupPeriodDays` (**30 days** by default).
- Runs on any plan and provider, **through the same account** as normal sessions (tokens count against the plan). Not available in cloud sessions; sessions from other devices and claude.ai are not included.

### Claude Code auto memory (docs: memory)
- Claude saves four note types in frontmatter: `user` (role, expertise, working preferences), `feedback` (corrections and confirmed approaches), `project` (work, deadlines, decisions not derivable from code), `reference` (where outside information lives). It skips what the code or CLAUDE.md already says.
- Stored in `~/.claude/projects/<project>/memory/` with a `MEMORY.md` index (first 200 lines or 25 KB loaded per session) and one topic file per memory. **"Auto memory is machine-local"**: not shared across machines or cloud environments. On by default locally; off by default in self-hosted environments; can be disabled per project or by env var. Files are plain Markdown the user can edit or delete (`/memory`).
- The docs contrast it with CLAUDE.md: CLAUDE.md is written by you and shared (project, user or org); auto memory is written by Claude, per repository, on one machine.

### "Claude Diary" (Lance Martin, 2025-12-01)
- Motivation: agents lack continual learning; cites CoALA (procedural vs episodic memory), Generative Agents' reflection, and the generator/reflector/curator pipeline (ACE, S-521). Cites Cat Wu (Claude Code product lead) saying some Anthropic staff write diary entries from sessions and reflect on them for patterns.
- `/diary` records what was done, design decisions, challenges, user preferences and PR feedback into `~/.claude/memory/diary/YYYY-MM-DD-session-N.md`. Parsing raw JSONL logs took "dozens" of tool calls, so the author switched to using the in-context session. A **PreCompact hook** can write entries automatically on long sessions.
- `/reflect` reads diary entries plus CLAUDE.md, finds rule violations and recurring patterns, and proposes **one-line imperative bullets**; analyses saved under `reflections/` with a `processed.log`. Reflection is **kept manual** because it writes to CLAUDE.md and the author wants to review updates. Only the user-level CLAUDE.md is updated. No quantitative results; one month of personal use.

### Cursor: Memories → approvals → removed; rules from chat
- Changelog 1.2 (2025-07-03): "Memories is now GA"; memory generation quality improved; **"user approvals for background-generated memories to preserve trust."** (Search snippets of the old docs, not read directly, describe a separate model that observed chats and extracted memories in the background, and a forum staff reply said memories were stored on Cursor's infrastructure.)
- Forum, staff reply 2025-11-25: "The Memories feature was intentionally removed starting from version 2.1.x"; users should run "Export memories" to an `.mdc` file and add it to User or Project **Rules**.
- Current rules docs: `/create-rule` in Agent generates a rule file with frontmatter in `.cursor/rules`; rule types Always Apply, Apply to Specific Files (glob), Apply Intelligently (by description), Apply Manually (@-mention); Team Rules enforced by admins; `AGENTS.md` supported as plain Markdown.

## Key quotes
1. "Auto memory is machine-local." (Claude Code docs, memory)
2. "A single run analyzes up to 200 sessions it hasn't seen before and skips very short ones." (Claude Code docs, costs)
3. "introduced user approvals for background-generated memories to preserve trust" (Cursor changelog 1.2)
4. "The Memories feature was intentionally removed starting from version 2.1.x." (Cursor forum staff, 2025-11-25)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| No memory store outside git; lessons enter by reviewed PR (security 1, context) | Shipped tools that learned unreviewed (Cursor) added approvals, then removed background memories in favour of rules files; Claude Code keeps its unreviewed memory machine-local and separate from shared CLAUDE.md | ✅ consistent: shared guidance is a reviewed file everywhere |
| Transcript hooks are never used by the service (telemetry) | Diary uses a PreCompact hook on the person's own machine for their own notes, not for a central service | ✅ no conflict: personal, local |

## Relevance to our framework
- **Planes:** learning, context, security (memory poisoning), people (employee data).
- **What it adds:** "shadowing" already exists inside the coding agent, as a **personal, local** activity: the person's transcripts stay in `~/.claude`, the analysis runs in the person's own account, and only what the person accepts reaches a shared file. The one product that put a background observer on chats and stored results centrally (Cursor Memories) retreated to approved, file-based rules.
- **(a) Pattern:** diary-and-reflect over one's own sessions: distil locally, propose one-line rules or a skill, human review before anything is shared.
- **(b) Lightest adoption:** no factory component. Ship a `shadow` (or `reflect`) skill in the core pack that a person runs in their own agent after `factory start` sessions; it reads only that machine's sessions, proposes a skill or `AGENTS.md` lines, and opens a factory-change proposal or context PR that the person sees first. The factory never ingests transcripts (decision 26; context invariant 4). `/insights`-style friction reports stay with the person; no team roll-up.
- **(c) Values:** *safe by structure* (raw text never crosses into a store later runs trust), *the client owns it* (the result is a file in their git), *doors, not a harness* (works with Claude Code, Cursor rules, AGENTS.md). Strains *thin by default* only if we build a transcript store, which we must not.
