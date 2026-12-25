# PRD: operate the factory from the console, with GitHub as the source of truth

> **Remote decisions were built differently.** Nothing acts on `access.remoteDecisions`, which this PRD makes the switch for them (§4.6, §4.7, §9 Q2 and the tables after it). The switch is a `decisions` block in the console's own git-ignored `remote.yaml`. It lets the configured owner, and nobody else, decide and control runs at the console's remote address. Reviews there stay off, and entries do not pair an email with a GitHub id. It needs a console version with [asf-gui #126](https://github.com/rmadrazo97/asf-gui/pull/126) and [#129](https://github.com/rmadrazo97/asf-gui/pull/129). See the console's README, "Deciding from the remote address".

## Owner summary

- **What gets built.** A person with write access to an app's GitHub repo can run that app's work from the web console: accept, adjust, answer, retry, cancel and stop, without the CLI.
- They can approve or request changes in the console, and it lands on GitHub as their own review.
- Each Inbox card shows what the factory understood, the plan, the mock, screenshots of the built result and the checks, on a phone or a desktop.
- **What stays yours in V1.** Merging (other people's approvals are recorded and wait for you), cross-app items, settings, and letting each person in remotely.
- **What you do by hand.** Migrate the control repo to the new config format (one-way). Create one more GitHub App (for reviews) with a client secret and your tunnel's callback URL, and install it on each app repo. Approve the Inbox mock. Approve two small API snapshot diffs. Apply migrations and re-provision the VM. Turn each switch on with a pull request. Per remote person: a Cloudflare Access rule and one line in a file.
- **Big risks.**
  - Screenshots need a browser inside the VM. A spike decides; they may be cut from V1.
  - More people can start agent runs and send text to agents, so a permission bug matters. Everything is behind a switch that is off by default.
  - A screenshot is drawn by the change under review. It can show something false, so it is labelled and never replaces the pull request.
  - The plan rests on GitHub behaviour that a first spike must confirm, and it is large: about 65 pull requests.

Status: approved (Gate A, 2026-12-20), draft 4 (2026-12-19). **[owner]** marks a decision the owner took on 2026-12-19. **[default]** marks a choice this draft makes. The eight that need the owner are in §9; the rest are decided here.

## 1. Problem

Today only the configured owner can fully operate the factory, and almost only from the CLI on the machine that runs it. The web console reads everything but decides little:
- `adjust`, `cancel` and `answer` refuse anyone but the configured owner on every door. `accept` on the console is owner-only too; on the CLI it already admits any Build holder.
- The console server refuses sign-in, decisions and run control for every request that is not from the local machine.
- Approving or requesting changes happens on GitHub, and the factory acts only on the owner's reviews (and a Ship holder's `/approve` comment).
- The Inbox card does not show enough to decide, so people open Runs or GitHub to understand an item.

The owner wants a factory that **anyone in the company with access can operate from the console**: a person asks for a change → agents triage, plan and build → the item lands in an engineer's Inbox → the engineer checks the request was understood, sees the proposal (mock) and the built result (screenshots), adjusts or iterates, then approves and ships.

## 2. Jobs to be done

- **J1.** As a person with write access to an app's repo, I can decide on that app's items from the console (accept, adjust, answer, retry, cancel, close, stop), without the CLI and without being the factory owner.
- **J2.** As a reviewer, I can approve or request changes on a run's pull request from the console, and the review appears on GitHub under my name. Whether my approval merges depends on my level and on GitHub's ruleset (§5.3).
- **J3.** As a reviewer of a UI change, I see the proposal mock and screenshots of the built result in the card.
- **J4.** As anyone opening the Inbox, each card tells me in one screen what the factory understood, what was planned, what was built, whether checks pass, and what I am asked to do, on a phone, a tablet or a desktop.
- **J5.** As a read-only collaborator, I see every item I may read and none of the buttons I may not use.

## 3. Scope

**In scope:**
- **A. Access from GitHub.** A person's permission on the item's app repo decides what they may do on that item. **[owner]**
- **B. Non-owner decisions.** Owner-only checks become permission checks, at the door, in the handlers and in the run-time gates.
- **C. Approve and request changes** as real GitHub reviews by the signed-in person, from the console. **[owner]**
- **D. Mocks in the Inbox.** The visual pack's triage and spec mocks, in a sandboxed frame.
- **E. Verify-time screenshots.** A new factory capability, opt-in as code per app. **[owner: both now]** It is its own track behind a capture spike (§7).
- **F. Inbox redesign.** Decision-complete cards for every row kind, from 390 px to desktop. Mockup-first: the owner approves a mock on :5180 before any UI build.
- **G. Console door parity.** The console forwards request, pause, resume and onboard.

**Non-goals:**
- **Configuration through the UI.** Configuration stays code: the console shows the command or prompt and Sync, never a settings form. **[owner]**
- **MCP or agent decisions.** `accept`, `adjust`, `cancel`, `approve` and `requestChanges` stay off MCP and agent shells. **[owner]**
- **CLI approve.** The CLI prints the pull request link (§5.2).
- **A hosted console.** This PRD keeps the local install and the owner's tunnel (§4.6).
- **Non-owner decisions on cross-app items.** They stay the owner's (§4.3).
- **Legacy-format installs.** The new settings exist only in the OFS format (§4.7).
- **Undo, replay, takeover and `kill {app|all}` in the console.** They stay CLI. Pause is the console's factory-wide stop.
- **A diff viewer** (the card links to the pull request), **Mermaid rendering** (shown as text, §6), and **screenshots for cross-app items or the cloud sandbox** (§7).

## 4. Users and permissions (A, B)

Settings are named by their OFS path under `x-asf.policy` in `.factory/factory.yaml`: `access.fromGitHub` and `access.remoteDecisions`. "The switch" means `access.fromGitHub: true`. With it absent or false, everything behaves as today.

### 4.1 One vocabulary: levels, scoped by app

The factory keeps its three levels: Propose, Build and Ship. With the switch on, a person has two readings:

- **Factory-wide level: today's rule, unchanged.** Without `levels`: control-repo writers hold Build and the owner Ship. With `levels`: only what `levels` names. A control-repo writer whom `levels` does not name holds nothing factory-wide.
- **App level** (`levelFor(person, app)`), from the base permission on that app's repo:

| GitHub base permission on the app repo | App level |
|---|---|
| none; read on a **public** repo (every GitHub account has it) | nothing |
| read on a private repo; triage | Propose: read the app's items, request |
| write, maintain, admin | Build: decide on its items, request changes, approve (recorded) |
| write or higher **and** Ship factory-wide | Ship on that app |

- **Ship never comes from a repo role.** It comes from the configured owner or `levels`, and it counts on an app only together with Build there. A factory-wide level alone opens no app.
- **The configured owner holds every power with no forge read.** Today that shortcut exists only without `levels`; with the switch on it always holds. This is a deliberate change.
- **Personal-account installs (this one).** GitHub gives collaborators on a personal-account repo write and nothing else (S1 item 0 confirms), and `levels` accepts only `'*'`, `writers` or `@org/team`. So here every invited collaborator is Build on that app, the read, triage and custom-role rows need an organisation, and no single person can be given Ship (§5.3, Q1).
- **Triage is Propose.** A triage collaborator cannot answer questions.

### 4.2 Reading the permission

- The service reads it with the factory App's installation token through `Forge.permission`: a conditional GET, identity-checked by numeric id.
- The seam keeps the folded `permission` (`admin | write | read | none`) and adds `roleName` beside it. Power is derived from `permission`, so a custom role maps through its base permission. `roleName` only separates `triage` from `read` and goes to the audit row, folded to `read | triage | write | maintain | admin | none | other`.
- Repo visibility comes from `Forge.installation` (`private`).
- **Freshness.** Every state-changing action confirms the role with GitHub (a 304 counts as fresh; S1 item 5 may change this to an unconditional read). Reads may use a positive-only cache in the service, keyed by person and repo, for 60 s: at most 2 × (apps + 1) GitHub requests per person per 60 s.
- **Forge errors fail closed** for everyone but the configured owner. On the console the owner is known only through GitHub, so during a GitHub outage the owner's stop works on the CLI only; the console shows the CLI command when the factory answers `unavailable`. One exception stays as today: off the console door, `kill` and `pause` pass on the owner's door token when GitHub cannot verify a user token. That token is the owner's credential, and stopping must never wait.
- The person's sign-in token stays identity-only. It is never a review credential, and a review token is never accepted as identity (§5.2).

### 4.3 Scope of every action

A new `ACTION_SCOPE` record sits beside `ACTION_LEVELS` and is checked at compile time against `ACTIONS`, `OPTIONAL_ACTIONS` and `UNDO_ACTION`, so no action ships without a scope.

| Scope | Actions | Check |
|---|---|---|
| **app, decide** | accept, adjust, answer, retry, cancel, close, `kill {key}`, approve, requestChanges | Build on the item's app, in the handler |
| **app, read** | request {app}, `status {key}`, keyless `status`, needsYou, history, `card`, the visuals and explain routes | Propose on the row's app. Other apps' rows are left out, or answered not-found |
| **app, shots** | the shots routes | Build on the item's app (§7.6) |
| **person** | whoami, `access` | any signed-in person with a level anywhere |
| **control** | config, digest, `externalStatus` (MCP door), getStepInput, onboard, takeover, pause, resume, replay, undo, settingsPropose, ask, slots, operations, vmToolchains, learnSuggestions, the chat actions | today's level, read factory-wide at the door, unchanged. `kill {app\|all}` and chat `request` are checked as the bullets below say |

- **Door gate.** For control-scope actions the door keeps today's check. For the other scopes the door only requires a known person with a level on at least one app or factory-wide; the handler does the app check.
- **`Caller.person.level`** stays the factory-wide level and is `null` for an app-only person. Its readers are listed in §4.4.
- **Cross-app items. [default]** A plan may name up to 6 apps. Decisions and reviews on a cross-app item stay the configured owner's. Reading one needs Propose on every app the plan names.
- **An app-only person** therefore gets no digest and no `config`. The console takes app names and colours from `access` and hides the digest panel.
- **Factory-wide stops stay at Build factory-wide.** Stopping must never wait for a higher level.
- **`kill` has one scope record.** The door sees no input, so `kill` is app scope at the door and its handler decides: `{key}` needs Build on the item's app, `{app|all}` Build factory-wide (A6).
- **Other doors. [default]** Retry, close, `kill` and request are served on the CLI and MCP doors today, and stay so. The handler check is the same on every door that serves an action, so an app-only Build holder may also use them there. Accept, adjust, cancel and the reviews stay off MCP. The four team chat actions are a separate catalogue: the compile-time check is extended to `TEAM_CHAT_ACTIONS`, they stay factory-wide, and chat `request {app}` also needs Propose on the app.

### 4.4 Every gate that changes (service)

All of these change only while the switch is on. "App level" means `levelFor` on the item's app.

| Gate | Today | Change |
|---|---|---|
| Door gate (`callerFor` → `authorizeDoorCall`) | level on the control repo for every action | per scope, §4.3 |
| `People.authorize`, `People.stepStart` (`launch-context.ts`) | no repo argument | gain `{ app }` |
| `consoleOwnerProof`, `cliOwnerOnly` (adjust, cancel, answer); console accept; adjust-as-accept `ownerOnly` | owner id | Build app level |
| Step gate (`stepStart`, `levelGate`), `belowShip`, `mergeReach` | the requester's factory-wide level | the **accountable person's** app level |
| `acceptedForAutoMerge` (auto-merge: Ship, or Build under a `level:build` rule) | the acceptor's factory-wide level | the same rule on the app level |
| `/approve` comment (`shipMembers`) | counts for the owner and Ship holders | counts for the owner only. A non-owner approves from the console (§5.3) |
| Tracker paths: accept signal and `requesterStillAtLevel` (`auto-accept.ts`), `items/gate.ts`, tracker answer (`answers.ts`) | factory-wide level | app level. The requester rule on tracker answers is unchanged |
| `Caller.person.level` readers | factory-wide | `request.ts`, `explain.ts`, `items/gate.ts`: app level. `digest.ts`, `replay`: factory-wide, unchanged |
| Visuals, explain and shots readers | "the console is the owner's door" shortcut; no app check | the caller's app level. Unaccepted and private agent items need Build |
| `answer` on MCP and Slack; chat decisions; `mayAccept`, `mayTriage` | requester and owner only; item rules | unchanged, on purpose |
| `whoami` | derived from the owner id | same shape. `canDecide` and `canAct` are true when the person holds Build anywhere; `level` is their highest level. Buttons come from `card.can`, never from `whoami` |

**Accountable person. [default]**
- Today the requester is accountable. With the switch on, each accept path names one: a console or CLI accept → the acceptor; a tracker accept signal → the signaller, who needs Build on the app; a standing rule → the requester, as today, never the owner.
- Storage: `work_items.accountable uuid NULL REFERENCES person_ids (opaque_id) ON DELETE SET NULL`, written in every accept transaction: the acceptor while the switch is on, null while it is off. The latest accept wins, so an accept after the switch goes off puts the item back on today's requester rule.
- The step gate reads the app level of `accountable` when it is set, also after the switch goes off, and today's requester rule when it is null. So turning the switch off strands no run (§12).
- If the accountable person loses Build mid-run, the next step parks as the existing level-wait row.
- `requester_id` and `requester` are written as today: the acceptor of an agent-raised or polled tracker item becomes its requester. A7 tests each reader of `requester_id` with a non-owner id.

**Human-proof checks stay, with one change.** The console nonce, the 8-hour sign-in age, the verified user token and the plan re-read stay for decisions. Run control and operations keep no proof age in the service; the console's 8-hour session is their bound. The change (A6, R3): today the nonce is bound to no person, and any reader's `status {key}` issues one into a store of 1024. With the switch on it is issued only to a caller whose `card.can` is not empty, bound to that person's id (and to the head for the review actions), and both are checked on use.

### 4.5 Audit

- Decision and refusal events gain one optional, codes-only object: `access: { scope: 'app' | 'control', app?, role, level, source: 'owner' | 'repo-role' | 'levels' }`. The repo is named by app name.
- Events that gain it: `brief.accepted`, `brief.adjusted`, `item.cancelled`, `run.answered`, `brief.refused`, `decision.refused`, `request.refused`, `factory.paused`, `factory.resumed`, and the rows that retry, close, kill and onboard write today (A6 lists them by event name).
- `DECISION_REFUSAL_ACTIONS` grows by retry, close, kill, approve, requestChanges, pause, resume, onboard and request. New rules, in `DECISION_REFUSAL_CHECKS` only: `head-moved`, `self-review`, `review-token`, `review-rejected`, `cross-app`. The rest reuse `not-a-member`, `level-too-low` and `level-unreadable`.
- Accept and request refusals keep today's logged `check` (`not-owner`) and carry the new rule in the answer's `rule`. `BRIEF_REFUSAL_CHECKS` and `REQUEST_REFUSAL_CHECKS` do not grow: they feed the `digest` output, which is in the X-1 snapshot.
- Old rows stay valid: a missing `access` reads as "owner, before this change".
- **The stranger rule stays.** A person with no role gets no person id; that refusal row keeps actor `service`.

### 4.6 The console server and remote access

The service listens on loopback and cannot tell a remote viewer from a local one. So the service is the gate for *who may do what*, and the console server is the gate for *from where*.

- **Reads. [default]** With the switch on, every console forward carries the signed-in person's token, and the service filters per app. A local viewer with no session keeps today's owner view: the console sends an explicit local-owner marker, and the service refuses a console-door call that has neither a token nor the marker. The read-key fall-back is removed for remote requests.
- **Remote sign-in** (start, poll, sign-out, whoami) opens when the switch is on. A remote viewer with no session sees the sign-in page only, and the fixed review callback page of §5.2, which holds no data and reaches no forward. This ends today's view for approved emails, who read everything without signing in.
- **Remote decisions.** `access.remoteDecisions: true` (default false) also opens decide, act and the review actions to remote sessions. Off: every remote action gets `remote`. Sync always stays local.
- **Honest limit.** With `remoteDecisions` off, J1 and J2 work only on the factory machine. With it on, each person still needs the owner's Cloudflare Access policy and a line in the git-ignored `remote.yaml` (Q2).
- **Session binding.** Identity sign-in is GitHub device flow, which is not bound to the browser that started it. So each `remote.yaml` entry pairs the Access email with a GitHub numeric id (`gh api users/<login> --jq .id`), and every remote session, for reading too, is refused unless its GitHub id is the one paired with the request's verified Access email. Today the file lists emails only: an entry with no id is refused with a named message, not a crash, and the owner converts the file with the C4 release (§12).
- The console reads the switches from `access`, fresh before every decision. If `access` or `card` answers not-found (an older factory), the console behaves as with the switch off.
- The console is still a mirror for buttons: it shows only what the service says will pass.

### 4.7 Config format, served surface and X-1

**Config format. [default]** OFS release R1 has shipped and `@asf/spec` is frozen until WP9 deletes it. So the new settings exist only in the OFS format: the `x-asf` schema and the profile table in `@asf/factory`. `@asf/spec` is not touched, and nothing here waits for WP9. A legacy tree cannot set them, so the owner migrates the control repo (`factory migrate`) before turning anything on (Q5).

| Setting | OFS path |
|---|---|
| the switch; remote decisions | `x-asf.policy.access.fromGitHub`, `.remoteDecisions`. Only the control repo's own policy may set them; a pack cannot |
| screenshots opt-in | `repositories[].x-asf.apps.<app>.preview` |
| the visual pack | `x-asf.packs.visual` (exists) |
| review App client id | host deploy config `reviewApp.clientId` (the host schema, beside `identityApp`) |

The effective policy leaves `access` out when it is absent, so the X-1 fixture's `validate` result stays byte-equal.

**Guard.** A2's first pull request must leave `@asf/spec`, the parity tests and the X-1 snapshot untouched. This was read from the code, not run. If it cannot, work stops and the owner chooses: an exception to the freeze, or a third re-record.

**New optional actions** (`OPTIONAL_ACTIONS`, in no X-1 section; console door only in V1):

| Action | Returns |
|---|---|
| `access` (read; always served; also on the CLI door) | the switches, `reviewClientId` when configured, the caller's factory-wide level and `apps: [{ app, level, color }]` |
| `card {key}` (read; always served, so the redesigned Inbox also works with the switch off) | the per-item fields the card needs and `status` lacks (§8.2) |
| `approve`, `requestChanges` (served while `reviewApp` is configured) | §5. With the switch off only the owner passes |

Existing actions keep their shapes. The GET item routes (visuals, explain, shots) are not in the snapshot.

**X-1. [default]** Served event data is an open record, so the `access` object, the refusal values of §4.5 and `verify.done.headSha` (§8.2) move no hash: **track A needs no re-record.** Two small re-records remain, each after its spike and each shown to the owner as a diff generated from the branch (Q6):

| Re-record | Work package | Expected diff |
|---|---|---|
| Reviews | R0, after S1 | `status.output`: event `review.submitted` |
| Screenshots | E0, after S2 | `status.output`: events `shots.captured`, `shots.failed`; step kind `capture` (step and live step). `digest.output`: `spend[].stepKind` and `steps[].kind` + `capture` |

- If a spike fails, its re-record does not happen. If the snapshot moves anywhere else, work stops and the diff goes to the owner.
- **Read before write.** R0 and E0 each ship one release before anything writes the new values, because every answer is strict-parsed against the build's own schema (§12).
- No new loop module: the review poller starts the capture step. No new production dependency: PNGs are handled with `node:zlib`, and Chromium is driven by its own screenshot flag (S2 confirms).

## 5. Approve and request changes (C)

### 5.1 The actions

- `approve {key, headSha}` and `requestChanges {key, headSha, note}`, console door only. An MCP or agent call is refused.
- Their `input` carries the decision proof (nonce, user token, sign-in time), the review token and the head SHA the card showed. They skip the door gate's level check as the other decisions do, and the handler verifies the person. A catalogue test requires a proof on every mutating optional action on the console door.
- A moved head is refused `head-moved`. The note is masked and at most 4000 characters; a longer one is refused, not cut.
- **Order.** The service first lists the pull request's reviews by the person's numeric id on that head. If one of the same state exists (a retry after a crash), it adopts it; otherwise it submits the review as the person. If GitHub refuses, the answer is `review-rejected`.
- **Record.** Table `item_reviews` (`work_item_id` FK, `run_id`, `github_review_id` unique, `head_sha`, `state`, `person` FK with cascade delete, `submitted_at`), its own migration. The merge and fix loop reads this table, never the paged run log. A `review.submitted {reviewId, state, headSha}` log row is written for audit.

### 5.2 The review sign-in (a third GitHub App)

- **What.** A GitHub App with `pull_requests: write` and nothing else, installed on the app repos only. It is neither the identity client nor the factory App.
- **Web sign-in only; device flow off. [default]** The factory's rule is that an App holding a permission has device flow off: with it on, anyone who knows the public client id could phish a person's review token outside the console. The console server runs GitHub's web redirect flow with `state` and PKCE and a fixed callback path on the console origin (local and tunnel). Device flow stays identity-only (Q3).
- **Callback binding.** The session cookie is `SameSite=Strict` and stays so. GitHub's redirect back is a cross-site navigation, so it arrives without the cookie. The callback GET therefore only serves a fixed page. That page sends `code` and `state` in a same-origin POST through the existing POST guard, which carries the cookie. The server exchanges the code only when `state` is single-use, unexpired and was issued to that session.
- **Client secret: the console–factory contract.** The exchange and the revoke need the App's client secret. Factory setup (R1) writes it to `~/.config/asf/review-client-secret` (0600, one line, outside any repo), beside the console key. The console (C5) reads it from there (`--review-secret-file`), keeps it on its redaction list, and takes the client id from `access.reviewClientId`. The service never holds the secret.
- **Who creates it.** The owner, once, from a prefilled new-App link in `core/github/review-app-url.txt`. Like the identity App's link it is not a manifest exchange, so nothing returns a secret. The owner's work:
  - setup asks for the console's tunnel hostname (it lives in the console's git-ignored `remote.yaml`, which setup does not read) and puts two callbacks in the link: loopback and the tunnel one;
  - the owner generates a client secret on the App page and gives it to setup, which records the client id in the host config and writes the secret file;
  - the owner edits the tunnel callback on GitHub whenever the hostname changes;
  - the owner installs the App on each app repo, and on each newly onboarded one.
- **Local port.** The console serves on the first free port from 5174 to 5199, so the loopback callback rests on GitHub matching a loopback callback on any port (S1 item 1). If it does not, the console's port is pinned.
- **Config checks.** The review client differs from the factory App and the identity client, is never accepted on any door as identity, and a token answer with no `expires_in` is refused.
- **Binding.** The service verifies the review token with one `GET /user`: the client id is the review client and the numeric id is the identity-verified id. Then it uses the token for the calls of §5.1 on the item's repo, and nothing else.
- **Storage: one token per action.** The token lives in console server memory only, and no refresh token is kept. The console revokes it at GitHub (S1 item 6) right after each approve or requestChanges, at sign-out, and when it drops an unused one after 1 hour. A restart loses it unrevoked. It crosses to the service in the request body over loopback and is never stored or logged.
- **Friction.** A reviewer authorises the App once. After that each review costs one redirect with no typing (S1 item 1).
- **Honest limit.** `pull_requests: write` lets a token holder approve, request changes, edit, close and comment on pull requests where the App is installed and the person has access.
  - **A leaked owner token is merge power.** The factory merges on the owner's approval wherever it was made, with no nonce, sign-in age or head binding. The `item_reviews` rule protects non-owners only.
  - Dropping a token from memory revokes nothing. Unrevoked, GitHub accepts it until its own expiry (8 hours for the identity App's token; S1 reports this App's), and the unused refresh token for longer.
  - Revocation after each action, memory-only storage and install scope bound this; they do not remove it. If S1 shows the revoke does not work, the bound is GitHub's expiry and the owner decides again (Q3).
- **No CLI path.** The CLI's login cache is a file that is safe only because its token holds no permission. `factory` prints the pull request link instead.

### 5.3 What a review does **[default]**

> **Superseded (2026-12-22)** by sign-in plan item 11 (#282, `core/packages/service/src/review/approvals.ts`) and
> [decisions 96 to 102](../decisions/README.md#round-13-reviews-from-the-console-and-security--access-2026-12-21-and-2026-12-22). The text below is kept as
> the record of what was planned; do not build from it. What holds instead:
>
> - **No `item_reviews` table, no levels, no "recorded, does not merge" class.** A review made from the console is the
>   person's own GitHub review; the poller counts it exactly as one made on github.com. That also replaces §5.1's
>   "Record" bullet: the audit is the `review.submitted` log row (decision 97).
> - **Off** (`access.fromGitHub`, the default): only the configured owner's approval merges and only their request for
>   changes starts a fix, as before.
> - **On:** an approval counts only if GitHub's ruleset would count it (never fewer than one) and its author holds `write` or
>   more on the app's repo, read live. On a repo whose ruleset asks for no code-owner review, one collaborator's approval
>   merges (decision 102).
> - **Self-review** (switch on): the person who asked for the item approves only as an admin of the repo. A non-admin's fix round ends
>   auto-merge for that item. A standing request for changes holds every merge until its author approves.
> - **The note** of a request for changes is refused if one of the masker's secret rules matches it (`note-secret`), not masked and sent
>   (decision 98, a departure from §5.1).

Ruleset 1 requires a code-owner review, and CODEOWNERS names only the owner. On the owner's approval path the merge does not read the tier.

| Reviewer | Approve | Request changes |
|---|---|---|
| Configured owner | as today: merges when checks are done and green, the pull request is mergeable and the item is not onboarding. Reviews made on github.com count, as today | as today: one fix round |
| Ship on the app | merges on the same conditions **if GitHub's ruleset accepts it** (the person is a code owner). Never a Program, an onboarding or a cross-app item. The merge row is that person's act (new `MergeBasis { by: 'person' }`) | one fix round |
| Build on the app, no Ship | **recorded, does not merge.** The card says "Approved by 1 reviewer. Needs the owner." | one fix round |
| Anyone else | refused | refused |

- **On this install only the owner merges.** Nobody else can hold Ship (§4.1), so the second row is reachable only with an organisation team named in `levels` and in the app's CODEOWNERS. The factory never edits CODEOWNERS or the ruleset (Q1).
- **Only reviews in `item_reviews` count for non-owners**, and only while `reviewApp` is configured. A non-owner's review or `/approve` comment made on github.com starts nothing, so the nonce, sign-in age and head binding cannot be bypassed.
- **Role re-read.** The poller reads the reviewer's app level again at each merge or fix attempt, for recorded reviews on the current head. Unreadable means the review does not count.
- **Conflicts.** A standing recorded request for changes on the head blocks a merge until its author or the owner approves. The owner's latest review decides over everyone.
- **A non-owner's fix round ends auto-merge for that item. [default]** Today only the owner can start a review fix. The fixed head has no owner approval, so the poller goes on to auto-merge, which asks only who accepted the item. Without a rule, a Build holder's note could steer a change that then merges with no person's approval. So once a non-owner's recorded request for changes has started a fix round, the service never auto-merges that item, on that head, a later one or a retry's run (a retry is a new run). It waits for the owner's approval of the head, or a Ship holder's recorded approval. This is a new `needsPersonToMerge` reason read from `item_reviews`, reported as the existing blocker `reviews-required`, so X-1 does not move.
- **Self-review.** GitHub refuses nothing here: the factory App authors the pull request. The factory rule: a non-owner may not approve an item they asked for (`self-review`). It compares on a new `work_items.requested_by` (same type as `accountable`), written only when a person's door request creates the item. On an item created before that column exists, a non-owner's approval is recorded and never merges.
  - A door-requested item: the requester may not approve; the person who accepted it may.
  - An agent-raised or polled tracker item has no `requested_by`: the person who accepted it may approve, as the owner does today.
  - The configured owner is exempt, so a one-person install works as today.
- **Reviewer text.** A Build holder's note reaches the fix agent as `reviewText`, masked. The same people's adjust notes and answers already reach agents, so the text is no new reach. The merge would be, which the rule above closes.
- **Past the fix budget.** A request for changes with no budget left ends the run. `card.fixBudget.onExhausted` names the outcome before the person sends it: the run fails `checks` (default shared budget of 2), fails `review` (split budget), or hands over to a follow-up item (split budget with `followUpOnExhausted`).

### 5.4 Spike S1 (blocking, before tracks A1 and R)

Needs a second GitHub account and a throwaway repo with ruleset 1 and CODEOWNERS; items 4 and 5 need an organisation and are skipped without one (defaults: custom roles map by base permission; decisions use an unconditional read). Report:
0. What roles a collaborator on a personal-account repo can hold, and what `permission` and `role_name` the API returns.
1. A review-App user token from the web flow can submit APPROVE and REQUEST_CHANGES on a pull request authored by the factory App; the token answer carries `expires_in`; whether the exchange needs the client secret; whether the creation link can return the secret (expected: no); that a loopback callback matches on any port; that a second sign-in to an authorised App needs no click.
2. Whether an approval by a writer who is not a code owner satisfies the ruleset (expected: no), and by a non-owner code owner (expected: yes).
3. Whether a second account can authorise a `public=false` App owned by a personal account. If not, the review App must be public.
4. `role_name` and `permission` for a custom role and for a stranger on a public repo.
5. Whether the permission answer's ETag changes when access is removed through a team or the organisation base permission.
6. That GitHub refuses a review token at once after the revoke call made with the client secret; whether that also ends its refresh token; the token's real `expires_in`.

If item 1 fails, C falls back to a factory-App comment that records the person and merges nothing, and R0's re-record is dropped.

## 6. Mocks in the Inbox (D)

- **Factory.** No new routes: `GET /v1/items/<key>/visuals` and `/visuals/<name>` exist. They gain the app check of §4.4.
- **Console server.** A new header-setting forward (the JSON forward drops upstream headers and rewrites text bodies):
  - it sends the console key and the person's token, never the read key;
  - it validates the key and name against the factory's patterns before forwarding;
  - it sets the response headers itself from a fixed list: the factory's visual CSP plus `frame-ancestors 'self'`, nosniff, no-store, no-referrer and CORP same-origin;
  - it strips `body` from the list answer (up to 6 × 60 KiB). The UI always loads the raw URL.
- **Console UI.** HTML mocks render only in `<iframe sandbox="">`, labelled "Proposal (mock), not the real product". Mermaid is shown as text in a code block in V1: the console has no renderer, and one would draw agent-written text in the console's own origin.
- **Two empty states:** the visual pack is not pinned (the route is not-found); no mock for this item ("none was made, or it expired after 30 days": the factory cannot tell these apart).
- **Owner action.** Pin the `visual` pack and attach `visual:mock` and `visual:flow` to apps, in a `.factory` pull request.

## 7. Verify-time screenshots (E)

E is the largest and least certain part. Nothing in E is built before spike S2 reports.

### 7.1 Spike S2 (blocking)

On the real local VM (aarch64, and x86_64 for CI), prove one capture end to end and report:
- a SHA-256-pinned headless Chromium for both architectures, running under `no-new-privs` and an empty bounding set, and **which Chromium sandbox works there**. If only `--no-sandbox` does, the per-uid firewall is the only barrier around a renderer that loads pull-request pages, and §7.3 says so. Its shared libraries come from apt and are not checksum-pinned;
- the new runner verb of §7.3, with its conformance test passing;
- how `asf-preview` reads the worktree and build output, which the run user owns (default: read-only);
- whether install and build can run under a user with no Claude login file (a fourth user, or `asf-preview` with egress for these two phases only);
- cold install plus build time against the timeout, and the added minutes per pull request head on a one-slot install;
- real PNG sizes for both viewports, to set the byte cap.

If S2 fails, E is cut from V1 and E0's re-record is dropped (Q4).

### 7.2 Opt-in as code

- New optional `apps.<app>.preview`: `{ install, build, start, ready, shots: [{ name, path, viewport }] }`. It is the whole opt-in, valid only while the visual pack is pinned.
- At most 4 shots. `name` matches the visual name pattern. `path` is relative, with no host and a length cap. `viewport` is `desktop` (1280×800) or `mobile` (390×844). `start` must listen on `$ASF_PREVIEW_PORT`.
- Chromium is installed when any app has `preview` and the owner runs `factory vm toolchain sync`. One VM serves every app, so the image grows for all (about 300 to 500 MB).
- Cross-app items and the cloud sandbox get no screenshots: the e2b adapter refuses capture.

### 7.3 The capture job

- **What runs it.** A service-run step of a new kind, `capture`, with its own migration, as `undo` has. The verify agent stays read-only.
- **When.** Once per head a person is asked to review: checks are green and the run waits for a review. It holds a run slot and yields to waiting agent steps.
- **It never fails the run.** Every outcome writes a row: `shots.captured {headSha, count}` or `shots.failed {headSha, rule}` (`timeout` after 5 minutes, or the figure S2 measures).
- **A new root-side runner verb, not an exec.** `exec` starts its child as the run user and cannot change user. The verb starts each phase under its own user and, at the end, kills the processes of all three. The runner's `create` checks (process, scheduled job, stray file, IPC) and home reset are extended to the two new users. Both have no login shell, no cron or `at`, and no writable path outside a per-step folder that `destroy` removes.
- **Three users, enforced by static per-uid firewall rules:**

| Phase | User | Network |
|---|---|---|
| install, build | the run user | the run's normal egress |
| start (the app: code from the pull request) | `asf-preview` | none. It only listens on the loopback preview port |
| capture (Chromium and the fixed service-owned script) | `asf-capture` | only `127.0.0.1:<preview port>`. No MCP port, no DNS, no public address |

- **Honest limit: egress.** On the local VM the run user's egress is open (decision 55), so install and build can reach the internet, as a build step can. "No egress" holds for start and capture only. Install and build also run pull-request code as the run user, whose home keeps the slot's Claude login, as an agent build step does today (S2 reports whether another user can run them).
- **Secrets.** `env -i`. The sandbox holds no MCP token, no forge credential, no registry credential and no other run's worktree. The one credential in reach is the Claude login above.
- **Output.** Chromium writes PNG files to a folder only `asf-capture` can write. The service fetches them through a new seam file kind (`getFiles` returns only the worktree today), never as JSON on stdout.
- **Conformance test.** Today's rule file accepts everything from any user but the run user, so a mistake in the new rules fails open: each new user's rules end in drop. From both new users the MCP port, DNS (127.0.0.53), the host gateway, a private address, an IPv6 address, a second loopback port and a public address are unreachable; `asf-capture` reaches the preview port and nothing else. After a capture no process of either user is alive and the preview port is closed. A second capture cannot read a file the first one's preview user wrote.

### 7.4 Bytes

- Captures are viewport-only at scale 1. The service decodes each PNG and encodes it again, which drops all text and metadata.
- **Decoder limits.** Read IHDR first and refuse anything but the two exact sizes, 8-bit RGB or RGBA, non-interlaced. Accept only IHDR, IDAT and IEND. Inflate with `maxOutputLength` = height × (1 + width × 4). Decode in a worker with a time limit.
- Cap per shot: 512 KiB, provisional until S2. An over-size or invalid shot is dropped alone and logged with its rule code.
- **Honest limit: pixels.** Pixels cannot be masked, and the image is drawn by the change under review. The card labels shots "Built: output of this change, not verified". The docs require `preview` to run on seed data. A fake screen next to the Approve button remains possible, which is why approval is bound to the head and the pull request link stays on the card.

### 7.5 Storage

- Table `item_shots`, the first `bytea` and the first unmasked content in the schema:
  - `work_item_id` (FK), `name` (regex CHECK), `path`, `viewport` (CHECK in the two values), `width`, `height` (CHECK equal to the viewport), `head_sha` (regex CHECK), `bytes` (CHECK 1 to the cap, equal to `octet_length(body)`), `body bytea`, `captured_at DEFAULT now()`, `expires_at NOT NULL`;
  - PK `(work_item_id, name)`; an index on `expires_at`; nothing for PUBLIC; SELECT, INSERT, UPDATE, DELETE for `asf_service`.
- **Clocks.** As `run_text`: the service clock writes `expires_at` (`TEXT_TTL_DAYS`, 30 days), the database clock `captured_at`, and no CHECK ties them. The sweep deletes on either bound.
- **One head only.** A capture, failed ones too, deletes the item's rows in one transaction with the new set. The poller also deletes them when it records a new head, and both routes serve only rows whose `head_sha` is the run's current head.
- **Removal.** Rows go when: the sweep finds them expired; the item becomes `merged` or `cancelled` (same transaction); the app's `preview` is removed at config apply; or the owner runs `factory-admin shots purge <key> | --app <app>`. A `failed` item keeps them until expiry, for a retry.
- **Dump.** `pg_dump --exclude-table-data=item_shots`, and the dump snapshot records the table's count as 0, so `restore --check` still passes. A restore brings back no screenshots.
- Every shots query tolerates a missing table: the reader answers an empty list and the deletes do nothing.

### 7.6 Serving and the console

- `GET /v1/items/:key/shots` returns metadata per shot: name, viewport, `headSha`, `capturedAt`. `GET /v1/items/:key/shots/:name` returns `image/png` with nosniff, no-store, CORP same-origin and `default-src 'none'; sandbox`.
- Both need Build on the item's app, filter on expiry and head, and answer not-found when the app has no `preview` or the pack is not pinned.
- **State comes from `card.shots { state, expected, captured }`**, which a Propose reader can also read. It is derived from the app's config, the latest `shots.*` row for the current head and the rows present: `not-configured`; `no-access` ("Screenshots need Build on this app"); `waiting`; `failed` (rule code); `captured` ("3 of 4" when one was dropped); `removed` (expired, purged or item ended). A shot of an older head is never shown. I1c builds this reader; until it ships, `card` answers `not-configured`.
- Console forward: binary-safe, for exactly that path, PNG magic checked, capped at the shot cap, headers set from a fixed list with `Content-Disposition: inline` and a fixed filename.
- Screenshots and real item data are never committed to the console repo as fixtures. Fixtures use synthetic images.

## 8. Inbox redesign (F) and door parity (G)

### 8.1 Rules

- **A card shows only fields with a named source.** A field the factory does not send is hidden, never guessed.
- **The card reads:** the `needsYou` row, `status {key}`, `card {key}`, `access` (levels, app colour), the visuals routes and the shots routes. Rows with a null key (some session rows) show row fields only.
- **Lead block:** the fields the row has, in this order: title (or the key when there is none), key, app, age, the one line saying what is asked with its buttons, expiry, then "What the factory understood".
- **The plan is shown to everyone who can read the item.** Only the buttons are gated, from `card.can`.
- The run-detail mapping of console PR #93 (`src/runDetail.ts`) is reused, not rewritten. That PR is open; it must merge first.

### 8.2 Field sources

| Card field | Source |
|---|---|
| Title, key | `needsYou` row. Title is absent on failed-triage and session-branch rows and optional on question, raised, blocked and level-wait |
| App | row `app`, colour from `access.apps[].color`. No display name exists |
| Age | `status {key}` `item.createdAt`. Hidden when the key is null |
| Expiry | row `expiresAt`, shown when the row has it |
| What the factory understood | `status` brief `intent`. This is triage's wording, not the person's |
| The original request | **new:** `card.trackerUrl` (nullable) and `card.trackerReadable`. The factory stores no request text. No link exists for an unaccepted or private raised item or an event item. When the tracker is one the caller has no role on, the card says "The request is in a tracker you cannot open" |
| Plan: route, Done when, assumptions, network, cross-app | `status` brief view |
| Brief questions and suggested answers | `status` brief `questions` (plain strings). The suggestion is parsed from a trailing `[...]` and may be absent; the answer box then starts empty |
| Parked-run questions with recommended answers | `status` `run.questions[].recommended` |
| Raised by, evidence, occurrences | raised row |
| Hand-over state and reason | run-pr and failed-run rows (`handOver`) |
| Tier, tier reasons | run-pr row |
| "Conflicts with its base: an approval cannot merge yet" | run-pr row `needs: 'conflict'` |
| Control pull request link (onboarding) | run-pr and failed-run rows `controlPr` |
| No-change reason and the suggested next action | failed-run row `noChange { reason, next }` |
| The head the card is bound to, sent as `headSha` | **new:** `card.headSha` (nullable). Approve and Request changes are hidden when it is null |
| Would auto-merge, blockers | `status` `run.wouldAutoMerge`, `run.autoMergeBlockers` |
| Checks green, failed, pending for the head | **new:** `card.evidence.checks` with its `headSha` (`status` returns only the oldest 200 events) |
| Done-when lines met or open | **new:** `card.evidence.verify { headSha, verdict, open[] }` or null. `verify.done` gains an optional `headSha`, the head whose diff verify read, written by the verify step (I1a). The card shows "Unknown", never "Met", when there is no result, its head is absent or not the card's head, `open` is absent or the diff was cut |
| Classification | **new:** `card.evidence.classification` |
| Fix budget: used, limit, what happens when it runs out | **new:** `card.fixBudget { used, limit, onExhausted }` |
| Which buttons will pass; whether you requested it | **new:** `card.can[]`, `card.youRequested`. No identity is exposed |
| Reviews so far ("Approved by 1 reviewer") | **new (after R3):** `card.reviews` (counts and states only) |
| Spend against budget | `status` item `spendUsd`, `budgetUsd` |
| Mock | visuals routes (§6) |
| Screenshots and their state | `card.shots` and the shots routes (§7.6) |
| Failure reason, error code, attempts, PR-merged note | failed-run row (`reason`, `prMerged`); `status` `step.errorCode`, `run.attempts` |
| Blocker; level needed | blocked row (`blocker`); level-wait row (`levelNeeded`) |
| Session chips, shared files, review verdict, links | session-pr row (`states`, `sharedFiles`, `reviewBrief`, `prUrl`); session-review row (verdict, `prUrl`); session-branch row (`branch`, `branchUrl`) |

### 8.3 Actions per row kind

| Row kind | Actions |
|---|---|
| brief | Accept, Accept with answers, Send back with note, Cancel |
| raised | Accept, Send back with note, Close |
| question | Send answers |
| run-pr | Approve, Request changes with note, Open PR |
| failed-run | Retry, Cancel |
| failed-triage (key, app, reason, error code only) | Retry, Cancel |
| blocked, level-wait | Stop |
| session-pr, session-review | Open PR |
| session-branch | Open branch |

### 8.4 Responsive

One width list everywhere: 390, 820, 1024 and 1280 px. Pass conditions:
- no horizontal overflow (`scrollWidth <= clientWidth`) on the list, the pane, the deck and each card; this covers the pane header and command boxes;
- every decision button visible without horizontal scroll, with a touch target of at least 44 px at 390 and 820;
- the Inbox root element declares `container: inbox / inline-size`, and the details grid is one column when it is under 640 px;
- the mock frame and each thumbnail are no wider than the card's content box; the frame has a 16:10 aspect with its own scroll; a thumbnail opens in a view that fits the image to the view's width, with a control to see it at 1:1 inside its own scroll box, and the page itself has no horizontal overflow at 390;
- the deck title is between 18 and 28 px.

### 8.5 Door parity (G)

The console server forwards request, pause, resume and onboard through its existing act route, each with a new input validator generated from the factory's schemas. The factory's console door already accepts them, signed in. `kill {app|all}` stays CLI.

## 9. Owner questions

**Answered by the owner on 2026-12-20: every question takes its recommended answer.** Q3 was confirmed after asking whether the review App is a one-off (it is: create it once, save its secret once, install it on app repos, and edit the callback only if the tunnel hostname changes). The answers below are now decisions **[owner]**.

Ordered by impact. Each line gives the recommended answer, which this draft uses.

- **Q1. Who merges besides you?** *Nobody in V1: other people's approvals are recorded and wait for you, because this install cannot give one person Ship and CODEOWNERS names only you. Later options: an organisation team, or a per-person Ship entry.*
- **Q2. How do people reach the console?** *Your tunnel, with a Cloudflare Access rule and one `remote.yaml` line per person; remote decisions stay off until you turn them on. A hosted console is a separate PRD.*
- **Q3. Review sign-in.** *A third GitHub App with pull-request write, web sign-in only, and its client secret on the console host; approving is console-only. This closes a phishing route that device sign-in would open. You generate the secret by hand and keep the tunnel callback URL current. A leaked review token of yours could approve, and so merge, until it is revoked or expires.*
- **Q4. Screenshots if the capture spike fails or costs too much.** *Cut them from V1 and ship the rest; revisit with screenshots from the app's own CI.*
- **Q5. Config format.** *The new settings exist only in the OFS format, so you migrate the control repo with `factory migrate` first; nothing waits for WP9. The migration is one-way: a legacy tree is refused afterwards.*
- **Q6. API snapshot (X-1).** *Two small re-records, reviews and screenshots, each after its spike and each shown to you as a diff first; the access work needs none.*
- **Q7. Who sees what.** *Each person sees only the apps they can read on GitHub; remote viewers must sign in, so approved emails lose today's no-sign-in view; screenshots need write access.*
- **Q8. Rule changes while the switch is on.** *Accept all four: the person who accepts is accountable for the run; cross-app items stay yours; a non-owner's `/approve` comment stops counting; you keep every power even when `levels` is set.*

## 10. Work packages and PR plan

- Each `packages/api`, `packages/seams`, `@asf/factory` schema, migration, `context.ts`, `launch-context.ts`, `core/OWNERS`, `vm/asf-runner` and `sandbox-poc` change is its own pull request (core/OWNERS, full review). The PRs column counts them.
- An api pull request that adds an action carries the one-line rows other packages need to compile.
- Each migration file is renamed at merge time to sort after the newest on main (`checkOrder`).

| # | Repo | Work | PRs | Depends on |
|---|---|---|---|---|
| S1 | factory | Spike: GitHub behaviour (§5.4). Report only | 0 | none |
| S2 | factory | Spike: one capture on the real VM (§7.1). Report only | 0 | none |
| A1 | factory | `roleName` beside `RepoPermission`: api; seams (interface, fake, contract); forge-github | 3 | S1 |
| A2 | factory | `x-asf.policy.access`: `@asf/factory` schema and profile-table rows; api policy type | 2 | none |
| A3 | factory | api: event data `access`, refusal actions and rules (§4.5), `verify.done.headSha`. Expected X-1 diff: none | 1 | none |
| A4 | factory | api: optional actions `access` and `card`. The `card` output carries `reviews` and `shots` as optional fields from the start | 1 | A2 |
| A5 | factory | api: the local-owner marker header (alone); `People` signature in `launch-context.ts` (alone); `levelFor`, `ACTION_SCOPE` (also over `TEAM_CHAT_ACTIONS`) and the door gate; per-app read filters; the read cache and the marker check | 5 | A1 to A4 |
| A6 | factory | service: decision and run-control handlers on the app level, `kill` by input, chat `request`, the cross-app rule and the nonce bound to the person; audit rows | 2 | A5 |
| A7 | factory | Accountable person: api store type; the migration (`accountable`, `requested_by`) alone; store; every run-time gate of §4.4 | 4 | A5 |
| I1a | factory | service: verify writes `headSha` on `verify.done` (alone); the `card {key}` reader without review or shot fields (`shots` answers `not-configured`) | 2 | A3 to A7 |
| I1b | factory | service: `card.reviews` and the review entries of `card.can` | 1 | R3 |
| I1c | factory | service: the `card.shots` reader (§7.6) | 1 | E0, E1, E3, I1a |
| K1 | factory | CLI: `access` client method, per-app refusal text, the pull request link in place of approve | 1 | A6 |
| R0 | factory | api: event `review.submitted`, with X-1 re-record 1. Ships one release before R3 | 1 | S1; the owner's yes on the diff |
| R1 | factory | Review App: api host schema `reviewApp` and config checks; `context.ts`; service wiring; the prefilled App link and the setup step (callbacks, hostname prompt, secret file); its OWNERS row | 5 | S1 |
| R2 | factory | api: optional actions `approve`, `requestChanges` with proof fields; seams `verifyReviewToken`, `submitReview`, `listReviews`, and a set of code-owner ids in the fake forge (default: the owner); forge-github | 3 | S1 |
| R3 | factory | api store type and the `item_reviews` migration (alone); store; the two handlers with the door exemption, adopt-on-retry and the head in the nonce; the poller rule, `MergeBasis` person, self-review and conflicts; the no-auto-merge rule in `needsPersonToMerge` | 5 | R0 released, R1, R2, A6, A7 |
| E0 | factory | api: events `shots.*` and step kind `capture`, with X-1 re-record 2. Ships one release before E5 | 1 | S2; the owner's yes on the diff |
| E1 | factory | `apps.<app>.preview` in `@asf/factory`; api toolchain kind `chromium`; api `ShotStore` port and limits | 3 | S2 |
| E2 | factory | migrations, each alone: `capture` step kind; `item_shots` with its grant test | 2 | E0, E1 |
| E3 | factory | store: shots store and deletes; service: sweep part and dump exclusion (`ops/`); `factory-admin shots purge` | 3 | E2 |
| E4 | factory | seams: capture call and shots file kind (fake, contract); sandbox-poc adapter; e2b refusal; the runner verb (alone); provision: Chromium, the two users, firewall rules, conformance test | 5 | S2, E1 |
| E5 | factory | service: PNG codec (pure, with tests); the capture step; the shots routes | 3 | E3, E4, A5 |
| C0 | console | Merge PR #93 (run detail) | 1 | none |
| C1 | console | Mock v17 on :5180, the owner's approval gate. It must show the review sign-in step and every screenshot state | 1 | none |
| C2 | console | Playwright as a dev dependency with a pinned browser in CI; it runs the real console server against a stub factory; fixtures for every row kind, title-less rows included; the overflow test | 1 | none |
| C3 | console | Update `gen-schemas.mjs` and regenerate. Repeated after R2 and E1 | 1+ | A4 |
| C4 | console | server: the person's token or the local-owner marker on every read, `access` and its fall-back; the visuals forward; request, pause, resume, onboard; remote sign-in, the `remoteDecisions` switch and the email-to-id binding (an old-format `remote.yaml` entry is refused by name) | 3 | A5, A6, C3 |
| C5 | console | server: review web sign-in (secret file, state, PKCE, the callback page and its same-origin POST, revoke), approve, requestChanges | 1 | R3, C3, C4 |
| C6 | console | server: binary shots forward | 1 | E5, C3, C4 |
| C7 | console | Inbox redesign per §8, with the review and screenshot parts built on fixtures | 1+ | C0, C1 approved, C2, C4, I1a |
| C8 | console | UI wiring: Approve, Request changes, the review sign-in prompt, the fix-budget outcome text | 1 | C5, C7, I1b |
| C9 | console | UI wiring: screenshot thumbnails and states | 1 | C6, C7, I1c |

Tracks A, I1a, K, C0 to C4 and C7 deliver J1, J4, J5 and the mock half of J3. They wait for S1 only (through A1), not for S2 or any re-record. R with C5 and C8 adds J2. E with I1c, C6 and C9 adds the "Built" half of J3.

## 11. Acceptance criteria

Tags: **[v]** vitest next to the source; **[e]** factory e2e; **[vm]** VM-only e2e on the runner that has the pinned Chromium; **[p]** console Playwright at 390, 820, 1024 and 1280, with the console server in front of a stub factory. Criteria 28 to 33, the screenshot halves of 26 and 35, and the screenshot lines of 3 and 13 apply only if E ships. Criteria 15 to 22, 36 and the R0 half of 35 apply only if S1 item 1 passes; 37 applies only if it fails.

**Access**
1. **[e]** With the switch absent, every existing action behaves as today, and the X-1 snapshot is unchanged until R0 and E0, which change it by exactly their rows in §4.7.
2. **[e]** With it on, a user with write on app A's repo and no factory-wide level can accept, adjust, answer, retry, cancel, close and stop A's items on the console.
3. **[v]** The same user is refused on app B's items and gets not-found for B's status, visuals and shots. They are refused takeover, replay, undo, settingsPropose, config, digest, slots and operations.
4. **[v]** A person with a factory-wide level and no role on app B is refused on B's items.
5. **[v]** A read-only user is refused every decision. **[p]** They see no decision buttons.
6. **[v]** A stranger with public read on a public app repo reads nothing and cannot request. A custom role gets the level of its base permission.
7. **[v]** On a cross-app item a non-owner is refused every decision and review (`cross-app`), and reads it only with Propose on every named app.
8. **[e]** An item requested by a reader of app A and accepted by a writer of A runs to a pull request and does not auto-merge unless a `level:build` standing rule covers it. When the writer loses write mid-run, the next step parks as level-wait. A rule-accepted item requested by a non-Ship person does not auto-merge.
9. **[v]** pause, resume and onboard need Build factory-wide: without `levels` a control-repo writer passes; with `levels` only a named person does. The owner passes in both cases, and on the CLI also with the forge down. A forge error refuses every non-owner action, except `kill` and `pause` on a door that holds the owner's door token.
10. **[v]** Each of the nine events named in §4.5 and the ones A6 adds, read from one exported list, carries `access`. A stranger's refusal row has actor `service` and no person id.
11. **[v]** A removed permission is refused on the next action. Reads make at most 2 × (apps + 1) GitHub requests per person per 60 s.
12. **[v]** MCP and agent-session callers are refused accept, adjust, cancel, approve and requestChanges, whatever their permission. On the CLI and MCP doors retry, close and `kill {key}` pass or refuse by the same app check as on the console.
13. **[v]** With the switch on, a remote viewer with no session gets the sign-in page (and the fixed review callback page) only, and no forward route (reads, `access`, `card`, visuals, shots) reaches the factory for them. With `remoteDecisions` off, a remote session reads and gets `remote` on every action. A remote session whose GitHub id is not the one paired with its Access email is refused, for reads too. The service refuses a console-door call with neither a token nor the local-owner marker.
14. **[v]** request, pause, resume and onboard work from the console for a person with the level, and `kill {app|all}` is refused there.

**Reviews**
15. **[e]** approve submits a GitHub APPROVE review authored by the person on the shown head, and is refused `head-moved` when the head changed. A retry after a crash between GitHub and the record adopts the existing review and posts no second one. A nonce issued to one person, or for another head, is refused.
16. **[e]** The owner's approval merges as today. A recorded approval by a person with Ship on the app merges when the forge counts them as a code owner; from one it does not, the approval is recorded and the forge refuses the merge. A Build holder's recorded approval merges nothing, and `card.reviews` says so.
17. **[v]** A non-owner's review or `/approve` comment made on github.com merges nothing, also for a Ship holder.
18. **[v]** Self-review by origin: on a door-requested item the requester is refused `self-review` and the acceptor may approve; a writer who accepts an agent-raised or a polled tracker item may approve it; the owner's approval of their own request merges.
19. **[v]** A recorded request for changes on the head blocks a merge until its author or the owner approves. A recorded review whose author's level is unreadable or gone does not count. On an item with more than 1000 log rows the poller still finds the newest review.
20. **[e]** requestChanges submits a REQUEST_CHANGES review with the note, and one fix round starts with it as review text. A note over 4000 characters is refused. With no budget left, each of the three outcomes in §5.3 happens under its configuration, and `card.fixBudget.onExhausted` named it beforehand.
21. **[v]** A review token whose client or user id does not match is refused `review-token`; an identity token is refused as a review credential; a token answer with no `expires_in` is refused. The token is on both redaction lists, and after an approve it appears in no captured log line and no session store. It is revoked and gone from memory after each review action, at sign-out and after 1 hour unused; after an approve the forge refuses it. A callback with a valid `state` and no session, or another person's session, stores no token.
22. **[v]** With `reviewApp` removed from deploy config, approve and requestChanges are not served and recorded non-owner approvals stop counting. A review GitHub refuses answers `review-rejected`.

**Card, mocks, layout**
23. **[v]** A forwarded mock carries the exact CSP string and `text/html`. **[p]** A raw mock URL opened directly has an opaque origin and cannot read the console session. A mock is shown only in `iframe[sandbox=""]`. A Mermaid visual is shown as text.
24. **[v]** `card {key}` on an item with more than 200 log events returns the checks of the current head. On a head that verify finished, `card.evidence.verify.headSha` equals `card.headSha` and the open lines are shown. `card.evidence.verify` is null or carries another head after a push, and **[p]** the card then shows "Unknown".
25. **[p]** Every row kind shows the §8.2 fields from their named sources; a missing field is hidden; a title-less row leads with its key. A null or unreadable tracker link shows its text. A brief question with no bracketed suggestion shows an empty answer box.
26. **[p]** Both mock empty states and every `card.shots` state have their own text.
27. **[p]** The §8.4 pass conditions hold at all four widths.

**Screenshots**
28. **[vm]** With `apps.<app>.preview`, a green head waiting for review gets exactly one PNG per configured shot, each of the exact viewport size, with no text or metadata chunks. Without the opt-in nothing runs.
29. **[vm]** A failing preview stores nothing, writes `shots.failed` with a rule code (`timeout` past the limit) and leaves the run unaffected. An over-size shot is dropped alone and `card.shots` reports the count.
30. **[vm]** From the capture and preview users, the MCP port, DNS, the host gateway, a private address, an IPv6 address, a second loopback port and a public address are unreachable; the capture user reaches the preview port. After a capture no process of either user is alive and the preview port is closed. A second capture cannot read a file the first one's preview user wrote.
31. **[v]** The decoder refuses a PNG of another size, an interlaced one, an unknown chunk, and a stream that inflates past the bound.
32. **[v]** After a head move no route serves an old head's shot. A shot past its TTL is not served and is deleted by the next sweep. Shots go when the item is merged or cancelled, when `preview` is removed (a running capture ends and the run is unaffected) and on purge. With shots stored, a dump holds no `item_shots` rows and `restore --check` passes.
33. **[v]** The shots forward refuses a body without PNG magic or over the cap.

**Rollback**
34. **[e]** Switch on → an app-only writer accepts an item → switch off: the run still reaches its pull request, and that person's next decision is refused. The owner then accepts a new brief version of that item, and its run is gated on today's requester rule.
35. **[v]** A build at the R0 release answers `status {key}` for an item holding `review.submitted`; a build at the E0 release answers `status {key}` and `digest` for an item holding each `shots.*` event and a `capture` step.

**Reviews, continued**

36. **[e]** An owner-accepted item on an app with auto-merge on and reviews optional: a Build holder requests changes, the fixed head goes green, and the service does not merge it, nor any later head or retry of that item, until the owner approves.
37. **[v]** The S1 fallback: approve posts one factory-App comment naming the person's role, records it and merges nothing.

**Rollback, continued**

38. **[v]** A tree with `access.fromGitHub: false` applies. After the before-revert steps of §12, the tree validates against the schema files of the release before A2 and of the one before E1, and the host config against those of the release before R1.

## 12. Rollout and rollback

**Order:** S1 (S2 runs beside it) → tracks A, I1a and K behind the switch → console C0 to C4, C7 → the R0 release, then track R with C5, C8 → the E0 release, then track E with I1c, C6, C9 → the owner migrates the control repo to OFS, then turns each switch on in a `.factory` pull request.

**Owner checklist (manual steps):**

| Step | When | Repeats |
|---|---|---|
| Provide a second GitHub account and a public throwaway repo with ruleset 1 and CODEOWNERS | before S1 | once |
| Migrate the control repo to OFS (`factory migrate`). One-way | before the first switch | once |
| Approve mock v17 on :5180 | before C7 | once |
| Approve each X-1 re-record diff | R0, E0 | twice |
| Deploy the R0 release, and later the E0 release, each before the release that holds R3 or E5 | R0, E0 | twice |
| Create the review App from the prefilled link, with the loopback and tunnel callback URLs (setup asks for the console hostname) | before R goes live | once |
| Generate the App's client secret on GitHub and give it to setup, which records the client id and writes the secret file; restart the service and the console | before R goes live | once |
| Edit the App's tunnel callback URL on GitHub | when the tunnel hostname changes | per change |
| Install the review App on an app repo | per app, and at each onboarding | per app |
| Authorise the review App at first approve | each reviewer | once per person |
| Apply the migrations, then restart | with A7, R3 and E2 | once each |
| Re-provision or `factory vm toolchain sync` each slot VM and the CI base VM | before E | per VM |
| Pin the visual pack; add `preview` to an app; set `access`; set `apps.<app>.tracker: issues` for apps whose people have no role on the control repo | `.factory` pull requests | per app |
| Rebuild and restart the console | each console release | per release |
| Convert the existing `remote.yaml` entries to email and GitHub id pairs | with the C4 console release | once |
| Cloudflare Access policy and a `remote.yaml` line (email and GitHub numeric id); console restart | to let a person in remotely | per person |
| To let someone else merge: an organisation team in `levels` and that team in the app's CODEOWNERS | optional, not on a personal-account install | per app |

The per-app and per-person steps are friction. Each is filed as a backlog item to become a `factory` command or a `.factory` pull request.

**Smoke list after each switch:** the owner accepts and merges one item as before; a second account with write on one app accepts an item there and is refused on another app; that account's approval is recorded and does not merge; a mock and one screenshot set show on a card; pause and resume from the console.

**Rollback is by switch.** A binary revert has rules, because the config and host schemas are strict and an older build refuses a key it does not know:
- **Before a revert,** remove each key the target build does not know: `access` (target before A2) and every `preview` (before E1) from `.factory`, then apply; `reviewApp` from the host config (before R1). Setting them false is not enough. Otherwise the older build refuses the head and the applied commit too, and the service starts with no configuration.
- **Floors:**

| Not before | While | Why, or what to do first |
|---|---|---|
| the A7 release | an unfinished run has `accountable` set | an older build gates on the requester, so the run parks as level-wait. Stop those runs first |
| the R0 release | a review is recorded | an older build fails its output check on `status {key}` |
| the E0 release | a capture has run | the same, on `status {key}` and `digest`, for the `shots.*` events and a `capture` step |
| the E3 release | `item_shots` holds rows | an older build has no sweep, no purge and no dump exclusion, so the nightly dump would carry the images off-host. Run `factory-admin shots purge` first |

| Change | Undone by | Work in flight afterwards |
|---|---|---|
| The switch | set it false and apply | non-owner decisions are refused from the next call. Runs already accepted keep their accountable person and finish under the app-level gate; stop them with Stop if needed. Recorded non-owner reviews stop counting at the next poll |
| `remoteDecisions` | set it false | remote sessions get `remote` on the next action and can still read |
| Review App | remove `reviewApp` from deploy config and restart (uninstalling it on one repo only makes reviews there answer `review-rejected`) | the two actions are not served and the buttons go; recorded non-owner approvals stop counting; existing GitHub reviews stay |
| `preview` on an app | remove it and apply | a running capture is killed; the app's shots are deleted and the route answers not-found |
| Optional actions and event-data fields (track A) | revert the release, under the rules above | none once those rules are met: older builds ignore the fields, and the console treats a missing `access` or `card` as switch off |
| The OFS migration | not undone: after an OFS apply a legacy tree is refused | none |
| `accountable`, `requested_by`, `item_reviews`, `item_shots`, the `capture` kind CHECK and `capture` step rows | none needed (forward-only, additive) | they stay. Shot rows expire or are purged from the E3 release on; an older build ignores the columns and tables |
| Chromium, the two users and their firewall rules in the VM | re-provision from the earlier release | they stay installed and unused when `preview` is removed |
| Console build | redeploy the earlier build | none |

## 13. Assumptions about the existing system

Checked against the code. Paths are under `core/packages` unless noted.

1. **Confirmed.** `Forge.permission` uses the App installation token and conditional GETs, checks the numeric id, and returns the folded permission (forge-github `forge.ts`; type in api `tracker.ts`).
2. **Confirmed.** Levels come from the applied policy. `levels` entries are only `'*'`, `writers` or `@org/team`. Without `levels`, control-repo writers hold Build and the owner Ship; with it, the owner has no shortcut (service `people/people.ts`, `people/levels.ts`).
3. **Corrected.** Owner-only: `consoleOwnerProof` and `cliOwnerOnly` (adjust, cancel, answer), console accept, adjust-as-accept. CLI accept admits any Build holder. The door gate (`http.ts` `callerFor`) is the only level check for most actions; optional actions pass it at the level of a named catalogue action. `People` (`launch-context.ts`) takes no app. An agent-raised or polled tracker item has no requester until accept, and the acceptor then becomes its requester, once (store `briefs.ts`); `work_items.origin` is `person` or `agent`.
4. **Confirmed.** Other readers of the factory-wide level: `acceptedForAutoMerge` and `requesterStillAtLevel` (`intake/auto-accept.ts`), `shipMembers` (`autopilot/merge-gate.ts`), `items/answers.ts`, `items/gate.ts`, and the `Caller.person.level` readers in `observe/digest.ts`, `intake/request.ts`, `visuals/explain.ts` and `replay`.
5. **Confirmed.** A user token is verified by one `GET /user` per call against the identity client only. The CLI caches it in a 0600 file. The factory App has device flow off; the identity App has it on and holds no permission.
6. **Confirmed.** The console server refuses sign-in, sign-out, decide, act and sync off the local machine, and forwards reads with a shared key and no person. A console-door call with no user token is the owner (asf-gui `server/decide.ts`, `server/proxy.ts`).
7. **Confirmed.** On the owner's approval of the head, the poller merges when checks are finished and green, the pull request is mergeable and the item is not onboarding. It does not read the tier. Run pull requests are authored by the factory App (service `review/`).
8. **Confirmed.** A REQUEST_CHANGES body reaches the fix step as `reviewText`, masked then cut at 4000. The default fix budget is 2, shared.
9. **Confirmed.** Visuals are run text (30-day TTL, at most 6), served with a CSP that has no `frame-ancestors`; the list filters expired text. The console forwards none of it and has no Mermaid renderer.
10. **Confirmed.** The verify agent has only read tools. `checks.finished` carries `headSha`; `verify.done` does not, and its one writer is service `review/verify.ts`, which has the head it read in scope.
11. **Confirmed.** No browser in the VM or the cloud template. The runner starts every exec as `asf-run`, kills only that user's processes, and `getFiles` returns only the worktree. The local firewall matches the run user only and accepts all non-private egress (decision 55).
12. **Confirmed.** The console forwards retry, `kill {key}` and close. The factory's console door also accepts request, pause, resume and onboard, signed in.
13. **Confirmed.** Every answer is strict-parsed against the served schema; log event names and step kinds are closed enums and event data is an open record. `status` returns the oldest 200 events. The service stores no request text.
14. **Confirmed.** `src/runDetail.ts` is not on the console's main branch; PR #93 is open. The console has no Playwright.
15. **Confirmed.** OFS R1 has shipped; only WP9 (removal, on the owner's go-ahead) remains, and `@asf/spec` is frozen until then. The OFS plan forbids changing the X-1 snapshot without asking the owner with the diff. `OPTIONAL_ACTIONS` are outside the snapshot.
16. **Confirmed (round 3).**
    - The `x-asf` policy and app schemas and the host schema are strict. A refused head falls back to the applied commit, which is validated again (service `apply.ts`). A legacy tree is refused after an OFS apply (`apply-ofs.ts`).
    - `reviewAction` counts only the owner's reviews, by author id; a head with no owner approval goes on to `tryAutoMerge`, and `acceptedForAutoMerge` reads only the acceptor. `needsPersonToMerge` already reports the blocker `reviews-required`; `AUTO_MERGE_BLOCKERS` is a closed enum in `status` and `digest`.
    - The console session cookie is always `SameSite=Strict` (asf-gui `server/guard.ts`). The console picks a free port from 5174 to 5199 and reads its keys from `~/.config/asf/`. `remote.yaml` holds `hostname` and a list of emails.
    - Setup's App links are prefilled new-App pages with loopback callbacks only (`scripts/poc-setup.sh`, `github/identity-app-url.txt`).
    - Off the console door, `kill` and `pause` fall back to the owner's door token on a forge error (`http.ts`). The decision nonce binds key, version, hash and door, not a person.
    - The fake forge counts only the installation owner as a code owner. `asf-run`'s home keeps the Claude login; the firewall accepts everything from any other user.
17. **Unverified (GitHub behaviour, in S1).** Everything in §5.4.
