# v1.x fix round: CHT and SHD findings (tag `fix-cht-shd`)

Base: main 61cbcd6. Reviews: `core/.build/review/v1x-w23-security.md` (findings 2, 3, 5) and
`v1x-w23-correctness.md` (findings 4, 5, 7). MAP and curator findings are other agents' and were not
touched. Each fix has a regression test that fails on the old code.

## Fixes

### Security 2 (Low): link sessions could evict the owner's accept session
`accept-screen/src/session.ts`: link sign-ins and link sessions live in their own capped maps
(`maxPendingLinkLogins`, `maxLinkSessions`, default 64 each, in `AcceptScreenLimits`), apart from the
owner's (`maxPendingLogins` 64, `maxSessions` 16). A flood of link sign-ins can no longer evict the
owner's session, the owner's pending sign-in or an install in flight. At most one live link session
per forge identity (a new one replaces the old). `sizes()` keeps its shape (sums both).
Test: `accept-screen/src/chat-pages.test.ts` "a flood of link sign-ins never evicts the owner"
(caps of 2, six stranger link rounds; the owner's session still shows the brief and the owner's
started sign-in still completes; the stranger holds one session).
Not done: a rate limit on link sign-ins (the separate caps make it a nuisance for link users only).

### Security 3 (Low): the team door process held a token that acts as the owner
Narrowest safe form, no owner call needed:
- New `LOCAL_FILES.slackTeamApiToken` (`~/.config/asf/api-token-slack-team`, 0600) and service
  config `slackTeamApiTokenPath` (default that path). The service reads it only while
  `DeployConfig.chat` is set; then it is required, and a missing or invalid file refuses the start
  naming `chat door` (X-4). It must differ from the CLI and DM door tokens.
- `http.ts`: the team token is checked in `onRequest` before any body is read: it reaches only
  `POST` on the four team routes and the three link actions (`chatWhoami`, `chatLinkCode`,
  `chatUnlink`); every catalogue action (kill, close, config, ...) and `/healthz` answer 403 `door`.
  Conversely those seven routes now take the team token only: the owner's pinned DM door token and
  the CLI token get 403 `door`, so the service tells the two Slack processes apart. Link actions over
  the team token are no longer authorized as the owner (`ownerToken: true`); they are the door's
  bookkeeping for the chat account named, under the link book's rules. Calls still run as door kind
  `slack` (`DOOR_KINDS` stays three, ADR-0003), so X-1's door lists are unchanged.
- `slack/src/team-run.ts` loads the team token instead of `api-token-slack`.
- README step 7 tells the owner to create the file (no shipped start path renders `slack-team.yaml`
  yet; CHT open item 2 still stands, and `factory up`/`poc.sh` should create this token then).
Tests: `service/src/people/chat-link.test.ts` (team token refused on every `HTTP_ACTION_NAMES` route,
reaches team routes and link actions; DM token refused on all of them; same token as another door
refuses setup; not honoured while the team routes are off). `e2e/src/cy-team-chat.test.ts` (live
service: team token refused on kill/close/pause/request/status/config with the item unchanged; DM
token refused on team routes and link actions; X-4 start refusal without the token file).

### Security 5 (Low): SHD's `take.json` could be forged
`shadowing/src/record-key.ts` (new): the record is MAC'd (HMAC-SHA256) under a per-machine key in
the person's config folder, `LOCAL_FILES.shadowTakeKey` (`~/.config/asf/shadow-take.key`, 64 hex,
0600 in a 0700 folder, made with `wx` on the first prep; a link or a wider mode is refused). The MAC
covers marker, take ID, `rawMedia` (path, dev, ino, size), `rawPaths`, `flags` and the take folder's
real path, so a valid record copied into another take does not verify. `cleanTake` and
`readTakeRecord` (used by `bundle` and `check`) refuse `take-record-forged`, `take-key-missing` or
`take-key-invalid` and delete nothing. The wave 1 identity check (`sameStagedFile`) stays as a
second layer. API change: `PrepareOptions.keyHome`, `cleanTake(dir, reason, keyHome)`,
`readTakeRecord(dir, keyHome)`; the CLI passes `deps.homeDir`.
Tests: `shadowing/src/stage.test.ts`: forged rawMedia (the doc's real identity), emptied `rawPaths`,
injected `flags`, a missing MAC and another machine's key are all refused by `clean` and by
`readTakeRecord`, nothing deleted; a copied record is refused in another folder; no key refuses; a
0644 key refuses. The old security-8 test now runs under a re-sealed (verifying) record, so the
identity layer is still tested.
Residual: the key is only as safe as the drafting session's reach. Its permission config is still
an open SHD spike; it must keep the session out of `~/.config/asf` (added to open calls below).

### Correctness 4 (Medium): a member was told to accept a brief only the owner can accept
The accept page stays owner-only (ACC). `service/src/people/chat-link.ts` `needsYou` offers
`accept` only when the linked person is the owner (`config.owner.id`); a member's draft is not
listed as theirs to accept (their `status` still shows it). `chat-team/src/templates.ts`: the
`accept <key>` hand-over now reads "The factory owner accepts <key> on the accept page ... If you
are not the owner, there is nothing to do: the owner accepts it." and the help line says so.
Tests: `chat-link.test.ts` (member gets no `accept`; the owner linked in chat gets it),
`chat-team/src/door.test.ts` (hand-over text; `needs-you` for a member and for the owner).

### Correctness 5 (Low): a missing bot-token entry failed after Slack's code exchange
`chat-team/src/config.ts` `resolveChat`: `install.botToken` must name an existing
`slack-bot-token` entry (its file may hold a placeholder); missing or wrong kind refuses the start,
naming `chat door` (X-4). The old unit test that allowed a missing entry now asserts the refusal;
the chat-team harness and install test declare the entry, as the README already required.
Tests: `chat-team/src/config.test.ts`; `e2e/src/cy-team-chat.test.ts` X-4 (no entry, wrong kind).

### Correctness 7 (Low): team `status`/`needsYou` missed items past 500 open
`StoreQueries.listWorkItems` takes an optional `requester` (opaque person ID), filtered in SQL
(`store/src/items.ts`); the team views pass it (and still filter in memory). The in-memory test store
honours it. Tests: `chat-link.test.ts` (600 newer open items of others; Alice's two still listed),
`store/src/launch.test.ts` (DB: the filter finds the requester's item past a limit that the
unfiltered query fills with others).

## Open owner calls
1. Let level-authorized members accept a brief on the accept page (by level, as `intake/accept.ts`
   and v0.8 inv-78 do), instead of owner-only. Until then the owner accepts (above).
2. SHD: the drafting session's permission config must deny `~/.config/asf` (the take key), or the
   take record should move outside any folder the session can reach.
3. Rate-limiting link sign-ins on a public accept origin (not built; caps are separate now).
4. `factory up`/`poc.sh` should create `api-token-slack-team` when they start rendering
   `slack-team.yaml` and the team door (CHT open item 2).

## Default install (X-1)
Unchanged: no new door kind, no route bound and no file read while `chat` is absent; the team token
default path is only read with `chat` set; the shadow key is only made by `factory shadow prep`.
`x1-default-install.test.ts` green, no snapshot changed.

## Gate results
Node 24, Postgres 16 (`scripts/dev-pg.sh`), `pnpm install --offline --frozen-lockfile` (no new dep).
- `tsc -b` whole tree clean; Biome (core + packs, 1784 files) clean; `lint-sh` ok (25 files);
  dependency-cruiser clean (1488 modules); licence gate ok.
- Full Vitest suite under dev-pg: 562 files, **10027 passed, 1 failed, 41 skipped**. The one was
  service `replay.test.ts` timing out at 5 s (load average near 8.6; listed as a load timeout in
  earlier notes). It passes alone (37/37).
- Seat-route e2e (`ASF_E2E_ROUTE=seat`): 76 files, **201 passed, 5 failed, 2 skipped**. Four were
  `EADDRINUSE` on the per-worker ports (`ao`, `bg`, `by`, `k`; other agents ran e2e concurrently)
  and `cq` was the known 5 s timeout. Rerun alone, all five pass (`cq` with `--testTimeout 60000`,
  as in the earlier notes). `cy` (CHT) and `ds` (SHD) are green, the new X-4 cases included.
- inv-X-1 snapshot test green, no snapshot changed.
