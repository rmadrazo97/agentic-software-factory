# PRD: operate the factory from the console, with GitHub as the source of truth

Status: draft 1 (2026-12-19), for review. Owner decisions taken on 2026-12-19 are marked **[owner]**.

## 1. Problem

Today the factory is fully operable only by its configured owner, only from the CLI, and only on the machine that runs it. The web console can read everything but can decide almost nothing:
- `accept`, `adjust`, `cancel` and `answer` refuse anyone but the configured owner;
- the console refuses every decision and run-control action that does not come from the local machine;
- approving or requesting changes on a run's pull request happens on GitHub, and the factory acts only on the owner's reviews;
- the Inbox card does not show enough to decide, so people open Runs or GitHub to understand an item.

The owner wants a factory that **anyone in the company with access can operate from the console**, in this loop: a person asks for a change → agents triage, plan and build → the item lands in the Inbox of an engineer → the engineer checks the request was understood, sees the proposal (mock) and the built result (screenshots), adjusts or iterates, then approves and ships.

## 2. Jobs to be done

- **J1.** As a person with write access to an app's repo, I can decide on that app's items from the console (accept, adjust, answer, retry, cancel, close, stop), without the CLI and without being the factory owner.
- **J2.** As a reviewer, I can approve or request changes on a run's pull request from the console, and the history appears on GitHub under my name.
- **J3.** As a reviewer of a UI change, I see the proposal mock and screenshots of the built result in the card.
- **J4.** As anyone opening the Inbox, each card tells me in one screen what was asked, what was planned, what was built, whether checks pass, and what I am being asked to do, on a phone, a tablet or a desktop.
- **J5.** As a read-only collaborator, I can see everything I may read and none of the buttons I may not use.

## 3. Scope

**In scope (this PRD):**
- **A. Access from GitHub.** A person's permission on the item's app repo (and on the control repo for factory-wide actions) decides what they may do. **[owner]**
- **B. Non-owner decisions.** The owner-only checks become permission checks.
- **C. Approve and request changes** as real GitHub reviews by the signed-in person, driving merge and fix rounds as today. **[owner]**
- **D. Mocks in the Inbox.** The visual pack's triage/spec mock and flow are shown in a sandboxed frame.
- **E. Verify-time screenshots.** A new factory capability with opt-in as code per app. **[owner: both now]**
- **F. Inbox redesign.** Decision-complete cards for every row kind, responsive from 390 px to desktop. Mockup-first: the owner approves a mock on :5180 before any UI build.
- **G. Console door parity for operations.** request, pause, resume and onboard are forwarded by the console server (the factory door already accepts them).

**Explicit non-goals:**
- **Configuration through the UI.** Configuration stays code: the console shows the command or prompt and Sync, never a settings form (everything-as-code).
- **MCP or agent accept.** `accept`, `adjust` and `cancel` stay off MCP and agent shells. A human decides through the CLI terminal or a web sign-in.
- **Hosting the console publicly.** See §9 open question Q1. This PRD assumes access through the existing local install plus the owner's tunnel, and makes the remote-decision rule a policy switch, defaulting to off.
- **Undo, replay and takeover in the console.** They stay CLI.
- **A diff viewer.** The card links to the pull request on GitHub.

## 4. Users and permissions model (A, B)

### 4.1 Source of truth

- Permission is read from GitHub with the factory App's installation token through `Forge.permission` (it exists, is ETag-conditional and identity-checked by numeric id).
- The user's own sign-in token stays identity-only for every action except the two review actions (§5).
- The seam returns GitHub's `role_name` (`read | triage | write | maintain | admin | none`) instead of the folded legacy field.

### 4.2 Which repo governs

| Action | Repo whose permission counts |
|---|---|
| Per-item: accept, adjust, answer, retry, cancel, close, kill {key}, approve, request-changes | the item's app repo (`apps[item.app].repo`) |
| request {app} | that app's repo |
| Factory-wide: pause, resume, kill {app\|all}, onboard | the control repo |
| Reads (status, needsYou, history, digest, config, whoami) | read on at least one listed repo; rows of apps the person cannot read are left out |

### 4.3 Default mapping (policy as code, overridable)

| GitHub role | On an app repo | On the control repo |
|---|---|---|
| none | nothing | nothing |
| read, triage | read that app's items; request | read |
| write, maintain | decide on that app's items | (no factory-wide power) |
| admin | decide on that app's items | pause, resume, kill all, onboard |

- The configured owner keeps every power with no forge read, so a stop never waits on GitHub.
- Existing `levels` (teams, `writers`, `*`) remain an override; the higher of the two wins.
- The mapping is a new optional block in the control repo policy, `spec.access`. Absent means the default above **only when `spec.access.fromGitHub: true`**. Without that switch, today's behaviour (owner-only decisions) is unchanged, so X-1 holds.

### 4.4 Enforcement

- **Service only.** Replace the owner-id checks in `consoleOwnerProof` (decision.ts), console accept (accept.ts), `cliOwnerOnly`, `mayAccept` and the review-action owner check with `people.authorize(forgeId, action, { repo })`.
- **Human-proof checks unchanged.** The console nonce, the 8-hour sign-in age, the verified user token and the plan re-read all stay.
- **Fresh reads for decisions.** State-changing decisions always read fresh (ETag), never from cache. Reads may use a 60 s positive-only cache. Forge errors fail closed.
- **Self-review rule.** A person may not approve a pull request they requested, and GitHub also refuses self-approval.
- **Audit.** Every decision and refusal row records the person's opaque id, the door, the repo consulted, the role read, the power derived and the source (owner, repo-role, team). There are new refusal checks, `no-permission` and `not-a-collaborator`.
- **`whoami` and rows.** `whoami` returns per-app capability (`apps: [{app, canRead, canDecide}]` plus `canOperate` for factory-wide actions), so the console shows only buttons that will pass. The console is a mirror, never the gate.

### 4.5 Remote decisions

- Today the console refuses decisions off the local machine.
- New policy switch `spec.access.remoteDecisions: true` (default false) lets a signed-in person decide through a non-local address (the tunnel), with the same checks.
- Off: remote viewers stay read-only, as today.

## 5. Approve and request changes (C)

- **New actions.**
  - `approve {key, headSha}` and `requestChanges {key, headSha, note}`, on the CLI and console doors. They are not on MCP for agents; an MCP call is refused.
- **Who authors the review.** The signed-in person, through a separate **review sign-in** client that has `pull_requests: write` only.
  - It is not the identity-only client and not the factory App.
  - The token is held only in console server memory, used only for these two actions, and never written to disk.
  - The CLI path uses the person's `factory login` token, upgraded to the review client on first use.
- **Approve.**
  - Bound to the head SHA the card showed: the action is refused `head-moved` if the head changed.
  - Submits an `APPROVE` review as the person.
  - The factory's existing merge loop then merges by tier (checks done, mergeable, never onboarding or Program, ruleset satisfied).
  - `reviewAction` accepts a reviewer with decide power on the app repo, not only the owner.
- **Request changes.**
  - Submits a `REQUEST_CHANGES` review as the person.
  - The note is the review body, masked, ≤ 4000 characters.
  - The existing fix path starts a fix round with that body as `reviewText`.
  - The card shows the remaining fix budget (`fixSteps`) and what happens past it.
- **Spike first (blocking).** On a throwaway repo, prove that a GitHub App user-to-server token with `pull_requests: write` can approve and satisfy the factory's ruleset 1, and that GitHub refuses self-approval. If not, fall back to Option B: an App comment review recording the person, which merges only on review-optional repos. Report back before building C.

## 6. Mocks in the Inbox (D)

- **No factory code change.** The factory already stores triage/spec visuals and serves `GET /v1/items/<key>/visuals` and `/visuals/<name>` with a restrictive CSP.
- **Console server.**
  - Forward both GETs on an allowlist.
  - Raw HTML is forwarded with the factory's CSP headers and `text/html`.
  - The JSON list is forwarded as JSON.
- **Console UI.**
  - HTML mocks render only in `<iframe sandbox="">` loading the forwarded raw URL.
  - Mermaid renders as a diagram (the existing renderer).
  - Label: "Proposal (mock), not the real product".
- **Owner action.** Pin the `visual` pack and attach `visual:mock` and `visual:flow` to apps in the control repo (a `.factory` PR the owner merges). The console shows "No mock for this item" when there is none.

## 7. Verify-time screenshots (E)

- **Opt-in as code.**
  - New optional `apps.<app>.preview` in factory.yaml (legacy and OFS schemas): `{ install, build, start, ready, shots: [{ name, path, viewport }] }`.
  - Validation:
    - ≤ 4 shots;
    - `name` matches `VISUAL_NAME_RE`;
    - `path` is relative (no host);
    - `viewport` is `desktop` (1280×800) or `mobile` (390×844);
    - `start` must listen on `$ASF_PREVIEW_PORT`.
  - Valid only while the visual pack is pinned and the app lists `visual:shots`.
- **Who captures.**
  - A service-run capture job: not the verify agent, which stays read-only.
  - It runs after checks are green on the PR head, in a fresh sandbox holding the head worktree.
  - Steps: install, build, start, wait for `ready`, run a fixed service-owned capture script, kill everything.
  - Limits: a 5-minute hard timeout, `env -i`, no secrets, and egress none during capture.
  - It never fails the run. An error logs a rule code and stores nothing.
- **Browser.**
  - Pinned headless Chromium as a new `chromium` toolchain kind (SHA-256 pinned) in the VM image and the cloud template.
  - Host-resolver rules let it reach only `127.0.0.1`.
- **Network.** One fixed loopback `preview_port` accept rule in the local nftables config, beside the MCP port. This is security-reviewed.
- **Bytes.**
  - The script prints JSON with base64 PNGs: ≤ 4 shots, ≤ 150 KB each.
  - The service validates each PNG: magic bytes, IHDR ≤ 1600×4000, and a chunk allowlist that strips all text and metadata.
  - Pixels cannot be masked. The docs require preview to run on seed/fake data.
- **Storage.**
  - A new table `item_shots`:
    - columns: work_item_id, name, path, viewport, width, height, head_sha, bytes ≤ 153600, body bytea, captured_at, expires_at;
    - key: PK (work_item_id, name);
    - 30-day TTL;
    - privileges: asf_service only.
  - Forward-only migration, in its own PR.
- **Serving.**
  - `GET /v1/items/:key/shots` (metadata).
  - `GET /v1/items/:key/shots/:name` (`image/png`, nosniff, no-store, CORP same-origin, `default-src 'none'; sandbox`).
  - Same guards as visuals.
- **Console.** A binary-safe forward for exactly that path (PNG magic and a 200 KB cap), shown as thumbnails beside the mock: "Proposal" vs "Built".
- **Cost.** Chromium adds about 300–500 MB to the VM image, plus RAM per capture. Captures run one at a time behind the existing run slots.

## 8. Inbox redesign (F) and door parity (G)

- **Every card leads with the same block:**
  - title, key, app (display name) and age;
  - one line saying what is asked of you, with the matching button(s);
  - expiry;
  - the request's own words (`brief.intent`).
- **Content per row kind.** All of it is served today unless marked new; the run-detail mapping from console PR #93 (`src/runDetail.ts`) is reused, not a second mapping.

| Row kind | Shows | Actions |
|---|---|---|
| brief | Plan (route, Done when, questions with suggested answers, assumptions, network sources, cross-app, classification) and the mock | Accept, Accept with answers, Send back with note, Cancel |
| raised | As brief, plus raised by, evidence and occurrences | Accept, Send back with note, Close |
| question | Questions with recommended answers; plan collapsed | Send answers |
| run-pr | Hand-over state and reason, tier and blockers, would-auto-merge, Done-when lines met/open from `verify.done`, checks green/failed/pending, mock vs screenshots (new), spend vs budget, PR link | Approve (new), Request changes with note (new), Open PR |
| failed-run / failed-triage | Reason, error code, step timeline, PR-merged note, attempts | Retry, Cancel |
| blocked / level-wait | Blocker or level needed, expiry | Stop |
| session rows | Chips, review brief verdict, shared files, PR link | Open PR |

- **Plan visibility.** The plan is shown to everyone who can read the item; only the buttons are gated.
- **Responsive.**
  - Container queries on the Inbox.
  - The pane header wraps.
  - The details grid stacks below 640 px.
  - Command boxes wrap.
  - The deck title scales.
  - Checked at 390, 820, 1024 and 1280.
- **Door parity.** The console server forwards request, pause, resume and onboard. The factory door already accepts them; the permission rules in §4 gate them.

## 9. Open questions (for Gate A)

- **Q1. Hosting.** Is "anyone in the company" served by the owner's tunnel with `remoteDecisions: true`, or does V1 need a hosted console? This PRD does only the switch.
- **Q2. Triage role.** Should triage be able to answer questions? The default is no: read only.
- **Q3. Chromium cost.** Is the VM image growth acceptable, or should screenshots come from the app's own CI artifacts instead?
- **Q4. Spike result.** If user-to-server approval cannot satisfy the ruleset, accept Option B?

## 10. Work packages and PR plan

Factory first, each `packages/api`/`seams`/migration change in its own PR.

| # | Repo | PR | Depends on |
|---|---|---|---|
| F0 | factory | Spike: user-to-server review against ruleset 1 (no merge; report) | none |
| F1 | factory | seams: `Forge.permission` returns `role_name`; `submitReview(repo, n, {sha, event, body}, userToken)` | none |
| F2 | factory | api: `spec.access` policy schema, `approve`/`requestChanges` actions, whoami per-app capability, refusal rules | F1 |
| F3 | factory | service: repo-scoped authorize, replace owner-only checks, audit fields, remote-decision switch | F2 |
| F4 | factory | service: approve/requestChanges handlers → review loop, head-moved, fix budget | F2, F0 |
| F5 | factory | api+spec: `apps.<app>.preview` schema (legacy + OFS) and the `visual:shots` ref | none |
| F6 | factory | migration `item_shots` + store | none |
| F7 | factory | service: capture job, PNG validation, shots routes; VM: chromium toolchain, nftables preview port | F5, F6 |
| C1 | console | mock v17 on :5180 (owner approval gate) | none |
| C2 | console | server: forward visuals, shots (binary-safe), request/pause/resume/onboard, approve/requestChanges, review sign-in | F2 |
| C3 | console | Inbox redesign per §8, reusing runDetail | C1 approved, C2 |
| C4 | console | regenerate v1-schemas.json from factory main | F2, F5 |

## 11. Acceptance criteria

Each criterion is testable. For the factory: vitest next to the source, plus e2e where noted. For the console: vitest, plus Playwright on fixtures at 390, 820 and 1280.

1. With `spec.access.fromGitHub` absent, every served schema and behaviour is unchanged. X-1 passes unchanged except for the additive output fields of whoami, approve and requestChanges, which are re-recorded with the owner's yes.
2. With it on:
   - a user with write on app A's repo can accept, adjust, answer, retry, cancel and close A's items on the console;
   - the same user is refused `no-permission` on app B's items (read-only there);
   - a read-only user is refused on every decision and sees no decision buttons.
3. pause, resume, kill all and onboard need admin on the control repo; the owner can always do them.
4. Every decision and refusal row records repo, role, power and source.
5. A decision with a revoked permission is refused on the next call; no cache is used for decisions.
6. MCP and agent-session callers are still refused accept, adjust and cancel, whatever their permission.
7. approve:
   - submits a GitHub APPROVE review authored by the person at the shown head;
   - is refused `head-moved` if the head changed;
   - after it, the factory merges by tier;
   - a self-approval is refused.
8. requestChanges submits a REQUEST_CHANGES review with the note, and a fix round starts with that note as review text. Past the fix budget, the documented outcome happens.
9. The Inbox shows an item's HTML mock only in `iframe[sandbox=""]` served with the factory CSP. A mock containing a script is never stored (existing rule) and never executes.
10. With `apps.<app>.preview` and `visual:shots`:
    - a green PR head gets ≤ 4 PNG screenshots stored and served as `image/png`;
    - a failing preview stores nothing and the run is unaffected;
    - PNG text/metadata chunks are stripped;
    - without the opt-in, nothing runs.
11. Every Inbox row kind shows the §8 content from served fields only; a field the factory does not send is hidden, never guessed.
12. At 390, 820, 1024 and 1280 px there is no horizontal overflow in the Inbox list, pane or deck, and command boxes and buttons stay inside their cards.
13. request, pause, resume and onboard work from the console for a person with the required permission.

## 12. Rollout

1. F0 spike.
2. Factory PRs behind `spec.access.fromGitHub` (off by default) and the `preview` opt-in.
3. Console PRs that hide new controls until `whoami` says they will pass.
4. The owner enables `fromGitHub`, the visual pack and one app's `preview` through `.factory` PRs.
5. Restart and verify.
6. Rollback: turn the switches off in `.factory`; no data migration needs reversing (`item_shots` is additive with a TTL).

## 13. Assumptions about the existing system (to verify in Phase 3)

1. `Forge.permission` exists and uses the App installation token with ETag-conditional reads (forge.ts ~1198).
2. People levels are read from the control repo, with no cache (people.ts, levels.ts, main.ts ~514).
3. Owner-only checks live in decision.ts (consoleOwnerProof, cliOwnerOnly), accept.ts (console accept) and raised.ts (mayAccept).
4. The console's user token is verified by one GET /user with the identity-only client and is otherwise unused (forge.ts ~791).
5. The console refuses decisions off the local machine (asf-gui server/decide.ts ~297, ~553). The service API listens on loopback only.
6. The merge loop merges by tier after a qualifying human approval, and only the owner's reviews act today (review/rules.ts, merge-gate.ts).
7. A REQUEST_CHANGES review body reaches the fix step as `reviewText` (≤ 4000 characters, masked).
8. Visuals are stored per item and served at `/v1/items/<key>/visuals[/name]` with a restrictive CSP; the console does not forward them.
9. The verify agent has no shell, so captures must be a service job.
10. The VM image has no browser; toolchains.lock has no browser kind.
11. The local nftables config blocks run-user loopback except the MCP port.
12. The console server forwards retry, kill and close as run control. The factory's console door also accepts pause, resume, onboard and request.
13. needsYou rows and `status {key}` carry the fields listed in §8 (hand-over, tier, verify.done, checks.finished, wouldAutoMerge, blockers, questions).
