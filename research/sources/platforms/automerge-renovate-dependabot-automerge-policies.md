# Renovate automerge, Minimum Release Age and Merge Confidence (+ Dependabot auto-merge and cooldown)

> **Source record**
> - **ID:** S-126
> - **Author / org:** Renovate maintainers / Mend.io (Renovate docs); GitHub (Dependabot docs)
> - **Type:** platform/repository (official documentation, Renovate docs read from the renovatebot/renovate repository)
> - **Date:** unknown (living docs, read from the `main` branch on 2026-11-29)
> - **URL:** https://docs.renovatebot.com/key-concepts/automerge/ (+ https://docs.renovatebot.com/key-concepts/minimum-release-age/, https://docs.renovatebot.com/merge-confidence/, https://docs.renovatebot.com/upgrade-best-practices/; sources at https://github.com/renovatebot/renovate/tree/main/docs/usage) · Dependabot: https://docs.github.com/en/code-security/dependabot/working-with-dependabot/automating-dependabot-with-github-actions and https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference (`cooldown`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the Renovate automerge, merge-confidence and Dependabot Actions pages; Minimum Release Age read in its main sections (the per-package-manager and registry tables skimmed); Dependabot options reference read for `cooldown` only
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
Dependency bots are the most mature precedent for machines merging code with no human. Renovate's documentation turns that into explicit policy: automerge only update *classes* you would merge without reading (lock-file maintenance, dev tooling, non-major SemVer updates past 1.0), always wait for required tests, wait out a **minimum release age** (the maintainers recommend 14 days for third-party packages) so registries can pull malicious releases, and only pull a human in when tests fail. Mend's Merge Confidence adds a crowd-sourced signal (age, adoption, test pass rate across Renovate users) that can gate automerge. Dependabot reaches the same pattern with a GitHub Actions workflow that reads update metadata and enables native auto-merge, plus a default 3-day cooldown. Security fixes bypass both waiting periods.

## Detailed notes

**Renovate: automerge mechanics**
- Renovate waits for required tests before automerging; without tests it will not automerge unless `ignoreTests: true` (the docs strongly recommend tests).
- It merges only one branch per target branch per run, because each merge changes the "Git state" of the remaining branches; branches must be up to date with the base first. The docs advise allowing about two hours.
- Recommended policy: "enable automerge for any dependency update where you would select 'merge' anyway"; keep it off where you would read changelogs or code. Works well for `devDependencies`; production dependencies only with good test coverage.
- Lowest-risk class: `lockFileMaintenance` (definitions unchanged, lock file refreshed).
- Common rule: automerge `minor` and `patch` updates, excluding current versions `0.x` (`matchCurrentVersion: "!/^0/"`), since pre-1.0 SemVer allows breaking changes anytime.
- `automergeType: branch`: Renovate pushes passing updates straight to the base branch with no PR at all ("silent" merges); if tests fail it raises a PR for a human. Not possible where branch protection requires PRs.
- **Human routing:** with automerge on, Renovate adds no assignees or reviewers at PR creation "to decrease notifications noise"; only if tests fail does it add them. `assignAutomerge` overrides this.
- Platform integration: uses GitHub native auto-merge by default (`platformAutomerge`); supports GitHub Merge Queue (via auto-merge or by enqueuing itself) and GitLab merge trains (asks GitLab to add the MR to the train once its pipeline succeeds; needs GitLab 17.11+).
- Blockers it documents: required reviews (work-arounds: bypass list, the `renovate-approve` helper apps, or `autoApprove` on GitLab/Azure/Gerrit), CODEOWNERS, committer restrictions.
- Org-wide config is inherited (e.g. from a `.github` repo preset) and a repo can override it, e.g. turn automerge off for everything.

**Minimum Release Age ("dependency cooldown")**
- Purpose stated as supply-chain risk reduction, not slowing updates: e.g. `minimumReleaseAge = 14 days` gives security researchers and scanners time to catch malicious packages.
- Each version waits separately; while waiting, Renovate sets a pending status check (`renovate/stability-days`), and with the recommended `internalChecksFilter=strict` it creates no branch or PR at all until the age passes (pending items show on the Dependency Dashboard, where a human can force them).
- The release timestamp must come from the registry, not the publisher, so a maintainer cannot back-date a release to skip the wait.
- Recommended to also set the age in the package manager itself, because lock-file updates can pull transitive dependencies Renovate does not see.
- **Security updates bypass** `minimumReleaseAge` and are raised immediately.
- Upgrade best-practices page: "Wait two weeks before automerging third-party dependencies"; a human can request an update now from the Dashboard.

**Merge Confidence (Mend)**
- PR badges: Age, Adoption (share of Renovate users on this release), Passing (share of updates with passing tests), Confidence (Low / Neutral / High / Very High).
- Built from millions of Renovate PRs since 2017; percentages are weighted toward organizations, private repos and projects with reliable tests. The algorithm is private.
- npm packages can only reach High confidence after 3 days (npm's unpublish window).
- Paid "Merge Confidence Workflows" allow policies such as "only raise a PR once the update is in High confidence" or "automerge Very High confidence updates".

**Dependabot (GitHub docs)**
- Auto-merge pattern: a workflow on `pull_request`, gated on `github.event.pull_request.user.login == 'dependabot[bot]'`, runs `dependabot/fetch-metadata` (outputs such as `dependency-names`, `dependency-type`, `update-type` e.g. `version-update:semver-patch`) and then `gh pr merge --auto`. Native auto-merge merges "when any tests and approvals required by the branch protection rules are successfully met". A separate example approves with `gh pr review --approve`.
- The docs advise requiring status checks on the target branch so auto-merge cannot skip tests; a merge queue needs a PAT or App token, not `GITHUB_TOKEN`.
- Dependabot workflows run even where Actions is disabled or restricted by policy.
- `cooldown` (version updates only, never security updates): default 3 days even when unset; per-SemVer `semver-major-days` / `minor` / `patch`; `include` / `exclude` lists (exclude wins).

## Key quotes
1. "In general, we recommend you enable automerge for any dependency update where you would select \"merge\" anyway." (Renovate, Recommendations from the Renovate maintainers)
2. "If tests subsequently _fail_, making automerge not possible, then Renovate will add the configured assignees and/or reviewers." (Renovate, Assignees and Reviewers)
3. "By waiting two weeks before automerging the dependencies, you give the upstream registries time to pull malicious dependencies, before Renovate merges them." (Renovate, Upgrade best practices)
4. "Security updates bypass any `minimumReleaseAge` checks, and so will be raised as soon as Renovate detects them." (Renovate, Minimum Release Age)
5. "The algorithm that decides on the values is private and is not something we plan to share." (Renovate, Merge Confidence)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003 lane B: dependency and security updates are event-triggered autonomous maintenance work | Both bots open such PRs on their own and can merge them with no human when tests pass; security updates skip waiting periods | ✅ consistent |
| I-011: "AI may approve the lowest tier" | Here the lowest tier is defined by update *class* (lockfile, devDeps, non-major ≥1.0) plus tests plus an age delay, not by an AI judgment | ⚠️ different mechanism (rule-based, no AI) |

## Relevance to our framework
- **(a) Deciding human vs. auto:** classify work by *change class* before any model judgment: e.g. lockfile refresh, dev tooling, non-major bumps are auto-merge classes; majors and `0.x` need a human. "Automerge what you would merge anyway" is a good default test for any factory class. Add a time/soak gate (release age, cooldown) as a risk control that costs no human attention, with a documented bypass for urgent security fixes.
- **(b) Learning criteria:** Merge Confidence shows a criterion learned from *outcomes across many repos* (adoption, test pass rate), not from one team's opinions. A consulting factory serving many clients could pool anonymized outcome data per change class the same way.
- **(c) Sustainable review:** "no reviewer until it fails" is the cleanest noise rule we have seen: humans are not notified about auto-merging PRs at all and get pulled in only on failure. The Dependency Dashboard is a single place where a human can force held-back items, instead of a PR per item. Also note `automergeType: branch` (no PR at all) as the extreme of the spectrum.
