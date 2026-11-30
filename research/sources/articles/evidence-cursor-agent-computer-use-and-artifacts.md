# Cursor agents can now control their own computers (+ Cloud Agents "Capabilities" docs)

> **Source record**
> - **ID:** S-161
> - **Author / org:** Jonas Nelle and Alexi Robbins, Cursor (Anysphere); docs by Cursor
> - **Type:** article (company blog post) + product docs (folder: `articles/`)
> - **Date:** 2026-02-24 (blog); docs undated, current as retrieved
> - **URL:** https://cursor.com/blog/agent-computer-use ; https://cursor.com/docs/cloud-agent/capabilities (Markdown: https://cursor.com/docs/cloud-agent/capabilities.md)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (blog text and capabilities page); embedded videos not watched; linked self-hosted computer-use, setup and builds pages not read
> - **Cited in:** —
> - **Agenda:** Q23
> - **Content policy:** notes only (copyrighted)

## Summary
Cursor's blog announces cloud agents that each run in an isolated VM with a full desktop, so they can start dev servers, use the app they changed in a browser or desktop app, iterate until it works, and return merge-ready PRs with **artifacts** (videos, screenshots, logs) that let a reviewer validate the change without checking out the branch. Cursor says more than 30% of the PRs it merges are now created by agents working autonomously in cloud sandboxes. The capabilities docs add the mechanics: artifacts attached to the PR (embedding into GitHub PR descriptions is opt-in and uses long unguessable public URLs), a human can take over the remote desktop, agents can **subscribe** to CI results and review comments and keep working, and they auto-fix GitHub Actions failures on their own PRs with explicit stop rules. This complements S-038 (which covers Cursor's governance and deployment) with the testing and evidence side.

## Detailed notes

### Blog: "Cursor agents can now control their own computers"
- Thesis: agents hit a ceiling without the ability to use the software they build. Giving each agent a VM removes local resource contention and enables parallelism.
- Cloud agents "onboard themselves onto your codebase" and set up their environment; cursor.com/onboard lets you watch the agent configure itself and record a demo.
- Internal use for about a month before launch; developers delegate larger tasks instead of micro-managing.
- Examples, each with a recorded video artifact:
  - **Feature:** links from plugin components to their GitHub source; the agent recorded itself clicking through an imported plugin to verify links. For local testing it temporarily bypassed a feature flag and reverted before pushing, then rebased and squashed.
  - **Vulnerability reproduction (from Slack):** built an exploit HTML page, ran a local backend, loaded it in Cursor's in-app browser, recorded the full attack flow, took a screenshot, and committed the demo file; replied in the Slack thread with a summary.
  - **Quick fix:** dynamic lint label; tested two cases (file with errors, clean file) in the desktop app; video shows the clean-file case.
  - **UI testing:** a 45-minute walkthrough of the docs site (sidebar, navigation, search, copy button, feedback dialog, table of contents, theme switching) with a summary of features tested.
- What's next: "self-driving codebases" where agents merge PRs, manage rollouts and monitor production; focus on coordinating many agents and on models that learn from past runs.

### Docs: Capabilities
- **Computer use:** each cloud agent has an isolated VM with a full desktop; mouse and keyboard control of desktop and browser. On self-hosted workers, `--computer-use` enables it (macOS helper app or Linux X11 display).
- **Demos and Artifacts:** screenshots, videos and log references are attached to the PR. "Allow posting artifacts to GitHub" (dashboard setting) embeds them in PR descriptions; because GitHub's image proxy needs public URLs, these use long, unguessable URLs viewable without authentication.
- **Remote desktop control:** a human can take over the agent's desktop and hand control back.
- **Cursor Cloud MCP (diagnostics):** run info, run events (including `artifact_created` "Walkthrough artifact uploaded", `pr_created`, setup events), transcripts, diff metadata, setup logs; environment tools let the agent `propose-environment-json` (install/start commands for human review), `trigger-environment-build`, `take-environment-snapshot` after verifying setup, and `request-environment-setup-actions` (e.g. ask for a secret).
- **Subscriptions:** the agent subscribes to GitHub PR activity and CI results, Slack replies, Linear changes or timers, ends its turn, and wakes on events. A CI subscription waits for every check on the commit and delivers one commit-wide result; a pending human-approval check holds it back, so Cursor recommends finishing such checks with `action_required`. Max 180 days; service-account agents cannot subscribe.
- **Fixing CI failures:** agents auto-fix CI failures on PRs they created (GitHub Actions only). They skip if a human pushed a commit, a human sent a follow-up, the same check fails on the base commit, or after 10 CI-failure follow-ups. Can be turned off per user or per PR (`@cursor autofix off`). Teams/Enterprise only.

## Key quotes
1. "Agents are only as capable as the environment they run in." (blog, opening)
2. "More than 30% of the PRs we merge at Cursor are now created by agents operating autonomously in cloud sandboxes." (blog)
3. "These artifacts are attached to the PR so you can quickly validate changes without checking out the branch locally." (docs, Demos and Artifacts)
4. "Agent tasks rarely end with the last commit. CI has to pass." (docs, Subscriptions)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Human reviewers should not need to clone the repo; PRs attach screenshots or screen recordings (S-053) | Cursor attaches videos, screenshots and logs to PRs explicitly so reviewers need not check out the branch; embedding in the GitHub PR body is opt-in | ✅ confirmed for Cursor |
| Cursor runs agents in isolated VMs with artifacts (S-038) | Confirmed and detailed: full desktop, computer use, remote takeover | ✅ confirmed |

## Relevance to our framework
- **(a) Creating its own tests and harnesses:** Cursor's agent-led environment setup is a concrete model: the agent proposes install/start commands for human review, test-builds them, and snapshots the machine once it has verified the app runs. Our factory can make "can I start the service and reach it?" the first onboarding gate per project, with a human approving the environment definition.
- **(b) Choosing the method per project:** computer use (full desktop) is the generic fallback when no project-specific harness exists (desktop apps, Electron, odd UIs); the examples show the agent choosing between browser, in-app browser and desktop app per task.
- **(c) Capturing and attaching evidence:** adopt (1) video + screenshot + log artifacts per run attached to the PR, (2) an `artifact_created` event in the run log so evidence is auditable, (3) an explicit decision about artifact visibility (Cursor's public-unguessable-URL trade-off is a governance choice we must make per client), and (4) CI as a subscribed event with stop rules (no fixing over human commits, skip if failing on base, cap the number of attempts).
