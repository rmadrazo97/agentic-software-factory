# Cursor agents can now control their own computers (+ Cloud Agents capabilities docs: artifacts in PRs)

> **Source record**
> - **ID:** S-146
> - **Author / org:** Jonas Nelle and Alexi Robbins (Cursor); Cursor documentation
> - **Type:** article (product blog post + product documentation)
> - **Date:** blog post 2026-02-24; documentation undated, read as current on 2026-11-29
> - **URL:** https://cursor.com/blog/agent-computer-use + https://cursor.com/docs/cloud-agent/capabilities
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the blog post (embedded videos not watched); documentation read for its computer-use and artifacts sections
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
Cursor gives each cloud agent its own VM with a full desktop so it can run the software it changes, click through the UI and verify its work. The agent then attaches **artifacts** (videos, screenshots and logs) to the PR, so a reviewer can validate the change without checking out the branch; a human can also take over the agent's remote desktop to try the change. Cursor reports that more than 30% of its own merged PRs are now created by agents running autonomously in cloud sandboxes, and says the developer's role is shifting to "setting direction and deciding what ships". This is the clearest vendor statement of "review the artifact, not just the code" as a way to keep human review cheap.

## Detailed notes
**Blog post.**
- Thesis: agents are limited by their environment; without being able to use what they build, they "hit a ceiling".
- Internally, Cursor gave agents VMs with full dev environments, the ability to test changes, and to "produce artifacts (videos, screenshots, and logs) so you can quickly validate their work". Released to users from web, mobile, desktop, Slack and GitHub.
- Cloud agents onboard themselves onto a codebase and "produce merge-ready PRs with artifacts to demo their changes". Users can control the agent's remote desktop to use the modified software and edit, without a local checkout.
- Isolated VMs avoid local agents competing with each other and with the developer for machine resources, enabling many in parallel.
- Internal use for about a month at the time of writing: more than 30% of merged PRs at Cursor created by autonomous cloud agents. Shift from micromanaging small tasks to delegating larger ones.
- Examples: (1) a feature linking plugin components to GitHub source, verified by navigating the UI; (2) a vulnerability reproduction triggered from Slack: the agent built an exploit demo page and the **video artifact shows the full attack flow**, plus a screenshot; (3) a lint-status label fix where the agent tested two cases and recorded itself showing the result; (4) a 45-minute UI walkthrough of the docs site with a report of features tested.
- Outlook: "self-driving codebases" where agents merge PRs, manage rollouts and monitor production; agents that learn from past runs.

**Documentation (Cloud Agents capabilities).**
- Each agent controls a full desktop with mouse and keyboard: starts dev servers, opens the app, clicks through flows, and checks changes before pushing the PR.
- Artifacts (screenshots, videos, log references) are attached to the PR so reviewers can check changes without a local checkout; an `artifact_created` event is recorded when a walkthrough artifact is uploaded.
- Embedding artifacts in GitHub PR descriptions is **opt-in** ("Allow posting artifacts to GitHub" in the Cloud Agents dashboard). Because GitHub's image proxy needs public URLs, these artifacts use long, unguessable URLs viewable without authentication: a confidentiality trade-off.
- Remote desktop takeover and hand-back; self-hosted workers need a `--computer-use` flag (macOS helper app or Linux X11).

**Not in the sources:** no data on whether artifact review is faster or catches more defects than code review; no description of how reviewers are expected to combine artifacts with diff review.

## Key quotes
1. "Agents are only as capable as the environment they run in." (blog, opening)
2. "produce artifacts (videos, screenshots, and logs) so you can quickly validate their work" (blog, opening)
3. "More than 30% of the PRs we merge at Cursor are now created by agents operating autonomously in cloud sandboxes." (blog)
4. "the role of a developer is more about setting direction and deciding what ships" (blog, before "What's next")

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-038 (Cursor Cloud Agents record): background agents that open PRs | Adds computer use, PR artifacts and remote takeover, plus the >30% internal share | ✅ extends |
| S-005 (Zubrzycki, "stop looking at the code"): judge outcomes rather than reading code | Cursor positions demo artifacts as the fast way to validate agent work, but still produces a normal PR with a diff | ⚠️ partial: artifacts complement, not replace, the code review |

## Relevance to our framework
- **(a) Deciding human vs. auto:** make an **evidence artifact a precondition** for UI-affecting agent PRs: no recording or screenshots of the changed flow → the PR cannot enter the light-review or auto lanes. For visible changes, the right human gate may be a product owner watching a 30-second recording rather than an engineer reading the diff.
- **(b) Learning criteria:** log whether the reviewer opened the artifact, the diff or both before approving, and which one caught problems; over time this shows which change classes can be approved on the artifact alone.
- **(c) Keeping review sustainable:** each autonomous PR carries a demo (video plus screenshots plus log excerpts) embedded in the description, so "one-click approve" is an informed click. Governance caveat for client work: Cursor's GitHub embedding uses unauthenticated public URLs, so a factory serving private codebases needs artifacts stored behind the client's own auth.
