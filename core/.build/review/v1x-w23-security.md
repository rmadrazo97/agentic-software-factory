# v1.x waves 2-3: independent security review

2026-12-02. Scope: `git diff 748f3c4..HEAD -- core packs` (CHT, CUR, MAP, NPR, SEC scheduled scan,
SHD, PRS). Read-only; no source edited. Wave 1 findings fixed since `v1x-security.md` are not repeated.
Every finding below was checked against the code at HEAD.

## What holds (checked)

- **Off means absent.** `chat` absent: no `@asf/chat-team` import, no `/v1/chat/*` route, no link
  action handler, no `/chat/*` page, and `POST /sign-in` refuses a `for` field. `redactor` absent:
  `ctx.redactor` unset, triage as v0.8. CUR runs only for a `schedule` run of `core:context-review`,
  and `curateOnce` checks `curatorSwitch` again. A pinned new-product pack must match lock,
  `factory.yaml`, allow, commit and tree hash, or apply refuses it. SHD media is off by a code constant.
- **CHT service guards** (`http.ts` `runTeam`) run in this order: `slack` door only; no user token;
  `authorizeCall` must be wired; the chat account resolves to a linked person (workspace prefix, and
  the person row still exists); the person's level now; the authorized person must equal the linked
  one. `status` and `needsYou` return the caller's own items only.
- **Accept page.** A `link` session never passes `sessionOf` (brief view and accept). `/chat/install`
  needs an owner session with its path key. The callback's `getIgnoringPathKey` is bound by
  single-use `state`, the install cookie and `session.id` (`install.ts`), so a cookie leaked to another
  localhost port cannot finish an install on its own. Link codes are 50-bit, single-use and stored
  as digests, with a nonce bound to the session.
- **Install.** Only the owner's forge ID can start or finish it. The callback checks: workspace pinned,
  not an enterprise install, scopes exactly as configured, no user token (revoked if one is issued),
  and `auth.test`. The bot token is written to a 0600 file with `wx` plus rename.
- **PRS.** Fails closed (the item stays `created`, nothing stored). Masking runs before and after the
  redactor. The `redactor.call` and `intake.triage.redactor-unavailable` logs carry codes and numbers
  only. The overlay is `internal`, publishes no port, has a read-only root and `cap_drop: ALL`.
- **MAP enforcement.** Checkout and export use one exclusion predicate, remembered per commit, so a
  held-out path is never read as deleted. Publish refuses `outside-app` for the run's app. A reader
  mount drops harness configs, `CLAUDE.md`, `AGENTS.override.md`, nested `.git`, deeper apps and
  links, and sits outside the worktree. `crossApp` briefs are refused at accept.

## Findings

### 1. Medium: under MAP, `dataBoundaries.deny` is matched to repo paths, but the docs and the validator say policy paths are app-relative

**Where.** `packages/multi-app/src/mounts.ts:83-91` ("repo-relative, as v0.1") and `:122`;
`service/src/run/executor.ts:1164`; `service/src/publish/publisher.ts:266`. Against these:
`docs/factory-as-code/README.md:73` ("All paths are relative to the app root") and the MAP row's own
reason, which `validate` shows to authors (`multi-app/src/subset.ts:108`: "policy paths are relative
to it").

**How it fails.** Take an app `web` with `path: apps/web` in a monorepo. Its owner follows the docs
and adds `dataBoundaries.deny: ["config/secrets/**"]`. The checkout, the export and every reader
mount test `config/secrets/**` against `apps/web/config/secrets/prod.env`, which does not match. The
secrets are checked out into web's sandbox (and into the `readers/web/` mount of every app web
grants), and the model reads them. Nothing warns. The same switch silently changes `areas[].paths`
and `autoMerge.paths`: they were repo-relative before `path` was added and are app-relative after.
So an existing area cap such as `apps/web/payments/**` with `maxTier: full-review` stops matching,
and its PRs drop to approve-merge.

**Fix.** Pick one rule and enforce it in a fail-closed way. Either match each deny entry as written
and also under each app root of the repo (`<root>/<entry>`), or keep deny repo-relative and correct
the doc and the row text. In both cases, have `validate` flag a deny, area or autoMerge path that
matches nothing under the reading in force, or that starts with an app's own root once MAP is on.

### 2. Low: link sessions share the owner's 16-slot session store, so any GitHub account can evict the owner

**Where.** `accept-screen/src/routes.ts:265` (a link session for any forge identity, at callback);
`session.ts:144-170` (`putCapped` over one map); `config.ts:36` (`maxSessions: 16`).

**How it fails.** Team use puts the accept origin on the internet. A stranger with any GitHub account
script-loops `POST /sign-in for=link` and then the callback. Once the app is authorized, GitHub's
authorize step redirects without a prompt. Each round opens a new link session. After 16, the
owner's session is evicted mid-review, and so is any member's half-finished link (its preview nonce
is bound to the evicted `session.id`) and the owner's pending Slack install. This is denial of
service only. Before CHT, only the owner's identity could open a session.

**Fix.** Keep link sessions in their own capped store, or never evict an `owner` session to admit a
`link` one. Allow at most one live link session per forge ID (a new one replaces the old), and
rate-limit link sign-ins.

### 3. Low (defence in depth): the team door process holds a token that acts as the owner

**Where.** `slack/src/team-run.ts:41` loads the `slack` door's API token. `team-api.ts:44` sends it.
With no user token, `http.ts` `callerFor` authorizes as the owner (`ownerToken: true`). The `slack`
door holds `request`, `kill`, `pause`, `resume`, `retry`, `config`, `answer`, `onboard`, `close` and
`replay` (`api/src/actions.ts`, `ALL_DOORS`).

**How it fails.** The team process parses input from every workspace member and runs Bolt and the
chat-team code. A bug there (a command that falls through to a generic call) or a compromised
dependency can call `/v1/kill` or `/v1/close` as the owner. The narrow client in `team-api.ts` is the
only barrier. The service also cannot tell the team door from the owner's pinned DM door.

**Fix.** Give the team door its own door kind and token, holding only `TEAM_CHAT_ACTIONS` and the
three link actions. Owner actions then stay out of reach of the process that faces untrusted input.

### 4. Low: the curator reuses an existing `factory/context-review/<id>` branch without checking its content

**Where.** `service/src/context/curator.ts:96-113`. The proposal ID is a predictable SHA-256 of repo,
commit, path and kinds (`curator/src/plan.ts:84`).

**How it fails.** Anyone who can push to `factory/**` computes the ID of the next proposal (an orphan
`AGENTS.md`, for instance) and creates that branch first with unrelated changes. The service sees the
branch, skips its own commit, and opens the PR under the factory App with the curator's
"remove orphan context" title and body. Reviewers see a bot PR whose description does not match its
diff. A person still has to merge it, so this is deception, not a bypass. The same reuse pattern
exists in v0.8's value PRs.

**Fix.** When the branch exists, accept it only if its head's parent is `p.baseCommit` and the diff
is exactly the materialized file change. Otherwise log `curator.held guard`. Alternatively, have the
`factory/**` ruleset allow pushes from the App only.

### 5. Low: SHD's take record is unauthenticated, so the wave 1 fix to `cleanTake` (finding 8) can be forged

**Where.** `shadowing/src/stage.ts:410-453` (`sameStagedFile`: `realpath`, `dev`, `ino`, `size`);
`local.ts:60-69` (`rawPaths`, `flags`). The take is laid out as `take/session/` (the drafting
session's folder) beside `take/private/take.json`, and both are owned by the same user.

**How it fails.** The drafting session runs as the person and reads text from their screen. Its
permission config is still an open spike. Driven by injected text, it runs `stat ~/.ssh/id_ed25519`
and writes that path, `dev`, `ino` and `size` into `../private/take.json`. The person's later
`prep.sh clean --merged` deletes the file. The same write can also empty `rawPaths`, which turns off
SHD-2's raw-path check in `bundle` and `check`, and it can set `flags` to arbitrary text that goes
into the PR body.

**Fix.** MAC the record with a key kept outside the take tree (for example a 0600 file under the
user's config directory) and refuse a record whose MAC does not verify. Or keep the record outside
any folder the session can write.

### 6. Info

- **X-2 does not hold for `@asf/multi-app`.** It loads on every default start:
  `spec/src/subset-table.ts` imports it statically, and `service/src/mounts.ts` is imported
  statically by `gates/gates.ts`, `publish/publisher.ts`, `review/verify.ts`, `run/executor.ts` and
  `apply.ts`. The dependency-cruiser comment ("reached only from `wiring.ts` when the module is on")
  is not true for `mounts.ts`. Behaviour is a pass-through while no MAP field is set (checked against
  `multiAppOn`), so this is a gap in the invariant's wording or its test, not an exposure. The live
  loaded-packages test that X-2 calls for is still not written (`x1-default-install.test.ts:8`).
- **The curator ignores app roots.** `contextReviewScope` and `contextReviewScopeOf` are exported but
  never called, and the curator plans with `appRoots: ['']`. Under MAP, a curator run for one app can
  propose edits under another app's root. The PR is human-merged. The notes track this (CHT/CUR open
  item 10).
- **Git pathspec magic in staleness counts.** `context/stale.ts` (`git log … -- <path>`) and
  `packs/core/scripts/staleness.sh` pass tracked file names as pathspecs. A file named, for example,
  `:(glob)**/context/a.md` widens the match and skews `commitsBehind`. The effect is limited to counts.
  Fix: add `--literal-pathspecs` (or set `GIT_LITERAL_PATHSPECS=1`).
