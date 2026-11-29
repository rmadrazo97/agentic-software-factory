# Linking code to tracker items: GitHub "Linking a pull request to an issue", GitLab "Managing issues" (automatic closing) and "Crosslinking issues", Jira "Reference work items in your development work"

> **Source record**
> - **ID:** S-320
> - **Author / org:** GitHub (docs); GitLab (docs); Atlassian (Jira Cloud support docs)
> - **Type:** platform/repository (product documentation)
> - **Date:** unknown (living docs, read 2026-11-29)
> - **URL:** https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue ; https://docs.gitlab.com/user/project/issues/managing_issues/ ; https://docs.gitlab.com/user/project/issues/crosslinking_issues/ ; https://support.atlassian.com/jira-software-cloud/docs/reference-issues-in-your-development-work/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the four pages above read in full (via fetch summaries). Not read: Jira "smart commits" page (the URL tried, `.../process-work-items-with-smart-commits/`, returned 404), GitLab admin page for a custom closing pattern, GitHub's "Development" sidebar page.
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (copyrighted)

## Summary
The three big code hosts and trackers already offer a zero-infrastructure trace from request to code: put the tracker key in the branch name, commit message or PR title/description, and the tracker shows the linked branches, commits, PRs (and, in Jira, builds and deployments). GitHub and GitLab add **closing keywords** (`Fixes #10`, `Closes group/project#123`) that close the issue when the change lands on the default branch. The conventions are free text, so they work for humans and agents alike, but they only behave as documented on the default branch and within per-PR limits.

## Detailed notes

### GitHub: linking a PR to an issue
- **Closing keywords:** close/closes/closed, fix/fixes/fixed, resolve/resolves/resolved; case-insensitive, may be followed by a colon (`Closes: #10`).
- **Syntax:** same repo `Closes #10`; other repo `Fixes octo-org/octo-repo#100`; several issues need the keyword repeated for each (`Resolves #10, resolves #123`).
- **Default branch only:** keywords in a PR description work only if the PR targets the default branch; otherwise they are ignored, no link is created, and merging does nothing to the issue.
- **Commit messages:** a keyword in a commit message closes the issue when the commit reaches the default branch, but the PR is then *not* listed as a linked PR.
- **Manual linking:** anyone with write access can link from the PR's or the issue's "Development" sidebar (issue side may be in another repo). Only manually linked PRs can be manually unlinked; keyword links are removed by editing the description.
- **Limits:** up to 10 issues per PR and 10 PRs per issue.
- Linking a PR can move the issue's project status to "In progress"/"In review".

### GitLab: automatic issue closing and crosslinking
- **Keywords:** Close, Fix, Resolve, **Implement** and their inflections. References can be `#123`, `group/project#123`, a full issue URL, or a work-item URL. The default closing-pattern regex also matches Jira-style keys.
- Example from the docs: `Closes #4, #6, Related to #5` closes #4 and #6 on merge, while #5 is only marked related.
- **Trigger:** issues close when the commit is pushed to, or the MR merged into, the default branch. The MR widget shows which issues will close. GitLab checks at merge time that the merger may close the targeted issues; with auto-merge on, the close list is frozen.
- **Off switch:** per project ("Auto-close referenced issues on default branch"); references still show. Admins on self-managed can change the closing pattern.
- **Links without closing:** a work item can be linked to an MR without a closing pattern (Work items widget or GraphQL); permissions are checked at link time and the link survives loss of access.
- **Crosslinking:** mentioning `#123` in a commit, issue or MR adds a system note on the referenced item ("mentioned in merge request !N"). If an editor strips lines starting with `#`, start the commit with `GL-<n>:`. Cross-group references need full URLs (only the first 1,000 URLs in a commit become links).
- **Branch names:** a branch starting with the issue number and a hyphen links the issue and its MR.
- Value stream analytics uses the **first commit that mentions an issue** to measure plan stage and cycle time.

### Jira: referencing work items in development work
- Requires a connected dev tool (Bitbucket, GitHub, GitLab…) and the "View development tools" permission.
- **Branch:** key in the name, e.g. `JRA-123-<name>`; **commit:** key in the message; **PR:** key in the title or the source branch name. Creating a branch/PR from the work item's Development panel inserts the key automatically.
- Keys are **case-sensitive** (`JRA-123` links, `jra-123` doesn't). Syncing needs a push and can take minutes.
- **What appears:** the work item's Development section shows counts of linked PRs, branches and commits; board cards show development icons (only for boards under 100 items); a Development page shows cycle time and deployment frequency.
- **Builds and deployments:** Bamboo links a build when a commit message carries the key; Bitbucket Pipelines when the branch name carries it. A deployment links when a commit in it carries the key.
- Smart commits (commit-message commands acting on the work item) exist when an admin enables them; that page could not be read.

## Key quotes
- GitHub: "Only manually linked pull requests can be manually unlinked."
- GitLab: "When you merge a merge request, GitLab checks that you have permission to close the issues targeted by a closing pattern."
- GitLab: "Referenced issues are still displayed, but are not closed automatically." (when auto-close is turned off)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-005 (via S-057): only the request and the git SHA are "truth"; everything between is interpretation | Not addressed; these docs show the existing glue (keys and keywords) that ties the two together cheaply | — |

## Relevance to our framework
- **(a) Signals entering as requests:** not covered; these pages start once a tracker item exists. Intake (F-008) must produce a tracker item with a stable key so the conventions below can work.
- **(b) Dedupe and evidence:** GitLab's "Related to #5" vs "Closes #4" shows a cheap way to tie *several* requests to one change without closing all of them; useful when clustered customer requests map to one fix.
- **(c) Trace and close the loop:** adopt "**tracker key in branch name + closing keyword in PR description**" as the factory's minimum convention. It gives request → PR → commit links for free in all three tools, and auto-closes on merge to default branch. Caveats to design for: GitHub's 10-links-per-PR limit, keywords ignored on non-default branches, commit-message keywords not showing the PR, and Jira's case-sensitive keys. "Closed" here means *merged*, not *deployed*; deploy-level closure needs release tracking (see S-322, S-323).
