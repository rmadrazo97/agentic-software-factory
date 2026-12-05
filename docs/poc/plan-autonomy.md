# Autonomy build plan: the factory as a team you hand tickets to

> **Status: v1, 2026-12-05.** Written from the owner's first real use, shipping Rusty apps (`getrusty`) with the local factory, 2026-12-04 to 12-05. It builds on v0.8 and v1.x without rewriting either. The owner's words: *"It should be as seamless as using Claude Code in the mobile app … the factory should operate as an autonomous team that ships nonstop, and requesting changes is as easy as a PM asking a developer."* Earlier on the same project: *"This is a factory, not something for me to manage"* and *"every factory PR gets an independent review agent before merge."*

## 1. What went wrong in real use

| Friction | Cause in the code |
|---|---|
| Every request stalls in `triaged` until the owner types `factory accept` in a terminal, often hours later | The only acceptor is a person, at the CLI or on the loopback page (`service/src/intake/accept.ts`) |
| App work files issues in the factory repo (ASF#23, #26), and the owner can't ask from the app's own issues | One tracker repo (`DeployTrackerSchema`); `tracker.create` never adds `app:<name>` |
| The owner learns status by running `factory status` | Only "Merged" is written back to the tracker; nothing reaches a phone |
| "Request changes" after two fix steps fails the run (reason `checks`) | `MAX_FIX_STEPS = 2` shared with red CI; `startFix` fails the run |
| The owner ran a review agent by hand on every PR | No review agent; `verify` never approves or asks for changes |
| A fix step "fixed" CI by pinning an old toolchain and editing a shared CI script | Nothing flags weakened checks |
| Rust and GUI libraries installed by hand in the VM | `provision.sh` installs Ubuntu's Node 18 only (#5) |
| Validate refuses the skill folders onboarding wrote (#29); no per-app skills (#14) | `spec/src/subset.ts` local-skill refusal |
| AGENTS.md got a VM-only commit SHA; `checkWorkflow` refused a literal OS matrix | `asf-runner` re-inits git; `isHostedRunner` rejects `${{` |

## 1a. North star (owner, 2026-12-05)

A small company of one engineer, one designer and one business person ships like a big team. The factory is a 24/7 team of agents covering development, maintenance and security, waiting for anyone in the company to ask. It is simple to configure and operate. Routine work ships on its own, and risky work stops only for one approval. It defends the code it builds as actively as attackers now use AI against it. It learns from how the team works. **It should feel like Claude Code, but for the whole company:** many people talk to one factory. Each person is known by name and level and sees their own requests and the level of detail they need. Everyone shares the same app context, history and rules. Doors: CLI and Claude Code now, Slack next, Teams and others later through the same intake seam.

**Where it runs (owner, 2026-12-05).** For the PoC: local mode on the owner's laptop, which stays on. Servers and always-on machines are the next stage, after this release.

## 2. The target flow

```
Owner (phone, GitHub app or Claude app): opens an issue on the app repo, label `factory`
  → the factory picks it up, comments "On it: <brief title>" with the brief (like a developer replying)
  → a standing rule accepts it (no terminal)                         [AU-1]
  → build → CI → fix → independent review agent → fix              [AU-3, AU-4]
  → merges itself when the rule allows and nothing is flagged          [AU-5, AU-6]
  → comments "Shipped in #PR" on the issue; GitHub notifies the phone [AU-2]
Owner comments "make the button blue" on the issue or the PR
  → a follow-up run on the same branch, auto-accepted as a follow-up   [AU-2, AU-3]
```

The always-human gates stay in place: `.github/**`, `.factory/**`, `CODEOWNERS`, AGENTS.md, skills, dependency manifests, onboarding and program runs. The owner changes the rules themselves by merging a control-repo PR; no run can change them.

## 3. Work packages

| ID | Package | Switch (absent = today's behaviour) | Agent |
|---|---|---|---|
| AU-1 | **Standing accept rules** (#20): policy `autoAccept` rules in the control repo; the service accepts a matching draft brief, with acceptor `rule:<n>@<commit>`. The owner can also accept from the tracker issue (`/accept` comment or `factory:accept` label by the owner's GitHub login). `factory explain` shows which rule would accept | `policy.spec.autoAccept` absent; `acceptFromTracker` absent | A |
| AU-2 | **App trackers and talking like a developer**: `apps.<app>.tracker: issues` polls the app's own repo. Requests for an app file there, or carry `app:<name>` in the control repo. Status comments go on the item's issue (picked up / brief / accepted by / PR / needs you / shipped / failed with reason). An owner comment on the issue or PR after the PR opens becomes a follow-up item on the same branch | `apps.<app>.tracker` absent; `tracker.updates` absent | B |
| AU-3 | **Fix budget and hand-over**: `policy.spec.fixSteps` (default 2, at most 5). Red CI and change requests get separate budgets. A change request after the budget is used starts a follow-up run from the PR head instead of failing; the reason is `review`, not `checks` | Default 2 and today's failure, unless `followUpOnExhausted: true` | C |
| AU-4 | **Independent review agent**: a read-only `review` step after `verify`, in its own session, using `core:review`. It posts a PR review (comment) with a structured verdict. `request-changes` with a high or medium finding starts a fix step | `policy.spec.reviewAgent` absent | C |
| AU-5 | **Agent-reviewed auto-merge**: `autoMerge.mode: agent-reviewed` merges when CI is green, verify passed, the review agent approved, it is within `maxLines`, there is no always-human, never-auto-merge or check-weakening hit, and the item was accepted by the owner or a rule | Mode absent | C |
| AU-6 | **Check-weakening guard**: a diff scan flags toolchain pins, CI and lint config, new suppressions (`#[allow`, `eslint-disable`, `@ts-ignore`, `biome-ignore`, `.skip(`, `#[ignore]`, `pytest.mark.skip`), deleted tests, and changes outside the app root. A flag goes in the review brief and forces full review. The fix-step kit text forbids it | Always on, by decision (review S-M5): it only raises the tier and refuses `agent-reviewed` auto-merge; it never refuses a step, a publish or the owner's merge | C |
| AU-7 | **Toolchains**: the VM gets Node 24 LTS plus corepack by default (#5). `apps.<app>.toolchains: {rust: 1.91.1, node: 24, packages: [...]}` is installed by `factory vm toolchain sync` (checksums verified, versions pinned) and shown in `factory status` | Field absent: Node 24 only | D |
| AU-8 | **Skills in tiers** (#14), validate (#29): `apps.<app>.skills` attaches local or pack skills to one app; their text reaches spec, build, fix, verify and review. Validate accepts what onboarding writes | Field absent | D |
| AU-9 | **First-use fixes**: onboarding records the app's real commit (§6.6); `checkWorkflow` accepts `${{ matrix.* }}` when every matrix value is a literal hosted label; #7 (draft brief, local sandbox line); #12 (failure reason, retry onboarding); #3 (macOS grep) | n/a | D |
| AU-10 | **Guide 08, "Work with your factory like a team"**: asking from a phone, the recommended owner rules, what stays human; skill `/factory-ask` for a local Claude Code session | n/a | me |
| AU-11 | **One-command install, several factories**: setup keeps each value as soon as it is valid (#2); the core pack is pinned from the factory checkout, with no pack repo and no tag dance (#4); a GitHub plan check before rulesets; local mode gets a generous run cap from one source of truth; named instances (#18) | n/a (today's install = instance `default`) | E |
| AU-12 | **Parallel runs don't collide**: a PR that conflicts with its base gets a `conflict` fix step that merges the base into its own branch, on its own budget, instead of waiting for a person. Also a fast digest (#22) and the flaky `door.auth` test (#15) | Conflict fixes (an unattended step that pushes a merge commit): only with `conflictSteps`, `fixSteps` or `autopilot` set (review S-M5); none set, a conflicting PR waits for a person as before. `maxParallelRuns` absent. The digest and test fixes: n/a | F (after C) |
| AU-14 | **Top-down, less verbose** (owner, 2026-12-05: "too verbose; scaffold information from less detail to more detail based on what the user asks, top-down at first"). Every CLI command starts with a one-line verdict, then a short summary of at most about 6 lines, and `--detail` shows the rest. Status comments are one line with the rest in `<details>`. PR bodies and review briefs start with a TL;DR. Each guide opens with "In short". The kit and skill text tells agents to lead with the answer | Always on | G (after B, C) |
| AU-15 | **Every role can ship** (owner, 2026-12-05: a team of one engineer, one designer and one business person should all ship, with information at each one's level). In AU-1, rules can name team members by person level (`level:ship`, `level:build`); `propose` always needs an accept. In AU-2, triage's questions go on the issue in plain words and an answer re-triages; status comments lead with what changed for users, with technical detail folded. In AU-14, one digest with three depths: a business summary (shipped, in progress, risks, cost), product (what users see), engineering (PRs, checks, security, dependencies). The recommended rules switch on the dependency watch and the security scan, so the app keeps up without an engineer asking. Still open: screenshots or a preview for designers on UI changes | Per switch above | A, B, G |
| AU-16 | **Autopilot: one switch, risk-tiered** (owner, 2026-12-05: "maintenance, bug fixing or small features ship automatically; a high-impact or risky feature gets to the point where I just approve"). Triage tags each brief with a `kind` (maintenance, bugfix, small-feature, feature) and a `risk` (low, medium, high). The service raises the risk floor for sensitive areas (auth, payments, data deletion, secrets, infra, the policy's `areas`) and never lowers it. One preset, `autopilot: true` in `.factory/policies/local.yaml`, switches on: auto-accept and agent-reviewed merge for low risk; for high risk, one approval at the start and one at the merge, with everything else automatic; the review agent; the dependency watch, the security scan and log watch on a schedule. Approval is one tap where the person already is: a `/approve` comment on the issue or PR, a Slack button (a linked account), or the accept page. Every switch remains individually overridable | `autopilot` absent | H (after A, C) |
| AU-17 | **It learns** (owner: "keep growing and learning about my interactions"). Review-agent findings, the owner's change requests and declined PRs are kept as fixed-field lessons per app. Each week the curator proposes a short `context/lessons.md` update as a PR. That is an always-human path, so it takes one approval. When the owner keeps approving one kind of item, the digest suggests a rule ("you approved 6 low-risk getrusty bugfixes: add a rule?"). No free text from comments reaches a run except through triage | Curator lane absent | I (after B, C) |
| AU-18 | **One orchestrator, clean sessions** (owner: "every dispatched agent gets a clean context, orchestrated by the master"). This is already the design: the service is the orchestrator, and each step is a new Claude Code session on the owner's seat that gets only its step input over MCP. Two additions. First, a test that pins the step input's size per step kind as a token budget, with the kit text trimmed to what each step needs. Second, the `/factory` command for the owner's own Claude Code. It acts as the front desk: it turns a plain request into `factory request`, shows status top-down and relays approvals by handing over the one-tap link. It never accepts on the owner's behalf | n/a | G |
| AU-19 | **Visual by default, through portable skills** (owner, 2026-12-05: "more graphic: Mermaid and HTML to show what a feature would do, at every status"). A `visual` add-on pack of standard `SKILL.md` skills that also work in plain Claude Code, so they are swappable and not ad hoc: `visual:flow` (Mermaid flow or sequence diagram of the change), `visual:mock` (a self-contained HTML mock of the UI or behaviour), `visual:status` (the item's journey). Triage and spec steps attach the results to the item as artifacts. The issue comment embeds the Mermaid, which GitHub renders, including on the phone. The API serves `/v1/items/<key>/visuals` for the console. Safety: an agent-made page is untrusted. It is shown only in a sandboxed iframe with no scripts and no network (CSP `default-src 'none'`), and Mermaid is rendered by the console, not by the page. Switched on per app with `apps.<app>.skills` (AU-8). The console side (a board by status, with a visual per card) is filed as a factory request on `asf-gui`: the factory builds its own UI | Pack not attached | J (after D2) |
| AU-20 | **Interactive feature explainer** (owner, 2026-12-05: "like the AI by Hand model viewer: designed by AI for humans to verify the design/flow matches what's wanted; the expanded section is the explanation"). Skill `visual:explain`. The agent outputs data only (`explain.json`): nested blocks, flow arrows, a plain-words explanation per block, details for engineers, and refs to code lines. The service fills the code from the PR at its head, never from agent text. One trusted viewer, a self-contained HTML file: the diagram is on the left, a click expands a block in place, and the right panel shows the explanation and the highlighted code. Zoom and keyboard work, and it stacks on a phone. It is served by the API with a hash-pinned CSP, and also available as `factory explain-feature <key>`. At triage the explainer shows the planned design for sign-off. After the PR it shows the built design with code | `visual:explain` not attached | K |
| AU-13 | **Local mode proven on a real VM** (handoff §7.3): a smoke job that boots the Lima VM and runs one build step that writes a file | A `.github/` workflow: owner-merged | owner |

## 4. Safety lines

1. **Rules are human-merged code.** `autoAccept`, `reviewAgent` and `autoMerge` live in `.factory/policies/local.yaml`, an always-human path. A run cannot widen them.
2. **Who counts as the owner.** A tracker item counts as the owner's only when its author is the owner's GitHub login, checked by the forge on the poll. Agent-filed requests (CLI with `CLAUDECODE`, raised items) match a rule only if it names `owner-agent` or `raised`. The CLI marker is self-reported, so it is an honesty signal, not a gate. The gate is the rule's scope: app, routes and expiry.
3. **Never auto-accepted:** onboarding, `program`, private items, briefs with open questions, apps below level 2, cross-app items, expired rules, or any item from a non-owner author.
4. **Never auto-merged:** the always-human and never-auto-merge path classes, check-weakening flags, onboarding and program runs, PRs over `maxLines`, and PRs the review agent did not approve at the head commit.
5. **Comments are data.** Text from issue and PR comments reaches a run only as the follow-up request's body, after triage, never as instructions to the service. Only comments by the owner's login act.
6. **Public repos.** Status comments are fixed text plus links and the brief's title. The brief's body is posted only when `tracker.updates: detailed` is set. Private items are never commented on.
7. **Audit.** Every automatic accept or merge is recorded with the rule and its commit, and shown in `factory status <key>`, the digest and the PR's review brief.
8. **What a default install sees (review S-M5).** With no switch set, nothing runs, accepts or merges that did not before. The always-on changes are: (a) AU-6's check-weakening guard, kept on by decision because it only makes a merge stricter: a flag (or an unreadable diff) raises the tier to full review and refuses `agent-reviewed` auto-merge, and it never refuses a step, a publish or the owner's merge; (b) text: the core pack's kit and skill text (AU-14/18 "lead with the answer", AU-12's conflict line in `kit/fix.md`, AU-6's never-weaken rule added to build and fix steps) and AU-14's top-down CLI output (`--detail` and `ASF_DETAIL=1` give the full output); (c) served schemas that grew new optional fields and enum values, which a default install never fills (the list is in `core/e2e/src/x1-default-install.test.ts`'s header). The X-1 snapshot is re-recorded once for these.

## 5. Decisions (owner-requested 2026-12-04/05, proposed numbers)

| # | Decision |
|---|---|
| 86 | Standing accept rules in the control repo (AU-1), as specified in #20, plus accept from the tracker by the owner's login |
| 87 | Per-app trackers, status comments, comment follow-ups (AU-2); decision 84 (app label) accepted |
| 88 | Independent review agent on every run where `reviewAgent` is set (AU-4); fix budget split and hand-over (AU-3) |
| 89 | `agent-reviewed` auto-merge tier on the owner's own repos (decision 47 scope), never on client work without that client's written choice |
| 90 | Check-weakening guard (AU-6) and per-app toolchains (AU-7). AU-6 is always on, with no switch (review S-M5): a safety tightening that only raises the tier and refuses auto-merge, never a step, a publish or a person's merge |

**Owner calls.** The owner said on 2026-12-04: "when a call is the owner's, a Fable agent may decide it." Open calls from this build go to a Fable agent with the plan and the safety lines. Its answers are recorded as *decided by delegate*, and the owner can reverse them.

## 6. Done when

- On a fake forge, an owner-authored issue labelled `factory` on an app repo runs end to end with no CLI command: picked up, accepted by rule, built, reviewed by the agent, merged, and "Shipped" commented.
- An owner comment on the merged issue starts a follow-up that is auto-accepted.
- Every exclusion in §4 has a test.
- The default install is unchanged (the X-1 snapshot), apart from the always-on list in §4 line 8.
- The full suite and seat e2e are green, and CI is green on main.
