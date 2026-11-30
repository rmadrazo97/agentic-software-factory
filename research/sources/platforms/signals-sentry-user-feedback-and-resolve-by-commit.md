# Sentry docs: "User Feedback" (widget, crash-report modal, AI summaries, spam detection, issue creation), "User Feedback Basics" (tags for routing) and "Associate Commits › Resolve Issues by Commit"

> **Source record**
> - **ID:** S-317
> - **Author / org:** Sentry (product documentation)
> - **Type:** platform/repository (product docs) (folder: `platforms/`)
> - **Date:** unknown (living documentation; current as retrieved)
> - **URL:** https://docs.sentry.io/product/user-feedback/ ; https://docs.sentry.io/product/sentry-basics/user-feedback-basics/ ; https://docs.sentry.io/product/releases/associate-commits/#resolve-issues-by-commit (all read as `.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 "User Feedback" read in full; "User Feedback Basics" and "Associate Commits" read in the relevant sections only (routing tags, privacy fields; resolve-by-commit); the setup and Session Replay privacy pages were not read
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (copyrighted)
> - **Related records:** S-278 (Seer Autofix), S-289 (issue grouping) and S-323 (Sentry Releases and Associate Commits, recorded in parallel; overlaps this record only on "resolve by commit"). This record covers the **end-user feedback** channel and the commit-message convention that resolves issues on release.

## Summary
Sentry's User Feedback turns an in-app "report a bug" widget (or a crash-report modal shown after an error) into a feedback item that already carries the debugging context: the linked error, up to 60 seconds of session replay before submission, the page URL, tags and optionally a screenshot and email. Feedback can be routed by tags, summarized and categorized by AI, filtered for spam by an LLM (spam never triggers alerts), and pushed into GitHub or Jira either by hand (with a link back and the user's message) or automatically through an alert rule. On the code side, a `Fixes SENTRY-317` line in a commit or PR links the fix to the issue, and Sentry marks the issue resolved only **when a release containing that commit is created**, not when the commit is seen.

## Detailed notes

### Collecting feedback with context
- Purpose: catch problems errors don't show (broken permission flows, links, typos, misleading UX, business-logic flaws) and link them to errors, replays and tags.
- **Widget** fields (depending on what is required and available): user description, screenshot, user email, associated replay (up to 60 seconds before submission), URL, tags. **Crash-report modal:** description, a preview and link of the Sentry issue, URL, tags. An API exists for custom UIs.
- Basics guide: tag each widget placement with a standard key (e.g. `feedback.source:checkout`, `feedback.type:beta`) to route feedback to the owning team's Slack/Teams channel; thumbs up/down tags for sentiment; name and email fields can be hidden for frictionless feedback (`showName: false`, `showEmail: false`), or email required for post-transaction follow-up.

### Triage
- Inbox-style list, newest unresolved first; resolve (bulk), assign, mark as spam.
- **AI summaries:** a summary of common sentiments across the selected projects and range, plus AI-generated categories that act as filters (e.g. "performance").
- **Spam detection** (if generative AI features are enabled): an LLM classifies submissions; likely spam goes to a Spam folder and **bypasses feedback alerts**. The model runs inside Google Cloud with no data stored, under the existing sub-processor agreement; projects can opt out.
- Search, e.g. `url:*/payments/*`.

### From feedback to tracker issue
- With GitHub/Jira integrations, create or link an external issue from the feedback detail; the default description contains the basic details, **a link to the feedback in Sentry and the user's message**, and is editable.
- **Automated issue creation:** an alert rule with `Issue Category is equal to Feedback` and an issue-creation action creates a GitHub/Jira issue for every new feedback (labels and assignee configurable).

### Resolve issues by commit (trace to release)
- Once commits are associated with releases, include the issue short ID in a commit message (e.g. `Fixes SENTRY-317`); Sentry references the commit on the issue at once but marks the issue **resolved in the release** that includes the commit. The same works with `fixes <SHORT-ID>` in a PR title or description: the issue resolves when the PR's merge commit is in a release.
- Note on identity: GitHub's "keep my email private" setting prevents Sentry from mapping commit authors to users for suggested owners.

## Key quotes
- "Sentry then links that feedback to available rich debugging context, including errors, replays, and tags such as URL" (User Feedback › intro)
- "feedback that's labeled as spam will bypass any User Feedback Alerts you may have configured" (Spam Detection)
- "When Sentry sees this commit, we'll reference the commit in the issue, but we won't mark the issue as resolved immediately." (Resolve Issues by Commit)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-278/S-289 frame Sentry as an error-signal source for agent requests (Q25) | Sentry also carries *human* end-user feedback, already joined to the error and replay, and can file it into GitHub/Jira automatically | ✅ extends (same pipeline serves Q27) |

## Relevance to our framework
- **(a) Signals entering as requests:** in-app feedback is the cheapest customer signal to make agent-ready because it arrives **with machine evidence attached** (error, replay, URL, release). Tag every feedback entry point with a standard `source` key so routing is a rule, not a judgement. Auto-filing every feedback item into the tracker is possible, but it should go to the intake inbox, not straight to an agent.
- **(b) Dedupe and evidence:** LLM spam filtering before alerting is a cheap first gate against noise (and a natural place to also flag injection attempts). The tracker issue keeps a link back to the original feedback plus the user's own words. PII: email is optional per entry point; replay and screenshots are sensitive and should stay in Sentry (link, don't copy).
- **(c) Trace and close the loop:** `Fixes <ID>` in commit/PR text + **"resolved in release X" rather than "resolved on merge"** matches Linear's Releases pattern (S-322): the closing event is the release containing the commit. This is a second vendor converging on the same convention.
