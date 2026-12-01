# ahead-v08-tracker: `packages/tracker-github` (V8-3, plan v0.8 §3.2)

Built ahead in a worktree. State: `tsc -b packages/tracker-github` passes; 70 tests pass (`pnpm --filter @asf/tracker-github test`); Biome and dependency-cruiser pass. Contract changes: `.build/requests/ahead-v08-tracker.md`.

## Layout
- `src/proposed-contract.ts`: the `Tracker` seam, `ItemFacts`, `EventFields`, `CreateItem`, `AuthorOf`, `TrackerError` (no seam existed; to move into seams at wave A).
- `src/{tracker,mapping,poll,options,auth,errors,index}.ts`: the adapter. Plan named `src/{tracker,mapping,poll,index}.ts`; options/auth/errors split out as in forge-github.
- `src/testing/fake-issues-server.ts`: the stateful GitHub Issues fake (plan said `test/`; it is `src/testing/` so tsc type-checks it and dependency-cruiser treats it as test code, like forge-github's emulator). `fake-tracker.ts` and `tracker-contract.ts` are the proposed `FakeTracker` and `trackerContract` for seams; `setup.ts` builds envs.
- Tests: `contract.test.ts` (the contract on `FakeTracker` and on the adapter), `tracker.test.ts`, `poll.test.ts`, `mapping.test.ts`.

## Choices (one line each)
- Auth: the client's App, its own `@octokit/auth-app` (adapters cannot import forge-github). Every token: `repositories: [tracker repo]`, permissions `issues` + `metadata` only, read unless writing, narrowed to what the installation holds.
- Writes are exactly: create issue, add label `factory:merged`, one comment linking the pull request. No code path closes, reopens, edits, locks, unlabels or deletes; a structural test greps shipped source and every test asserts no non-POST write.
- The write client never retries (a retried POST makes two issues). Reads retry per `retries`.
- Redirects are not followed (`redirect: 'manual'`): a transferred issue (301) has left the tracker; its new home is never read. Every issue read is also checked for `repository_url` = the tracker repo, matching number, and no `pull_request` key (PRs share the numbering; `GH-n` of a PR is no item).
- Keys `<prefix>-<n>`, default `GH`; `#n` never written. Ring 0 legacy keys via `legacyKeys` (`ASF-n` → issue number); `facts` echoes the key asked for.
- Status: closed + `completed` (or GitHub's old reasonless close) = completed; closed for any other reason (not_planned, duplicate, unknown) = cancelled, so completion is never claimed on a reason we cannot read. Open + `factory:merged` = merged. `reopenedAt` from issue events (`reopened`).
- "Merged" is a label, so a person with triage rights can set it too; it feeds counts only, and the release step that completes is a person-owned CI job. A provenance check (label added by our App) was considered and dropped: GitHub does not re-emit `labeled` for a present label, so it could never be repaired.
- `setMerged`: label first (the status), then the comment; a retry after a failed comment sees the label and returns `already` (no duplicate comment, no comment either). Closed items: `closed`, nothing written. The PR URL is parsed and re-rendered from owner/name/number on the configured web host; anything else is `bad-input`.
- Authorship (signals 1): GitHub's `user` set from the creating token, by numeric ID only. `performed_via_github_app` present (even unreadable) → `app`; `type: Bot` or a `[bot]` login → `bot`; ghost (ID 10137), Organization, Mannequin, missing or malformed user → `missing`; any read error → `unavailable`. `author_association`, logins and text are never read for this.
- Event items (inv-81): title and body rendered from `EventFields` only; every field has an exact shape (SHA, positive integers, GHSA ID, severity enum); unknown fields refused. Labels `factory` + `factory:event:<kind>`.
- Request items: the member's title/body as given (the service masks before); over GitHub's limits (256 / 65536) is refused, never cut. Validation runs before any call.
- `rawText`: title and body only, cut to `rawTextLimits` with `truncated`; comments are never read (tests assert no comment GET). Masking and the hidden-text check stay in the service's triage path (3.2).
- Errors: fixed text naming the call and HTTP status; never GitHub's message, a token or issue text. 404/410 → not-found, 401 → bad-token, 429 / 403 with rate headers → rate-limited.
- Poll: `GET /issues?labels=factory&state=all&sort=updated&direction=asc&since=…`, keyset paging on `updated_at` (offsets only within a run of equal `updated_at`), latest version per issue, cursor `gh1:<GitHub's updated_at>` (no local clock). `maxItemsPerPoll` (200) is a soft bound checked at page boundaries; at most 50 calls per poll. A foreign cursor is `bad-input`.

## Residuals (honest limits)
- **`since` inclusivity**: GitHub documents `since` as "updated after"; the adapter and the fake assume inclusive (`>=`), which is how it behaves in practice as far as we know. If it were exclusive, an issue updated in the cursor's own second after a poll could be missed until its next change. Check in spike S8 against a real repo. (A one-second overlap was tried; it forced offset paging over already-seen items and reintroduced the shift skip, caught by `poll.test.ts`.)
- **Offset shift inside a same-second run of more than 100 issues**: if one of them is updated while the run pages, one other can be skipped until its next change.
- **Body edits**: REST does not say who edited an issue body. A member's item edited later by someone else keeps the member as author; the bound is that a member accepts the brief text itself (signals 1).
- One `GET events` per changed issue per poll (N+1); fine for one pilot's tracker.

## Sources (public GitHub REST docs used for the fake)
- Issues: https://docs.github.com/en/rest/issues/issues (list repository issues: `labels`, `state`, `sort`, `direction`, `since`, pagination; get an issue: 301 for transferred, 404, 410 for deleted; "every pull request is an issue", the `pull_request` key; create an issue; `state_reason` values).
- Labels: https://docs.github.com/en/rest/issues/labels#add-labels-to-an-issue. Comments: https://docs.github.com/en/rest/issues/comments#create-an-issue-comment. Events: https://docs.github.com/en/rest/issues/events#list-issue-events (`reopened`, `performed_via_github_app`).
- App auth: https://docs.github.com/en/rest/apps/apps#get-a-repository-installation-for-the-authenticated-app and #create-an-installation-access-token-for-an-app (`repositories`, `permissions`; 422 when asking more than held).
- Pagination (`Link: rel="next"`): https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api. Rate limits (403 + `x-ratelimit-remaining: 0`, 429): https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api.
- Deleted users show as `ghost`: https://docs.github.com/en/account-and-profile/setting-up-and-managing-your-personal-account-on-github/managing-your-personal-account/deleting-your-personal-account.

## Not done
- Live test against a real repository (spike S8 / wave D). No `test:live` script.
- Label creation at onboarding: we expect GitHub to create `factory:merged` / `factory:event:*` on first use (the fake does); V8-7 should pre-create them so this does not depend on it.
