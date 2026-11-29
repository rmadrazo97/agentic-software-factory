# Claude Tag (Claude in Slack channels; successor to "Claude Code in Slack")

> **Source record**
> - **ID:** S-107
> - **Author / org:** Anthropic
> - **Type:** platform/repository (product docs)
> - **Date:** unknown (docs undated; product labelled "Public Beta" when retrieved)
> - **URL:** https://claude.com/docs/claude-tag/overview (Markdown: append `.md`); also read: https://claude.com/docs/claude-tag/concepts/how-it-works.md, https://code.claude.com/docs/en/slack.md (retirement notice for the earlier Claude Code in Slack); index https://claude.com/docs/llms.txt
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: overview, how-it-works and the retired Claude Code in Slack page read in full; setup, agent identity, connectors, security and data-lifecycle pages known only from their index descriptions.
> - **Cited in:** —
> - **Agenda:** Q9, Q10 (also absorbs S-092, an overlapping Q9 record lost to a filename collision)
> - **Content policy:** notes only (copyrighted product docs)

## Summary
The earlier "Claude Code in Slack" (per-user app that opened a Claude Code web session from an @mention) is retired; on Team and Enterprise plans it is replaced by **Claude Tag**, which puts Claude into Slack channels under admin-governed, organization-level access. Anyone in a channel can tag `@Claude`; each thread becomes a working session in its own ephemeral sandbox running the same engine as Claude Code on the web, with a live checklist as the progress surface and results (answers, files, hosted pages, draft PRs) posted back in the thread. Access is set per channel by admins through service-account connectors (GitHub via the Claude GitHub App, GitLab, Jira, Datadog, etc.), while one-to-one DMs run on the sender's own claude.ai account. It is the clearest current example of "thread = session = sandbox" with shared steering.

## Detailed notes

### Retirement of the earlier integration (code.claude.com/docs/en/slack)
- "Claude Code in Slack" is retired; in a workspace not connected to Claude Tag, `@Claude` replies that the workspace is not set up.
- Team/Enterprise: use Claude Tag (setup and migration guides linked). Pro/Max/Ultra: Claude Tag is not available on individual plans; start tasks in Projects or cloud sessions instead.

### Plans, seats and billing (overview)
- Team and Enterprise only, on Anthropic's first-party service; not for third-party deployments (e.g. cloud-provider resale).
- Slack users do not each need a Claude seat. By default anyone in the paired workspace can tag `@Claude` in a channel; an Owner can restrict usage to org members or (Enterprise) roles.
- Channel, thread and group-DM work bills by usage to an org **usage balance** under an Owner-set monthly **spend limit**; a per-channel usage breakdown exists in admin settings. One-to-one DMs from linked members bill to that member's seat.

### Setup (overview; setup page not read)
- Owner runs setup once at an admin settings page: send `@Claude connect` in Slack for a pairing code, enter it, set a spend limit, add Claude to channels, launch. No per-user setup after launch.
- Claude Tag starts with no external access; admins then add connectors (service accounts), grant repositories to the Claude GitHub App, and add plugins and skills, scoped to all of Slack, one workspace or one channel.

### Interaction model (how-it-works)
- **Start:** `@Claude` plus the ask in the same message starts a working session. At a channel's top level, a channel-level session handles top-level mentions and spawns a dedicated thread session for real tasks; `!restart` replaces the channel session.
- **Progress:** working indicator with a **Stop** button in channel threads; longer tasks get a checklist edited in place. The docs warn Slack sends no notification on edits, so a thread can look frozen while work continues.
- **Steering:** any channel member can steer by replying in the thread without re-mentioning. Edits reach Claude only as notes; deleted replies are not seen; deleting the thread's first message closes the session.
- **Lifecycle:** five steps: session starts, per-thread sandbox builds, working loop runs, result lands in thread, quiet period releases the sandbox (a new reply rebuilds it). Two threads = two sessions with separate sandboxes.
- **Outputs:** Slack reply, attached file/chart, a message kept current over time, or a hosted page on claude.ai (same artifacts as Claude Code publishes) with channel-based access. Code work usually ends as a **draft PR opened under the Claude GitHub App**, linked in the thread.
- **Baseline with nothing connected:** reads the thread and channel history incl. pinned items, searches workspace content, writes and runs code in the sandbox.
- **Surfaces and identity:** channel = channel's admin-set connections, attributed to the agent's own accounts; group DM = workspace/org connections; one-to-one DM = the user's own claude.ai connectors, attributed to the user (except PRs, which the GitHub App still authors). Personal connectors can be used in channels for the user's own requests after approval.
- **Other concepts:** scheduled routines and PR-following; per-channel memory plus workspace notes from public channels read everywhere.
- Comparison table in the docs: Claude Tag = shared team work in Slack channels; Cowork = personal work in claude.ai; Claude Code = hands-on coding in your own checkout.

### Not found in the pages read
- No Microsoft Teams or Telegram support ("Claude Tag works in Slack"). No self-hosting. No explicit "open in CLI/IDE" handoff; handoff is via the GitHub PR or hosted page. Model choice is Anthropic-only.

## Key quotes
1. "The earlier Claude Code in Slack is retired." (code.claude.com/docs/en/slack)
2. "Claude Tag works in Slack." (overview, Where Claude Tag runs)
3. "Once a session is active in a thread, it belongs to everyone there." (how-it-works, walkthrough)
4. "Each thread gets its own isolated working environment." (how-it-works, Lifecycle of a request)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| New topic (Q10 chat interfaces); our docs only list Slack/Teams as an intake seam (ADR-0002, docs/01-vision.md) | Anthropic's own Slack surface is now an org-level, admin-governed channel agent, Slack-only | ✅ consistent; adds detail |

## Relevance to our framework
- **Company size:** startups and SMBs on Claude Team/Enterprise who live in Slack; not for solo founders on individual plans (not available).
- **Build vs reuse:** zero build if the client accepts Anthropic as the engine; we would only author skills/plugins and connector config. But it is not something our orchestrator can sit behind: the agent loop, sandbox and identity are Anthropic's.
- **License / neutrality:** proprietary SaaS, Anthropic models only, Slack only. Conflicts with ADR-0002 as a core interface; acceptable as an optional "bring your own Claude Tag" lane.
- **Integration pattern to copy:** mention starts a session; one thread = one session = one sandbox; anyone in the thread steers; live checklist message edited in place; Stop button; service-account identity per channel vs personal identity in DMs; draft PR as the hand-back artifact; per-channel spend limits.
