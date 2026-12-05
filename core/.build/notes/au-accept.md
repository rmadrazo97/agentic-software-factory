# au-accept: AU-1, standing accept rules and accept from the tracker

2026-12-05. Agent A (tag `accept`), worktree branch `worktree-agent-aaa5577da15f637f2`, on
`claude/upbeat-clarke-9lexc9` f264075. Brief: `au-brief.md`. Plan: `docs/poc/plan-autonomy.md` §3, §4
(AU-1); issue #20; proposed decision 86. Mid-task addition from the owner, through the coordinator:
rules may name team members by person level (`level:ship`, `level:build`), and Build or Ship members
may `/accept` on the issue (below, "Team levels").

## Switches (absent = today's behaviour, inv-X-1)

Both live in the control repo's **local** policy only (an always-human path, §4.1):

- `spec.autoAccept: [{app, routes, requesters, expires}]`, at most 50 rules.
  - `routes`: `direct`, `brief`, `spec`. `program` and `onboard` are refused by the schema.
  - `requesters`: `owner`, `owner-agent`, `raised`, `follow-up`, `level:ship`, `level:build`.
  - `expires` is `YYYY-MM-DD`. It must be a real date, and the rule stops at 00:00 UTC that day.
- `spec.acceptFromTracker: true`.

How the switches are policed:

- **Refusals:**
  - Subset rows with narrows refuse an app not in `factory.yaml` and a date that does not exist (`policy.auto-accept`).
  - A pack-repo policy that sets either key is refused (`unsupported-in-v0.1`).
  - A second local policy that sets either key is refused by the guardrails (`policy.auto-accept`).
- **Combine.** Under the floor, a pack's value for either key is dropped. Two local policies keep only the rules both hold, and the switch only if both say true.
- **Explain rows.** `policy.autoAccept[i].{app,routes,requesters,expires}` and `policy.acceptFromTracker`.

## What was built

- **`@asf/api` `auto-accept.ts`** (the shared pure decision):
  - `matchAutoAcceptRule(input, rules, now)` returns `{rule, index}` or `{refused: code}`. It checks the item exclusions first, then takes the first rule that matches on app, route, origin and not expired.
  - Also exported:
    - `REQUEST_ORIGINS`
    - `AUTO_ACCEPT_REQUESTERS`
    - `levelOrigin` and `originLevel`
    - `ruleExpired` and `isCalendarDate`
    - `TRACKER_ACCEPT_LABEL` (`factory:accept`) and `TRACKER_ACCEPT_COMMENT` (`/accept`)
    - the `TrackerAcceptSignal` type
    - `acceptedViaLine`
  - Changes elsewhere in the api:
    - `brief.accepted` gains `via: page|rule|tracker` and `rule: {index, commit}`, with a refine that `rule` is present exactly when `via` is `rule`.
    - `AGENT_SHELL_HEADER` and `AGENT_ENV_MARKERS`.
    - The api client option `agentShell`.
- **Store.**
  - Migration `20261209000000000_accept.sql` adds `work_items.requester_kind`: a CHECK on the codes, set once by a trigger. `…01` is unused.
  - `putItemRef` takes `requestOrigin`. A gated or event item may only be `other` or null.
  - `acceptBrief` takes `via` and `rule` (validated) and logs both.
- **Origin at intake:**
  - CLI `request`: `owner`, or `owner-agent` when the CLI sent the agent header or the call came through the MCP door.
  - Tracker poll (`pollOrigin`): `owner` for the owner's forge ID; `level:<x>` for a member, using the level the gate's `authorize` read just now; `other` otherwise.
  - Raised items read as `raised`. Event and gated items read as `other`.
  - Items from before AU-1 have a null origin and match no rule (fail closed).
- **Tracker seam.**
  - `Tracker.acceptSignals?(key)` is optional.
  - The GitHub adapter reads comments whose whole trimmed body is `/accept`, and `labeled` events for `factory:accept`.
  - The actor is null for an App, a bot, a `[bot]` login, a non-User or a ghost account.
  - `FakeTracker` gains `signal` and `failAcceptSignals`, and the fake issues server gains a `/comments` route.
- **Service `intake/auto-accept.ts`:**
  - Functions:
    - `autoAcceptRuleFor({brief, item, config, now})`
    - `trackerAcceptFor({brief, item, config, owner, signals, accepters?})`
    - `acceptOnOwnersBehalf(ctx, item, brief, how)`: the `handleAccept` checks without the forge session (app and route, the acceptor's level, linked account, hand-over, run fields), then `acceptBrief` with actor `service` and `via`, then the run branch.
    - `standingAccepts(ctx)`: the new intake tick step after `triageNext`.
    - `serviceAcceptOf` and `serviceAcceptOfRow`.
  - Behaviour:
    - The tick step does nothing unless a switch is set, and nothing while paused. It skips killed apps.
    - The tracker is read at most once per 60 s.
    - Skips are logged once per brief version, as codes.
- **Audit.**
  - `factory status <key>` prints `accepted: …`.
  - The PR review brief adds `- Brief: <acceptedViaLine>` (`verify.ts`).
  - `factory explain --would-accept <app>:<route>:<requester>` names the rule and its file line, or the refusal code. Exit 0 means a rule accepts, 1 means none does.
- **Docs.** An AU-1 section in `docs/getting-started/07-optional-modules.md`, fenced with `<!-- AU-1 -->`.

## Team levels (owner's addition)

- **Origins.** `level:ship`, `level:build` and `level:propose` are origins. The poll records the level the people registry gives the forge ID of the issue's author; the login and the text are never read.
- **Rules.** A rule may list `level:ship` or `level:build`, and must match the level exactly. It cannot list `level:propose` (the schema refuses it). A `level:propose` item is refused before any rule is read (`propose-level`).
- **Accept by rule.** The acceptor is the owner, because the rule is the owner's standing decision.
  - Before accepting, `requesterStillAtLevel` reads the issue's author again from the tracker, and the author's level from the people registry. A member demoted since the poll is skipped (`requester-level`).
- **Accept from the tracker.** A signal counts when either:
  - it is from the owner, matched by ID and login; or
  - it is from a forge ID that `people.authorize(id, 'accept')` allows now (Build or Ship).
  - The acceptor (`acceptedBy`) is then that person.
  - Propose members, non-members, unreadable levels, bots and the App are ignored. They are counted in `intake.tracker-accept.ignored`.
- **Status line.** The tracker accept line now says "accepted on the tracker by a forge-verified person allowed to accept"; `acceptorId` in the event says who.

## AU-2 integration (merged 44b2683 into this branch)

- **Follow-up origin.** `createFollowUp` (`items/follow-up.ts`) records `requestOrigin: 'follow-up'` on the item it makes from the owner's comment, in an AU-1-fenced line. A rule naming `follow-up` accepts it, and an owner-only rule does not. This is tested on the store.
- **Run start.** The rule accept calls `intake/accept.ts` `resolveStart`, which goes through `ctx.handover`. `wiring.ts` wraps that in `withFollowUpStarts`, so a rule-accepted follow-up starts from the parent's PR head without a direct `followUpStart` call.
- **`/accept` comments.** AU-2 never makes these into follow-ups, because they start with `/`. AU-1 reads them through `Tracker.acceptSignals`.
- **Status comment.** AU-2's "accepted" status comment reads `brief.accepted` `via`/`rule`, and `acceptorId` for the tracker accept.
- **Merge conflicts.** Resolved additively: the seams and tracker adapter now carry both `acceptSignals` and `comment`/`comments`. The migration-count tests count the autonomy migrations (`20261209…`) from the folder, as on the integration branch (939305e, merged too).

## Tests

One test per §4.3 exclusion, at two levels:

- **Pure, in `api/src/auto-accept.test.ts`:**
  - onboarding, program, program child, private, questions;
  - app below level 2, cross-app, expired;
  - non-owner and unknown origin, gated and event, evidence;
  - Propose level, unknown author.
- **Service, in `service/src/intake/auto-accept.test.ts`** (pure and on dev-pg):
  - `autoAcceptRuleFor` and `trackerAcceptFor` exclusions;
  - `pollOrigin`, the render line and `serviceAcceptOfRow`;
  - on the store:
    - origins at request, including the agent header and MCP;
    - absent switches do nothing;
    - accept by rule (index, commit, actor `service`);
    - `owner-agent` not covered by an owner-only rule;
    - questions (logged once), expired rule, paused;
  - on the tracker:
    - the switch absent;
    - the owner's `/accept`;
    - a member, bot or App ignored;
    - a signal before the draft;
    - a tracker that cannot be read, and the 60 s read limit;
  - for the team:
    - the poll records each level;
    - a level rule accepts Ship and Build members;
    - Propose and unknown authors are never accepted by a rule;
    - a demoted member is not accepted;
    - a Build member's `/accept` on a Propose member's issue accepts it;
    - a Propose member's own `/accept` or label and a non-member's `/accept` never accept.
- **Elsewhere:**
  - spec `auto-accept.test.ts`: the loader, refusals, the team rule, two local policies, pack refusal, floor, explain rows, subset classes;
  - cli `auto-accept.test.ts`: `--would-accept` parse and verdicts, the status line, agent markers;
  - tracker-github `accept-signals.test.ts`.
- **X-1.** No served input or output schema changed: the X-1 snapshot and the default-install tests are unchanged and pass.

## Open calls (safe default built, owner to confirm)

1. **Brief estimates.** A brief carries no estimate, so §3's `maxEstimatedLines` is not offered. The merge gate's never-auto-merge paths still apply after the run.
2. **Raised items.** A raised item needs `checked` evidence, and once accepted by a rule it starts in the `background` class.
3. **Tracker accept scope.** It is refused for:
   - onboarding, program and cross-app items;
   - briefs with questions;
   - private items;
   - unaccepted gated and agent items, whose brief only the CLI shows.
4. **First accept only.** Changed criteria on a waiting run still need a person.
5. **Digest.** No digest line: the digest output is in the X-1 snapshot, so adding one would change a served schema. Status shows the accept through the event's data.
6. **Rule location.** Only one local policy may hold rules, so that a rule index names one file.
7. **Level match.** Level rules match exactly: `level:build` does not cover a Ship member, so list both. A rule-accepted member item's acceptor is the owner.
8. **CLI requests from team members.** These are still recorded as the owner's: `request` on the CLI records the configured owner as requester. Team members come in through the tracker.

## Interfaces for other agents

- **For AU-2 and AU-5:**
  - `autoAcceptRuleFor` and `acceptOnOwnersBehalf(ctx, item, brief, {via:'rule', rule} | {via:'tracker', by})`
  - `requestOriginOf`, `serviceAcceptOf` and `serviceAcceptOfRow`
- **Origin.** `PutItemRef.requestOrigin` and `WorkItem.requestOrigin`. AU-2 sets `follow-up` on the items it creates.
- **Tracker.** `Tracker.acceptSignals?`
- **Gate.** `GateVerdict.level?`, set on a member verdict.

## Gate

Run on the merged tree (939305e plus AU-1), on a shared machine where other agents were running their suites at the same time (load average 25 to 38).

- **`pnpm run check`.** Passes: build, Biome, dependency-cruiser and the licence gate.
- **Full vitest under dev-pg.** 10514 passed, 67 failed, 41 skipped. Every failure was one of:
  - a 5 s test timeout (41);
  - `EADDRINUSE` on the fixed e2e ports, held by other worktrees' runs (20);
  - a timing assertion in seat-box (1).

  None was in AU-1 code. The 12 failed non-e2e files were rerun one at a time with `--testTimeout=120000`: 193 passed, 0 failed.
- **Seat e2e** (`ASF_E2E_ROUTE=seat`). 182 passed, 24 failed: 18 timeouts and 6 `EADDRINUSE`. The 15 failed files were rerun serially with a longer timeout, then retried:
  - every test passed except `EADDRINUSE` on ports other agents held;
  - each `cw-accept-page` test passed in at least one of three retries.

The AU-1 suites pass at the default timeout:

| Suite | Tests |
|---|---|
| api `auto-accept` | 22 |
| spec `auto-accept` | 11 |
| cli `auto-accept` | 6 |
| service `intake/auto-accept` | 43, on dev-pg |
| tracker-github `accept-signals` | 7 |
| service `src/intake` + `src/items` | 271 |
| store | 536 |
