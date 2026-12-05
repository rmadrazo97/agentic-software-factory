# Autonomy whole-release review: agent R (intake, accept, follow-ups)

Base: `417d0e8`. Scope: `service/src/intake/*`, `service/src/items/follow-up*.ts`, `service/src/run/checks.ts`,
the autopilot accept risk in `api/src/autopilot.ts`. Comments in code are marked with the finding ID.

## R-M3 (a): a follow-up queued behind its parent (`maxParallelRuns: 1`)
- `run/checks.ts`: when the app is at its limit, a run whose item is an AU-2 follow-up leaves out its
  direct parent's run while that run is `waiting` (CI or review). A running parent, any other run and
  a grandparent still count. A link that cannot be read counts as no link (the slot stays taken).
- Tests: `run/app-busy.test.ts` (starts behind a waiting parent; still waits behind any other run).

## R-M3 (b): every owner comment became a follow-up
- `items/follow-up.ts`: `followUpRequestOf` — only an owner comment (forge ID) whose first non-blank
  line starts with `/factory` + space/tab/end, any case. The request is the rest of the comment; the
  command word is not in the new item. Empty request: nothing. Same rule for PR conversation comments
  (the only other comment source; AU-3's review hand-over is not a comment and is unchanged).
- `/accept`, `/approve` and any other `/` word stay commands. The triage answer poll keeps reading
  plain comments: `answers.ts` now calls `plainCommentBy` (the old predicate, renamed).
- Tests: `items/follow-up.test.ts` (new), `updates.test.ts` (default body now `/factory …`, changed
  expectation), `au2.pg.test.ts` (owner "Thanks", a member's `/factory`, PR `Nice work`/`/approve`
  ignored; changed expectations for the two follow-up comments).

## R-M3 (c): an open-PR follow-up never starts by rule, silently
- Safety kept: a follow-up building on an unmerged head is never rule-accepted nor auto-merged.
- New `items/follow-up-parent.ts`: `prOf` moved here (re-exported from `follow-up.ts`) so status code
  can read it without an import cycle; `followUpWaitsForPerson(ctx, workItemId)` gives
  `{why:'parent-unmerged', prNumber}` / `{why:'change-request'}` / `{why:'unreadable'}` / null, read
  the same way `followUpStart` reads it (parent's newest PR, open now on the forge).
  `followUpWaitLine(w)` is the one fixed line for the comment.
- Not wired into the "picked up" comment: `items/updates.ts` is not mine (see the report).
- Verified and tested the merged path (`au2.pg.test.ts`): while the parent PR is open, a rule naming
  `follow-up` does not take the draft (`needs-person`) and the wait names the PR; after the owner
  merges, the same waiting draft is taken by the rule on the next tick and its run starts from the
  default branch (`startFrom: base`). A later `/factory` follow-up accepted on the CLI also starts
  from base. The old "merged" test now goes through the rule instead of a CLI accept (changed).

## R-M4: door requests were always `owner`
- `intake/request.ts`: `requestOriginFor` — no acting person: the owner's door token (`owner`, or
  `owner-agent` from an agent shell / MCP). An acting person: `store.forgeIdOf(opaqueId)`; the
  configured owner's ID gives `owner`/`owner-agent`; any other member `level:<x>` from the level the
  door read for the call (a member's agent session keeps the member's level). Unmappable or a store
  failure: `other`.
- `intake/auto-accept.ts` `requesterStillAtLevel`: a door item's issue is the App's, so the level is
  read again from the recorded requester (`forgeIdOf(item.requester)`), only when the forge says the
  author is an App (`reason: app`); an unreadable author still refuses.
- Tests (`auto-accept.test.ts`): cli/mcp/slack for the owner and for Ship/Build/Propose members; an
  owner-only rule never takes a Propose member's chat request; a `level:build` rule takes a Build
  member's chat request; a demoted member's request is not taken.

## R-L: a Ship/Build member's `/accept` never auto-merged
- `intake/auto-accept.ts` `acceptedForAutoMerge(ctx, run)`: owner or rule (the owner's ID): yes;
  a member at Ship now (the level that may `/approve`): yes; Build: only while a standing rule would
  accept this brief had a Build member asked (`requesters: [level:build]`, app, expiry, kinds,
  maxRisk); anyone else or no accepted brief: no; level unreadable: throws `AcceptorUnreadable`.
- Not wired: `acceptedByOwnerOrRule` lives in `review/auto-merge.ts` (not mine). Wiring checked
  locally for cycles (depcruise reachability from `intake/auto-accept.ts`: no `review/auto-merge`).
- Call (mine): "unless a rule allows `level:build`" read as "a rule that would accept this brief for
  a Build member", not "any rule mentioning level:build".

## R-L: owner `/accept` dropped on a login rename
- `trackerAcceptFor`: the owner's forge ID alone accepts; a different (or missing) login flags
  `loginMismatch`, and `standingAccepts` warns `owner.login-mismatch` (codes only). A login alone
  never acts (a non-owner ID with the owner's login is still refused). The CLI accept's no-config
  path (v0.7) does the same. Tests: pure and on the store; the old "renamed login refuses"
  expectation is changed.

## R-L: medium risk is one tap (owner call)
- `api/src/autopilot.ts`: `AUTOPILOT_ACCEPT_MAX_RISK = 'medium'` (merge limit stays `low`): low no
  person, medium starts by itself and waits for one `/approve`, high `/accept` + `/approve`. Policy
  schema description (`factory explain`) and guide 07 updated. Tests: api, spec and service autopilot
  tests changed to the new expansion; service test adds a medium (feature) brief accepted by the rule.
