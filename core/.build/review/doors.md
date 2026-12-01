# Doors and identity: security review (PoC v0.1)

Scope: `service/src/http.ts`, `config.ts`, `intake/**`, `cli/**`, `launcher/**`, `mcp/**`, `slack/**`,
`forge-github/**`, `github/rulesets/*.json`. Read against plan §10, §11, §13, §17 (D14), security
invariant 5 and decision 24, and identity. Files were read as they stood on 2026-11-30. Other
agents were editing at the same time. Line numbers are current as of that read.

**Verdict.** No blocker found. Nothing lets a door other than the CLI complete accept without a
GitHub user token. The service-side accept path is sound. Three majors weaken the "owner, typed
key, device flow" guarantee or reach the owner's terminal. Six minors follow.

---

## Major

### M1. The cached device-flow token can act as the owner: it can approve, and probably merge
`cli/src/device-flow.ts:108-118`, `cli/src/user-token.ts:56-96`, `service/src/wiring.ts:38-41`, plan §11 ("device flow on" for the factory App).

The device flow runs against **the factory App's own client ID**. The result is a `ghu_`
user-to-server token. It carries the App's permissions (Contents RW, Pull requests RW, Commit
statuses RW) and acts as the owner. It sits for 8 hours in `~/.config/asf/user-token` and goes to
the API in every accept body.

Its holder can do three things:
- Submit an `APPROVE` review as the owner. That review satisfies the code-owner rule of ruleset 1
  and the service's merge gate ("approval whose author ID is the owner's at the head").
- Probably merge any pull request through the owner's admin bypass in pull-request mode
  *(verify: whether a user-to-server request gets the user's ruleset bypass)*.
- Push to `session/**` branches.

The token exists only to prove identity, yet it is in effect the merge key.

Scenarios:
- Any process running as the owner can read the file during the 8-hour window. That includes the
  attended `claude` that `factory start` launches on the host.
- The CLI sends the API token and then the user token to whatever answers on
  `127.0.0.1:<port>` (`cli/src/service-config.ts:40-46`, `api/src/client.ts:27-31`). Nothing
  authenticates the server. While the service is down, another local user who binds the port
  first collects both tokens.

**Fix.** Run the device flow against a separate identity-only client: an OAuth App with no
scopes, or a GitHub App with no permissions. Its token can only call `GET /user`. Configure that
client ID in the service and check it there (see m1). Optional: drop the token cache when the
API does not answer.

### M2. The "typed key" can be typed by a script or an agent
`cli/src/commands/accept.ts:58`, `cli/src/real-deps.ts:28-41`.

`prompt` reads `process.stdin` through readline even when stdin is not a TTY. Verified:
`printf 'ASF-7\n' | node …` returns `"ASF-7"`. With a cached token, `printf 'ASF-7\n' | factory
accept ASF-7` accepts without a person.

Any agent on the host can do this within the 8-hour window:
- the `factory start` session, through its Bash tool;
- a Claude Code session in the app repo;
- a prompt-injected tool.

The brief it accepts was itself derived from untrusted request text. D14 ("a typed confirm on
every accept") is then only a habit, not a control.

**Fix.** Read the confirmation from `/dev/tty`, or refuse unless both `stdin` and `stdout` are
TTYs. Refuse when `CLAUDECODE` (or a similar agent marker) is set in the environment. Tests
already inject `io.prompt`, so they are unaffected.

### M3. The launcher prints the raw brief title to the terminal
`launcher/src/start.ts:129`: `` out(`${key} · ${item.brief?.title ?? ''}`) ``, wired to `process.stdout.write` (`cli/src/commands/local.ts:33`).

The title is triage model output. Nothing on its way to the terminal removes control characters:
- `triageOutcome` only masks it (`intake/triage.ts:37-48`);
- `DraftBriefSchema` allows any characters (`api/src/steps.ts:51-58`);
- `briefView` passes it raw (`run/status.ts:138`);
- `maskLine` folds whitespace only.

The CLI cleans every other model-derived string (`render.ts` `clean`/`line`). The launcher does
not.

Scenario: a request quotes hostile issue text, and triage emits a title containing
`\u001b]52;c;<base64>\u0007`. When the owner runs `factory start`, the title writes the owner's
clipboard in OSC-52 terminals just before an interactive session where the owner types and
pastes. Other sequences can hide the warning lines, or retitle and spoof the screen.

**Fix.** Refuse C0/C1, bidi and invisible characters in every `DraftBrief` string at triage, as
`hidden-text` does for instruction files. Also pass the line through `clean`: move it from
`cli/render.ts` into `@asf/api` and use it in the launcher's `out`.

---

## Minor

### m1. The client-ID check fails open, and any GitHub App's `ghu_` token passes
`forge-github/src/forge.ts:429`.

`x-oauth-client-id` is compared only when GitHub sends it. If the header is missing, any `ghu_`
token for the owner passes, from any other GitHub App the owner has authorised (the prefix check
is the only gate). The comment in `options.ts:10-11` already says *(verify)*.

**Fix.** When `clientId` is set, refuse if the header is missing. Alternatively, confirm the
token's app authoritatively with `GET /user/installations` (each `app_id` must equal `appId`) or
`POST /applications/{client_id}/token`.

### m2. The door is self-declared, so `doorHolds` is not a boundary
`service/src/http.ts:135-142`, `api/src/client.ts:48`.

Both HTTP doors use the same API token, and the door comes from the `x-asf-door` header. A
compromised or buggy Slack door (Bolt parses network input) can send `x-asf-door: cli` and call
`retry`, or `accept` if it reads `user-token` from the same uid. Inv 17 and decision 57 tests
pass while this stays open.

**Fix.** Give each door its own API token file (`api-token`, `api-token-slack`). The service
derives the door from the token that matched and ignores the header.

### m3. Private-file readers have time-of-check races and missing checks

| File | Problem |
|---|---|
| `service/src/config.ts:137-155` | Runs `lstat`, then `open(O_NOFOLLOW)` with no `fstat`, so the checked file may not be the one read. A FIFO hangs it. No uid check. |
| `slack/src/config.ts:137-160` | Runs `lstat`, then `readFile`, which follows a symlink swapped in after the check. |
| `cli/src/local-files.ts:148-165` | Same `lstat`-then-`readFile` pattern. |

No reader checks that `~/.config/asf` is 0700 and owned by the user. `mkdir(..., {mode})` does not
narrow a folder that already exists.

The precondition is write access to the folder, which is low on a solo laptop.

**Fix.** One shared helper:
1. `open(path, O_RDONLY|O_NOFOLLOW|O_NONBLOCK)`.
2. `fstat` the descriptor and check it is a regular file, its mode is within 0600, and its uid is
   the current user.
3. Read from that descriptor.
4. Check the parent folder's mode and owner.

### m4. The App can still start a `release` workflow
`service/src/gates/workflows.ts:28`, `github/rulesets/3-tags.json`, plan §11 rule 3.

The tag ruleset is meant to ensure that "the App cannot start a release workflow". But Contents
RW can create a GitHub Release for an **existing** tag. That creates no ref, so the ruleset never
runs, and `on: release` jobs run with their secrets. The CI check treats `release`-only workflows
as out of scope.

Impact: whoever holds the App key, the service in practice, can re-run old, owner-approved
release or deploy jobs, for example a rollback.

**Fix.** Make `release` in scope unless its jobs use a protected `environment` with required
reviewers. Otherwise, document it as a residual risk *(verify on GitHub)*.

### m5. Installation tokens are not narrowed by permission
`forge-github/src/auth.ts:82`.

Tokens are scoped by `repositoryNames` only. Every read (mirror fetch, reviews, checks, rules)
carries a read-write token. Identity says tokens are "narrowed per request to named repos and
permissions".

**Fix.** Pass `permissions` per call class: `{contents:'read'}` for mirror and read calls, write
only for push, pull request and merge. Cache each class separately; auth-app keys its cache on
both.

### m6. Session tokens cannot be revoked and outlive the session
`api/src/tokens.ts`, `service/src/run/step-inputs.ts:32-44`, `launcher/src/claude.ts:62-77`.

A session token serves the accepted brief for up to 24 hours. It keeps working after the item is
cancelled or merged, and only rotating the API token revokes it. If the launcher is SIGKILLed,
`asf-start-*/mcp.json` (0600, in a 0700 folder) stays in tmp. Impact is small.

**Fix.** Have `forSession` refuse items in a terminal state. Default the token lifetime to a few
hours.

---

## Checked and found sound

- **Accept on the service** (`intake/accept.ts`):
  - the door is checked first;
  - the typed key must equal the key;
  - owner ID and login are checked before and after `GET /user`;
  - version, hash and expiry are re-checked under the item lock in `store/briefs.ts:acceptBrief`;
  - the repo owner is checked;
  - the token is never logged or stored;
  - the run is tied to `brief_id`;
  - `retry` re-checks the owner, needs an accepted brief, and goes through start checks, including
    repo ownership.
- **Loopback API** (`http.ts`):
  - socket address checked;
  - exact `Host` with the bound port;
  - any `Origin` refused, so neither a browser nor DNS rebinding gets in;
  - bearer checked in constant time on SHA-256 digests before the body is read;
  - fixed-text errors, prototype-poisoning guard, 64 KiB body cap.
- **MCP door**:
  - loopback `Host` and `Origin`, POST and JSON only;
  - a run token works only while its step row is `running`, and only for that step's kind;
  - a session token is HMAC-checked in constant time, capped at 24 hours, and refused if the
    answer names another key;
  - one transport per request.
- **Slack door**:
  - workspace, user and DM channel (`im`) are checked before parsing;
  - Slack Connect and other team IDs are dropped;
  - bot messages, edits and every other subtype, files, thread replies and broadcasts are ignored;
  - duplicate events are dropped;
  - `ignoreSelf`;
  - the bot token's team is checked against the pin at start;
  - posts go only to the DM, with mrkdwn escaped (`& < >`) and links limited to http(s);
  - accept is a hand-over only, and `retry` is absent by type.
- **Forge**:
  - the token reaches git only through `GIT_CONFIG_*` extraheader, never argv, a URL or a file;
  - no redirects, no credential helper, protocol allow-list;
  - pushes are fast-forward only and to `factory/**` only;
  - pull requests are opened only from `factory/**`;
  - merge is pinned to the head SHA;
  - errors carry fixed text;
  - the user token is sent once, with no retry.
- **Rulesets**:
  - default branch: PR required, 1 approval, code-owner review, last-push approval, stale reviews
    dismissed, no App bypass;
  - every other branch and every tag: restricted, admin bypass only;
  - the CODEOWNERS check covers last-match and ownerless rules;
  - the probe fails closed.
- **Launcher**:
  - the origin must match the app's repo;
  - `factory/**` is refused everywhere, upstream included;
  - git hooks and fsmonitor are off, and git location variables are stripped;
  - the clear list is applied;
  - the session folder is created 0700 with 0600 files written exclusively (`wx`);
  - the brief is in no argv or file;
  - only absolute PATH entries are searched.

---

## Fixes (fix round, 2026-12-01)

Each fix has a regression test. All checks pass: `tsc -b`, Biome on the touched files,
dependency-cruiser and shellcheck. These test suites pass: api 125, cli 65, launcher 46,
forge-github 69, mcp 38 and slack 113. The touched service files pass 143 tests on Postgres.
e2e (a) passes.

### Majors

**M1. Identity-only client.**

Device flow now runs against a second, identity-only client: `service.yaml identityApp: {clientId, kind}`.
- Recommended: a GitHub App with no permissions, `ghu_`, expiring.
- Alternative: an OAuth App asked for no scopes, `gho_`.

On the CLI side:
- `cli/device-flow.ts` and `service-config.ts` read `identityApp` only.
- They refuse an identity client equal to `githubApp.clientId`.

`forge-github` `verifyUserSession` (still one `GET /user`, nothing else) refuses when:
- no `identityClient` is configured;
- the prefix does not match the kind;
- `x-oauth-client-id` is missing or names another client, including the factory App;
- `x-oauth-scopes` is non-empty;
- the kind is `oauth-app` and the scopes header is missing.

Fail-closed configuration:
- `resolveOptions` and the service schema both refuse identity == factory client.
- `loadServiceConfig` requires `identityApp`.
- Wiring passes it through.

Setup and docs:
- Setup now says to leave Device Flow off on the factory App.
- It adds `step_identity_app` with `github/identity-app-url.txt` (no permissions) and `ASF_IDENTITY_CLIENT_ID/KIND`.
- It renders `identityApp`.
- README §2.4, §4, §5, §6 and §7 are updated.
- `live.test.ts` now uses a separate `ASF_LIVE_REVIEW_TOKEN` and checks that the identity token cannot review.

Tests:
- `forge.test.ts`: factory-App token refused, header absent, scoped, unconfigured, OAuth kind.
- `accept.test.ts`: identity client used; factory client or missing client refused.
- `config.test.ts` and `wiring.test.ts`.

Plan §11 still says "device flow on" for the factory App. The coordinator should update it.

**M2. Typed key at a TTY only.**

Before asking for the key, `acceptFlow` refuses when:
- stdin and stdout are not both TTYs (`io.isInteractive`);
- `CLAUDECODE` or `CLAUDE_CODE_ENTRYPOINT` is set.

The real `prompt` also returns null for non-TTY input.

Tests:
- `accept.test.ts` (no terminal; agent markers).
- `real-deps.test.ts` (`printf ASF-7 | …` gets no answer).

e2e: `support/cli.ts` gains `factoryAtTerminal`, which runs under `script -qec` (a pty). Scenario (a) now also asserts that piped accept is refused.

Residual risk: an agent can still wrap the CLI in a pty with `env -u CLAUDECODE`. That needs a hostile agent on the owner's uid. No unprivileged process can close it.

**M3. Escaping the brief title.**

- `@asf/api terminal-text.ts` (`terminalClean`, `terminalLine`, `isUnsafeForTerminal`) handles C0/C1, bidi, invisible and tag characters.
- The CLI's `render.ts` uses it.
- The launcher escapes the title, worktree path and branches.
- `intake/triage.ts` fails the item (`hidden-text`) when any brief string holds such a character, checked before and after masking.

Tests: `terminal-text.test.ts`, `start.test.ts` (OSC-52 title), `pure.test.ts`.

### Minors

**m1.** A missing `x-oauth-client-id` now refuses (see M1).

**m2. Door bound to its token.**

- Each door has its own token: `api-token` for the CLI, `api-token-slack` for Slack (`LOCAL_FILES.slackApiToken`, `slackApiTokenPath`, default under `~/.config/asf`).
- `http.ts` derives the door from the token that matched, comparing every digest, and ignores `x-asf-door`.
- With no Slack token, nothing passes as Slack. The CLI and Slack tokens must differ.
- `main.ts` reads the Slack token (`readSlackApiToken`; absent means null).
- The Slack door reads only its own token.
- Setup creates both tokens.

Tests: `http.test.ts` (the Slack token with `x-asf-door: cli` is refused and logged), `main.test.ts`, `slack/run.test.ts`, `config.test.ts`.

**m3. One private-file reader.**

One helper, `@asf/api readPrivateFileChecked`, now serves the service config, the CLI files and the Slack door:
- it opens with `O_NOFOLLOW|O_NONBLOCK|O_NOCTTY`;
- it runs `fstat` on the descriptor: regular file, mode within 0600, owner uid, size cap;
- it reads from that descriptor;
- it requires a parent folder owned by the user and not writable by group or other.

The CLI's `writePrivateFile` now runs `chmod 700` on an existing folder.

Tests: `private-file.test.ts` (symlink, FIFO, owner, folder, size) and a FIFO test in `config.test.ts`.

**m4.**
- CI check rule 1 also refuses `actions` and `secrets` permissions, so the App cannot dispatch or re-run a workflow. Test in `ci-check.test.ts`.
- Release-on-existing-tag is documented as a residual risk (README §7). Making `release` in scope would fail every repository that has a release workflow, because in-scope rules forbid `environment`. That decision is left to the gates owner and the coordinator.

**m5. Narrow installation tokens.** Installation tokens are narrowed per call class:

| Class | Permissions |
|---|---|
| `read` | contents, PRs, statuses, checks: read |
| `push` | contents: write (also the ref probe) |
| `pr` | pull requests: write |
| `status` | statuses: write |
| `merge` | contents and PRs: write |

Each class is intersected with what the installation holds. auth-app caches per class. The emulator now enforces token permissions.

Tests: `forge.test.ts`.

**m6. Session tokens.**
- `SESSION_TOKEN_MAX_MS` is now 8 h and the launcher default is 4 h.
- `StepInputs.forSession` refuses merged, failed and cancelled items, which revokes every session token for them.

Tests: `tokens.test.ts`, `door.test.ts`, `run.test.ts`.

### WP-16 request

- `vm.sshConfigPath` is optional in the service config, `ServiceConfig` and wiring (`sshChannel configFile`).
- Setup writes `sshConfigPath` and checks with `ssh -F`.
- Setup no longer edits `~/.ssh/config`. It only mentions an old `Include` line.
- CI's setup step now passes `--no-github --no-slack`.

### Files outside the listed scope, edited in place with targeted changes

- `service/src/context.ts`, `wiring.ts`, `main.ts` and `main.test.ts`
- `run/step-inputs.ts` and `run.test.ts`
- `gates/ci-check.ts` and `ci-check.test.ts`
- `e2e/src/support/cli.ts` and `a-request-to-merge.test.ts`
- `.github/workflows/core.yml`
