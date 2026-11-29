# Commit → release → issue resolved: Sentry Releases and "Associate Commits", Datadog DORA deployment events, and semantic-release's GitHub success comments and `released` labels

> **Source record**
> - **ID:** S-323
> - **Author / org:** Sentry (Functional Software); Datadog; semantic-release project (`@semantic-release/github`)
> - **Type:** platform/repository (product docs + open-source plugin README)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://docs.sentry.io/product/releases/ ; https://docs.sentry.io/product/releases/associate-commits/ ; https://docs.datadoghq.com/dora_metrics/setup/deployments ; https://github.com/semantic-release/github (README)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the four pages above read (Sentry and Datadog via fetch summaries; semantic-release README from raw GitHub). Not read: Sentry deploys/`sentry-cli deploys new` page, Datadog Source Code Integration page (only seen through search snippets, not used for claims).
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only for Sentry and Datadog docs (copyrighted). `semantic-release/github` is MIT-licensed; short excerpts only.

## Summary
Monitoring and release tools already treat **"resolved" as "in a release that contains the fixing commit"**, not "merged". Sentry links commits to releases (`sentry-cli releases set-commits --auto`), lets a commit or PR say `Fixes SENTRY-317`, and marks the issue resolved only when a release containing that commit is created, reopening it as a regression if it recurs in a newer release. Datadog's deployment events carry `repository_url` + `commit_sha` so it can compute which commits went out in each deploy (and change lead time). semantic-release closes the human loop: after a release it comments on every issue and PR resolved by it ("This issue has been resolved in version X") and adds a `released` label.

## Detailed notes

### Sentry Releases
- A release is a version of code deployed to an environment. Tell Sentry before deploying; otherwise it creates the release on first event.
- **Associating commits** (`set-commits --auto` uses the repo integration or local git, from the previous release's head to the current one; or explicit `repo@from..to`) enables: commits and authors on the Release Details page, **suspect commits** (needs patch data), suggested assignees (needs author email), and issues resolved by those commits. Error issues only.
- **Resolve via commit:** put the short ID in the message (docs example ends with `Fixes SENTRY-317`); Sentry links the commit to the issue but resolves it **only when a release containing the commit is created**. For PRs, `fixes <SHORT-ID>` in title or description resolves when the merge commit is in a release.
- **Resolution modes:** resolve now; resolved in current release; resolved in next release; resolved in a commit (waits for a release with that commit). A later event in a newer release marks the issue a **regression** and returns it to triage.
- Deploy email notifications exist; release health tracks adoption and crash-free sessions.

### Datadog DORA deployment events
- Three sources: APM Deployment Tracking (the reserved `version` tag), the DORA API (`POST /api/v2/dora/deployment`), or `datadog-ci dora deployment` from CI.
- Fields: `service`, `started_at`, `finished_at` required; `repository_url` and `commit_sha` optional but **required for change lead time**; also `env`, `team`, `version`, `id`, custom tags. The CLI infers git URL and SHA when the CI job runs on the deployed revision.
- Datadog finds **all commits deployed between one deployment and the previous one** using synced repo metadata; for APM-tracked deploys, lead time runs from commit creation to first observation in a new version. Monorepos: declare code locations per service so only relevant paths count.
- Rollbacks are detected when an earlier version is redeployed; rollforwards by rules such as revert PRs and hotfix labels.

### semantic-release `@semantic-release/github`
- `success` step: comments on each GitHub issue or PR **resolved by the release** (issues found via GitHub closing keywords; PRs via their commits) and adds `releasedLabels` (default `released`, or `released on @<channel>`). Default comment: "This issue has been resolved in version ${nextRelease.version}" with a link to the GitHub release. Comment text is a template; `successCommentCondition` can restrict it (e.g. only issues, skip bot-created items, filter by label).
- `fail` step opens or updates an issue listing why the release failed.
- Needs `issues: write` (and PR) permissions in the workflow.

## Key quotes
- Sentry: a release is "a version of your code deployed to an environment."
- Datadog: "change lead time is calculated from commit creation to when the commit is first observed in a new version."
- semantic-release default success comment: "This issue has been resolved in version ${nextRelease.version}".

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-278/S-289 (Q25): Sentry groups errors into issues and Seer can open fix PRs | This adds the other half: the fixing commit resolves the Sentry issue only when a release containing it exists | ✅ complements |

## Relevance to our framework
- **(a) Signals entering as requests:** an error issue (Sentry short ID) is itself a machine-generated customer signal; the same `Fixes <ID>` convention links it to the code.
- **(b) Dedupe and evidence:** Sentry's grouping (S-289) is the dedupe; the release record is the evidence that the fix shipped, and regression detection reopens it automatically.
- **(c) Trace and close the loop:** three reusable rules. (1) **Every deploy records its commit SHA and the previous deploy's SHA** (Sentry `set-commits`, Datadog `commit_sha`), so "which requests shipped in this deploy" is a `git log prev..current` scan for tracker keys. (2) **"Resolved" means "contained in a release"**, and a recurrence reopens it. (3) **After release, post back on every resolved item** with the version (semantic-release's comment + `released` label), which is the hook for telling the customer. All three are CI steps on existing tools.
