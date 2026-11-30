# Boris Cherny on X: "how I use Claude Code" thread (Jan 2026) + "Steps of AI Adoption" thread and page (Jul 2026)

> **Source record**
> - **ID:** S-564
> - **Author / org:** Boris Cherny (creator of Claude Code, Anthropic)
> - **Type:** social post (folder: `social/`)
> - **Date:** 2026-01-02 (setup thread); 2026-07-16/17 (Steps of AI Adoption page and thread)
> - **URL:** https://x.com/bcherny/status/2007179832300581177 (first post read via https://api.fxtwitter.com/bcherny/status/2007179832300581177; full thread via https://threadreaderapp.com/thread/2007179832300581177.html) + https://x.com/bcherny/status/2077929379661844559 (thread via https://threadreaderapp.com/thread/2077929379661844559.html) + linked page https://claude.ai/code/artifact/bfdfaef9-bc62-4dfe-ba9e-c58a26c9accf ("Steps of AI Adoption")
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (both threads via Thread Reader mirror, first post confirmed via fxtwitter; the Steps page read in full as a third-party artifact)
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (copyrighted)

## Summary
In January 2026 the creator of Claude Code described his own "surprisingly vanilla" setup: **5 Claude sessions in numbered terminal tabs plus 5 to 10 on claude.ai/code**, system notifications to tell him when a session needs input, hand-offs between local and web sessions, most sessions starting in Plan mode, a team-shared CLAUDE.md updated whenever Claude errs, slash commands and subagents for repeated inner-loop work, and a verification loop as the single most important practice. In July 2026 he published a four-step adoption ladder whose step 2 ("Parallel / Orchestrator", about 10 agents, 5 to 10 at once, each in its own worktree) names the bottleneck as **reviewing several streams of output and steering while juggling sessions**, and whose step 3 warns against scaling agent count before the loop has earned trust. Together they are the vendor-insider account of how far parallel sessions go and what has to be in place first.

## Detailed notes
**January 2026 setup thread (15 posts).**
1. Five Claudes in parallel in the terminal; tabs numbered 1 to 5; system notifications signal when one needs input.
2. Another 5 to 10 on claude.ai/code at the same time; he hands local sessions to the web (`&`), starts some in Chrome, uses `--teleport` to move back and forth, and starts a few from the iOS app each morning to check later.
3. One model (Opus 4.5 with thinking) for everything: needs less steering, so faster end-to-end.
4. One team CLAUDE.md checked into git; anyone adds a line when Claude does something wrong. Other teams keep their own.
5. In code review he tags `@.claude` on coworkers' PRs to add a learning to CLAUDE.md via the GitHub action ("our version of" Every's compounding engineering; see S-568).
6. Most sessions start in Plan mode; he iterates on the plan, then switches to auto-accept and Claude can usually do it in one shot.
7. Slash commands, checked into `.claude/commands/`, for every inner-loop workflow (e.g. `/commit-push-pr`, used dozens of times a day).
8. Subagents for common PR steps (code-simplifier, verify-app).
9. A PostToolUse hook formats code.
10. No permission skipping; safe commands are pre-allowed in a shared `.claude/settings.json`.
11. Claude uses his tools (Slack MCP, `bq`, Sentry logs), with config shared in `.mcp.json`.
12. Long-running tasks: verification by a background agent, a Stop hook, or the ralph-wiggum plugin; permission prompts avoided in a sandbox so Claude is not blocked on him.
13. The most important tip: give Claude a way to verify its work; he says it improves the result 2 to 3x; every change to claude.ai/code is tested in a browser via the Chrome extension.

**July 2026 thread.** "one person is 10x'ing their output with Claude but the rest of the org hasn't caught up." Each step needs bottlenecks broken and guardrails built, not just more tokens: self-verification, auto mode, default automated code and security review, and "interfaces that let you manage multiple agents at once (Agent view in CLI, Desktop app, iOS and Android apps, Tag)". Measure return as "would you have spent engineering effort on this anyway?", not usage. Anthropic is "on step 3 and pushing toward 4".

**"Steps of AI Adoption" page (2026-07-16).** A table of steps with an agent-count column (~1, ~10, ~100, ~1,000+; the column is labelled "Agents"):
| Step | Role | What it looks like | Bottleneck |
|---|---|---|---|
| 0 Gated | — | Old models, gateways, no hosting path | Legacy approvals, cost-per-token focus |
| 1 Assisted | "a pair" | One agent, one session, review almost every change; you "sit and watch" | Your attention; low trust means you read everything |
| 2 Parallel | "Orchestrator" | 5 to 10 agents at once, each on its own worktree or checkout; Claude checks tests, build, lint, security scan before you see it; auto mode on; automated code and security review on by default; you review final diffs | "Reviewing output" (checking "six streams"); prompting and steering while juggling sessions |
| 3 Supervised autonomy | "Manager of managers" | Claude writes nearly all code; maintenance runs in the background | "Trust in the loop and your team's decision throughput"; the trap is scaling agent count before the loop has earned trust |
| 4 AI-native | "VP steering by intent" | Most agents started by Claude; "monitor by exception" | Finding work to automate; guardrails per type of work |
Step 2's guardrails include: manual code review, merge and security review, and "Hold the same quality bar for human and agent-generated code"; pre-approved safe commands; automatic lint/test/typecheck; end-to-end verification. Step 2's tools include agent view, worktree isolation and remote control to monitor agents from a phone.

## Key quotes
- "I run 5 Claudes in parallel in my terminal. I number my tabs 1-5, and use system notifications to know when a Claude needs input" (Jan thread, post 1)
- "give Claude a way to verify its work. If Claude has that feedback loop, it will 2-3x the quality of the final result." (Jan thread, post 13)
- "Hold the same quality bar for human and agent-generated code" (Steps page, step 2 guardrails)
- "your trap is scaling agent count before the loop has earned widespread trust." (Steps page, step 3)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: same gates for every lane; review capacity is the binding constraint | Step 2: same quality bar for human and agent code; the bottleneck is reviewing several output streams | ✅ confirmed |
| S-065: humans became the bottleneck at Anthropic | Step 1 bottleneck is attention; step 3 bottleneck is trust and "decision throughput" | ✅ consistent |

## Relevance to our framework
Vendor-insider evidence, so read with that bias: the numbers are one expert's practice and Anthropic's own maturity model, not measurements.
- **(a) Pattern:** *parallelism is earned by verification*: before running 5 to 10 sessions, each change must self-verify (tests, build, lint, scan) and get automated review, so the human reviews final diffs only; each session in its own worktree; plan-first sessions; one team rule file that grows from mistakes; status via notifications/agent view; hand-off between local, web and phone sessions.
- **(b) Lightest adoption:** our gates already run on every `session` PR, so lane C gets "same quality bar" for free. Add one rule to the lane C guidance: a person's parallel ceiling is set by the gates, not by the tool; if an item's verification is weak, keep it in the person's single primary session. Handoff between attended and unattended should reuse the vendor's own mechanism (teleport, `&`, background sessions) and land as the same tracker item, not a factory feature.
- **(c) Values:** serves *doors, not a harness* (2: the person keeps their CLI and its agent view), *safe by structure* (5: gates, not prompts, hold the bar) and *protect human attention* (8). The "~1,000+ agents" step strains *autonomy inside bounds* (6) and is outside our scope.
