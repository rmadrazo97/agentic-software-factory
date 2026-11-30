# Code health v0 — Review C (real world and safety)

Three blockers, all fixable with no spec delta.

## Blockers

**1. A red `code-health` blocks the urgent fix and the revert.** §2: "no merge at any tier, for anyone". A revert re-adds deleted code, so it shows as new clones, new dead code and new complexity. The only exit is an ignore-file change, itself full review. A solo founder switches the status off for good [S-398].
*Fix:* name the exit. A person may merge over red with the forge's own bypass; the App has no admin, so agents cannot (security, identity). The digest counts merges over red (precedent: operator-model's bypass).

**2. Limits can live outside the protected paths.** Value 5 fails. Tool config also sits in `package.json`, `pyproject.toml` and nested `.eslintrc` files, which one `areas` entry cannot cover; the tools are app dependencies. Scenario: at level 4 an agent raises the jscpd threshold in `package.json`, or the update lane bumps a linter that drops a rule; `code-health` is green and it auto-merges.
*Fix:* the CI job (`.github/**`) pins tool versions and passes one explicit config path, with config discovery off. Onboarding moves config into that one directory, which is the `areas` entry.

**3. A committed baseline can be reset, and merge races turn main red.** A regenerated baseline is a diff no reviewer can read (value 8). Two pull requests each inside an absolute `--max-issues` budget merge to a red main.
*Fix:* compute baselines from the merge base inside the job wherever the tool allows (head count ≤ base count), so there is no file to reset and no absolute number to race. Where a file is required (ArchUnit), the job fails if entries rise and prints base → head counts.

## Major

**4. Monorepos and skipped jobs.** §2 rows 1 and 2 conflict: a forge-required status that is missing blocks the merge, it does not send it to full review. A path-filtered job never reports, so docs-only pull requests hang. *Fix:* the job always reports, passing when nothing relevant changed. "One per app" (§7) is unenforceable: `maxOpenPRs` is per lane.

**5. Deleting code that another repo uses.** The text veto searches one repo [S-404]; a shared package's export is "unused" there. Tests pass, the consumer breaks. *Fix:* dead-code campaigns skip published entry points and any app with dependents in the factory.

**6. The slice's evidence is the agent's own claim.** §3 does not say who re-runs the finder. Slice 40 is where a fooled agent hides an unrelated edit behind a one-click habit. *Fix:* the existing fixed check re-runs the finder at publish and compares changed files with the finder's target list; a mismatch means full review.

**7. Gaming the signals.** Clones split under the 20-line exemption; one suppression swapped for another at the same count. *Fix:* suppressions ratchet per rule; the exemption is per pull request, not per hunk.

**8. Cleanup nobody reviews.** The lane stalls silently, schedule runs keep spending, and an acceptance never ends. *Fix:* the run exits before any model turn while its pull request is open [S-405]; a campaign needs re-acceptance after 90 days.

## Minor

**9. No CI, no tool for the language, or no required statuses on the forge plan.** State the degraded mode: no ratchets, no cleanup lane, heartbeat says "not measured".

## Defaults per size

| | Solo | Startup | SMB |
|---|---|---|---|
| Start with | Linter and suppressions; duplication warns for a month | As drafted | As drafted, one lane per app |
| Cleanup | Off until asked for | Weekly | As drafted |
