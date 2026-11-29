# @semantic-release/github: `successComment`, `successCommentCondition` and `releasedLabels` (comment "resolved in version X" on every issue and PR a release ships)

> **Source record**
> - **ID:** S-327
> - **Author / org:** semantic-release project (`semantic-release/github` plugin, open source)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** unknown (living README and source; repository HEAD as cloned on 2026-11-29)
> - **URL:** https://github.com/semantic-release/github (README.md, `lib/success.js`, `lib/get-success-comment.js` read from a shallow clone)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (README options section and the success-step source code)
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only, with short quotes of the default comment text (code license: MIT)

## Summary
The GitHub plugin of semantic-release runs a "success" step after each automated release. It finds every pull request associated with the released commits and every issue those PRs or commits close via GitHub closing keywords ("fixes #123"), then posts a comment on each one saying it shipped in version X, with a link to the release, and adds a `released` label. A template condition decides which items get the comment (e.g. skip bot-created items, only issues, only a label). This is the most widely used, zero-new-system pattern for telling a requester "your request shipped in release Y": the trace is built only from conventions that already exist (closing keywords in PR bodies and commit messages, PR-to-commit associations).

## Detailed notes

### Options (README)
- **`successComment`:** comment added to each issue and pull request resolved by the release; template variables `branch`, `lastRelease`, `nextRelease`, `commits`, `releases`, `issue`. Setting it to `false` is deprecated in favour of `successCommentCondition`.
- **`successCommentCondition`:** a Lodash template that evaluates truthy or falsy per item. README examples: disable all; only issues (`!issue.pull_request`); only PRs; skip bot-created items (`issue.user.type !== 'Bot'`); only items with a chosen label.
- **`releasedLabels`:** labels added to each resolved issue and PR; default is `released`, plus `on @<channel>` for prerelease or distribution channels (e.g. "released on @next").
- **`failComment` / `failTitle` / `labels`:** when a release fails, the plugin opens (or updates) an issue titled by default "The automated release is failing 🚨", labelled `semantic-release`, listing the errors.

### How items are found (`lib/success.js`)
1. Takes the SHAs of all commits in the release.
2. Queries GitHub GraphQL `associatedPullRequests` for each commit, skipping PRs from other repositories (forks).
3. Keeps only PRs whose commits (or merge commit SHA) are actually in the release.
4. Parses **PR bodies and commit messages** with `issue-parser` for **close actions** (GitHub closing keywords), keeping references to the same repository.
5. Fetches those issues (ignoring references that do not exist, e.g. "closes #123" copied from another repo).
6. For the union of PRs and issues, evaluates `successCommentCondition`, then posts the comment and adds the labels.

### Default comment (`lib/get-success-comment.js`)
- For an issue: "This issue has been resolved in version X"; for a PR: "This PR is included in version X", followed by a link to each release (e.g. the GitHub release page), signed as the semantic-release bot.

## Key quotes
1. Default success comment: ":tada: This issue has been resolved in version ${nextRelease.version} :tada:" (README, `successComment`)
2. Source comment: "Parse the release commits message and PRs body to find resolved issues/PRs via comment keyworkds" (`lib/success.js`)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-005: trace every change from the original request to the commit and back | A release tool can walk commit → PR → closing reference → issue automatically and post back on the issue, using only existing GitHub conventions | ✅ supports (mechanism for the commit-to-request direction) |

## Relevance to our framework
- **(a) Signals entering as requests:** not covered; the plugin assumes the request already exists as a GitHub issue. If customer signals land as tracker issues (or are mirrored to one), this pattern applies unchanged.
- **(b) Dedupe and evidence:** not covered; duplicates must already be merged into one canonical issue, otherwise each duplicate gets its own comment (which may actually be desirable for requesters).
- **(c) Tracing and closing the loop:** the key adoption. Convention: **every factory PR body carries a closing reference to the request issue** ("Fixes #123" or the tracker key); at release time, a post-release step comments "shipped in vX / commit SHA, link" on the request and adds a `released` label. The condition template is the place for factory rules (e.g. only comment on items labelled `customer-request`, skip bot-created items). The issue comment is the internal signal; support tooling (S-328, S-329) turns it into a customer message. This needs no new system, only the PR-body convention the factory agents can enforce mechanically.
