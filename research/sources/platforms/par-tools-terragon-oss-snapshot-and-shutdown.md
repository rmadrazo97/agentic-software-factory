# Terragon (terragon-labs/terragon-oss): cloud background agents with task status board, PR and CI status, git checkpointing, `terry pull` local handoff, concurrency caps — and its shutdown (February 2026)

> **Source record**
> - **ID:** S-585
> - **Author / org:** Terragon Labs
> - **Type:** platform/repository (open-source snapshot of a shut-down product; README and in-repo docs site)
> - **Date:** snapshot notice 2026-01-16; service ended 2026-02-09; last commit 2026-02-10
> - **URL:** https://github.com/terragon-labs/terragon-oss (README, LICENSE, `apps/docs/content/docs/`: resources/shutdown.mdx, tasks/managing-tasks.mdx, configuration/git-checkpointing.mdx, integrations/cli.mdx, resources/billing.mdx, resources/common-issues.mdx, agent-providers/claude-code.mdx and codex.mdx, configuration/environment-setup/sandbox.mdx)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for the files named above; other docs pages (automations, GitHub/Slack integrations, early-access features) only grepped.
> - **Cited in:** —
> - **Agenda:** Q34
> - **Content policy:** notes only (Apache-2.0 code; docs paraphrased; trademark policy in TRADEMARKS.md)

## Summary
Terragon was a hosted service for "delegating work to coding agents in the cloud": each task ran Claude Code, Codex, Amp, Gemini or OpenCode in its own sandbox container (2 CPU / 4 GB), on its own branch, with automatic commits, PRs and AI-written descriptions. Its task list is a compact **status board**: per-task state (Unread, Pending, Running, Complete, Error), PR state (Draft default, Open, Merged, Closed) and CI state next to each task. It let users bring their own Claude or ChatGPT subscription, **queued tasks when the subscription's rate limit was hit**, capped **concurrent tasks per plan (3 on Core, 10 on Pro)** and offered `terry pull` to take a cloud task over locally. It shut down on **9 February 2026** for lack of traction and recommended Claude Code on the web and Codex Web instead; the code is published as an as-is Apache-2.0 snapshot.

## Detailed notes

### Features (README)
- Multi-agent: Claude Code, OpenAI Codex, Amp, Gemini (OpenCode in the docs).
- Sandbox isolation: each agent in an isolated sandbox container with its own repo copy, so concurrent tasks do not affect each other or the local machine.
- Git workflow: unique branch per task; work checkpointed and pushed with AI-generated commits and PRs; can be disabled.
- Local handoff and MCP: the `terry` CLI pulls a task locally to continue it and is also an MCP server for creating/managing tasks from MCP clients.
- BYO subscription and API keys; automations (recurring or event-triggered on new issues/PRs); @-mention in Slack/GitHub; real-time streaming with browser notifications when tasks complete.
- Stack: Next.js app, Postgres, Redis, a WebSocket broadcast service, sandbox providers (an E2B package is in the repo), R2 storage, a GitHub App for auth.

### Task board (Managing Tasks)
- Each task shows: task status, auto-generated title, created time, repo and branch, PR status, CI status, lines changed, running agent icon.
- Task status: Unread (updated but not viewed), Pending (queued or waiting for sandbox), Running, Complete, Error.
- PR status: Draft (default), Open, Merged, Closed. CI status: Pending, Success, Failure.

### Git checkpointing (default on)
- New branch per task to protect the default branch; commits all session changes at task end with descriptive messages and PR descriptions; stores diffs between checkpoints; auto-retries a failed commit/push via a follow-up message to the agent. Can be disabled per task (e.g. for Graphite users), with a warning that branches and PRs then stop.

### Limits and queues
- Plans: Core $25/user/month, up to 3 concurrent agent tasks, 5 automations; Pro $50/user/month, up to 10 concurrent tasks, unlimited automations. Sandboxes 2 CPU / 4 GB / 20 GB.
- Soft limit on new sandboxes per user per hour: tasks wait ("Waiting for a Sandbox to be Available") and start automatically after 5–10 minutes.
- CLI: daily limit of 50 tasks per user.
- Subscription rate limits: when the user's Claude or OpenAI subscription hits its limit, Terragon queues new tasks and messages and submits them automatically after the reset.

### Shutdown
- Announced with one month of runway; service ended 2026-02-09, sandboxes terminated, subscriptions cancelled, credits refunded. Stated reason: did not reach the traction needed for a sustainable business. Recommended alternatives: Claude Code on the web and Codex Web.

## Key quotes
1. "This repository is an open-source snapshot of Terragon at the time of shutdown. It is provided as-is" (README notice, 2026-01-16)
2. "Unfortunately, we weren't able to reach the level of traction needed to turn Terragon into a sustainable, long-term business." (shutdown.mdx)
3. "When you hit a rate limit associated with your Claude subscription, Terragon automatically queues new tasks and messages until your rate limit resets" (claude-code.mdx)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Brief lists Terragon as a current orchestrator | Terragon shut down 2026-02-09; only an as-is Apache-2.0 snapshot remains | ⚠️ differs: discontinued |
| F-003 / values: size queues to capacity (`maxOpenPRs`) | Terragon capped concurrency per plan (3/10) and queued work at provider rate limits | ✅ consistent pattern (capacity-based, not review-based) |

## Relevance to our framework
- **(a) Pattern:** one row per task carrying *task state + PR state + CI state + diff size*, with an *Unread* marker; concurrency caps with a queue rather than a rejection; queue-at-rate-limit for subscription runs; a CLI that pulls a cloud task into a local checkout.
- **(b) Lightest adoption:** the factory's work item already maps to one branch and one PR; expose the same three states (item, PR, CI) on every door's status list, and queue (not fail) runs when a cap or provider limit is reached — which the model-access design already does for the PoC.
- **(c) Values:** supports *protect human attention* (Unread + CI status on one row) and *autonomy inside bounds* (caps). Its shutdown is evidence for *seams, not vendors* and *the client owns it*: a third-party orchestration layer can vanish within a month, so session state must live in the client's git and forge, not in the orchestrator.
