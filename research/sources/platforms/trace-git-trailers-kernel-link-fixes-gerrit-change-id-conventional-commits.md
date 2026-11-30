# Git trailers as trace links: `git interpret-trailers`, Linux kernel `Link:` / `Closes:` / `Fixes:` / `Reported-by:` tags, Gerrit `Change-Id`, and Conventional Commits footers

> **Source record**
> - **ID:** S-321
> - **Author / org:** Git project (git-scm.com docs); Linux kernel community (Documentation/process); Gerrit Code Review project; Conventional Commits
> - **Type:** platform/repository (reference documentation)
> - **Date:** living docs; kernel docs read from the `master` branch of torvalds/linux on 2026-11-29; Conventional Commits v1.0.0
> - **URL:** https://git-scm.com/docs/git-interpret-trailers ; https://www.kernel.org/doc/html/latest/process/submitting-patches.html (read as `Documentation/process/submitting-patches.rst` from https://raw.githubusercontent.com/torvalds/linux/master/) ; `Documentation/process/maintainer-tip.rst` (same repo) ; https://gerrit-review.googlesource.com/Documentation/user-changeid.html ; https://www.conventionalcommits.org/en/v1.0.0/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the relevant sections: kernel `submitting-patches.rst` (describe changes, tags sections) and `maintainer-tip.rst` (tag list) read from source; git-interpret-trailers, Gerrit Change-Id and Conventional Commits pages read via fetch summaries.
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only. Kernel documentation is GPL-2.0 and Conventional Commits is CC BY 3.0, but only short excerpts are used here.

## Summary
Git has a built-in, parseable place for structured metadata: **trailers**, `Key: value` lines in the last paragraph of a commit message. The Linux kernel uses them as its trace system: `Link:` points to the discussion that motivated a change, `Closes:` to the bug report it fixes, `Fixes:` to the commit that introduced the bug, and `Reported-by:`/`Suggested-by:` credit the person who asked. Gerrit adds a `Change-Id:` trailer so one logical change keeps its identity across amended patch sets. Conventional Commits standardises footers on the same trailer format (`Refs: #123`, `BREAKING CHANGE:`). Together they show that "why does this code exist?" can be answered from `git log` alone, with no extra system.

## Detailed notes

### `git interpret-trailers` (git)
- A trailer is a key-value pair with a colon separator; keys are ASCII alphanumerics and hyphens; the trailer block is the final paragraph after a blank line. Values may fold onto continuation lines (RFC 822 style).
- A block counts as trailers if it is all trailers, or contains at least one git-generated or configured trailer and is at least 25% trailers. `https://` after a colon is not mistaken for a trailer.
- Configuration: `trailer.<alias>.key`, `.where` (end/start/after/before), `.ifexists` (e.g. `doNothing`, `replace`), `.ifmissing`, and `.cmd` (a command that computes the value). Examples include auto-adding `Signed-off-by` only if missing, adding `Reviewed-by`/`Cc` to a patch file, and a commit-msg hook with a `Fixes:` placeholder that `--trim-empty` removes if unused.
- `--parse` outputs only the trailers of a message, so tools can read them. (The page does not cover `git log --format=%(trailers)`.)

### Linux kernel: `Link:`, `Closes:`, `Fixes:` and credit tags
- **Link:** if background or discussion exists on the web, add `Link:` tags; for mailing-list threads use a lore.kernel.org URL built from the Message-ID. But the changelog must still be understandable **without** the links: summarise the relevant discussion in the message.
- **Closes:** if the patch fixes a reported bug, add `Closes:` with the URL of the report (mailing list archive or public tracker). Some trackers and list bots act on it automatically. Private trackers and invalid URLs are forbidden.
- **Fixes:** if the patch fixes a bug introduced by a specific commit, use `Fixes: <12+ char SHA> ("subject")`; never wrap it, so scripts can parse it. A `git config` pretty format (`fixes = Fixes: %h (\"%s\")`) generates it. `Fixes:` also tells the stable team which kernels need the fix.
- **Reported-by:** credits bug reporters and should be followed by `Closes:` pointing to the report; `Link:` can be used instead if the patch fixes only part of the report. Reported-by and Suggested-by may be added without the person's explicit permission if they reported/suggested in public; most other tags need permission.
- **tip tree (maintainer-tip.rst):** use `Link:` for related discussions, patch sets and threads; reference several with bracket notes (`Link: ... # [1]`). When applying a patch, use a `patch.msgid.link` URL so tools can tell which `Link:` is the original submission. Combined tags like `Reported-and-tested-by` are discouraged because they complicate automated extraction.

### Gerrit `Change-Id`
- Gerrit needs to know which commits belong to the same review, independent of the commit SHA (which changes on every amend/rebase). A `Change-Id: I<40 hex>` line in the footer (last paragraph) does that, next to Signed-off-by etc.
- On upload, Gerrit matches Change-Id + repository + branch; a match becomes a new patch set of the existing change. A cherry-pick to another branch with the same Change-Id is a separate change (different branch) but can be searched by the same ID.
- A `commit-msg` hook inserts the Change-Id automatically; pushes without one are rejected by default ("missing Change-Id in commit message footer").

### Conventional Commits v1.0.0 footers
- Footers follow a convention "similar to git trailer format": a word token, then `: ` or ` #`, then a value; tokens use `-` instead of spaces (`Acked-by`), except `BREAKING CHANGE`. Examples use `Refs: #123` and, for reverts, `Refs: 676104e, a215868`.

## Key quotes
- Kernel: "try to make your explanation understandable without external resources." (submitting-patches, Describe your changes)
- Kernel: "Private bug trackers and invalid URLs are forbidden." (on `Closes:`)
- Kernel tip tree: combined tags "just complicate automated extraction of tags."
- Gerrit: "Gerrit needs to identify commits that belong to the same review."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-005 (via S-057): the git SHA is one of the two "truths" | Kernel and Gerrit practice treat the SHA as the anchor but add stable IDs (Change-Id) and links (Link/Closes) because SHAs change and reasons live elsewhere | ✅ consistent, with nuance |

## Relevance to our framework
- **(a) Signals entering as requests:** the kernel's `Reported-by:` + `Closes: <public report URL>` pair is a ready-made pattern for crediting the customer signal that triggered a change; the "public URL only" rule maps to "link to our tracker item, never paste raw customer text or PII into git".
- **(b) Dedupe and evidence:** multiple `Link:` trailers with `# [n]` notes let one commit cite several pieces of evidence (clustered requests, a spec, a discussion) while the message body summarises them.
- **(c) Trace and close the loop:** adopt a **small fixed trailer set** for every factory commit, for example `Refs: <tracker key>` (or `Closes:`), `Spec: <spec path or URL>`, plus the agent/session trailer (see S-324). Rules borrowed from the kernel: one trailer per line, never wrapped, no combined tags, body must explain "why" without the links. Use a `commit-msg` hook (git's `trailer.*.ifmissing`, Gerrit-style) to refuse commits without the request key. Gerrit's Change-Id shows why a **stable change ID** beats the SHA when agents amend and rebase. Answering "why does this code exist?" then is `git blame` → commit → trailers → tracker item.
