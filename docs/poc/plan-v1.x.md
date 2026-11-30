# v1.x Full design build plan

> **Status: v1 — 2026-11-30.** It extends the [v0.1 plan](plan.md) and the [v0.2](plan-v0.2.md) to [v0.8](plan-v0.8.md) plans, and rewrites none. It adds no design: sources are the [roadmap](../08-roadmap.md), [values](../values/README.md), [ADR-0003](../adr/0003-doors-not-a-harness.md), [context](../context/README.md), [security](../security/README.md), [shadowing](../shadowing/README.md), [new product](../new-product/README.md), [code health](../code-health/README.md), [model access](../model-access/README.md), [runtime](../runtime/README.md), [identity](../identity/README.md), [signals](../signals/README.md), [onboarding](../onboarding/README.md), [business](../business/README.md), [vision](../01-vision.md) §8 and decisions 7, 20, 24, 29, 30, 39, 40, 41, 52. Its own choices are marked *(ours)*; see §8.
>
> **Numbering.** v0.8 is under review, so this plan uses no global numbers. Invariants and scenarios carry a module prefix (`inv-ASK-1`, `E-ASK-a`). Each module has at most one forward-only migration, named by its merge date.
>
> **Build limit.** As before: no test touches a cloud account, a real chat workspace, a cluster or a model. Code is proven on fakes and contract suites; each module's live proof is a named spike or manual item.

## 1. The tension, and how this plan resolves it

The owner asked for the whole roadmap, built without stopping. Value 1 says: "We don't build for a client we have not met." The roadmap says v1.x items come "each on a named client need". These pull apart, and this plan does not pretend otherwise.

**The resolution: build is not install.** v1.x is not a rung. It is a set of independent modules. Each one:

1. **Sits behind a seam or an existing off switch.** No general feature-flag registry is added *(ours)*: that would itself be new surface. "Off" means absent: a pack not in the lock, an agent not listed, a trigger not merged in `Policy.apps.<app>.triggers`, a route not in the model map, an adapter not named in `DeployConfig`.
2. **Leaves the default install unchanged** (inv-X-1 to X-3, §3).
3. **Is switched on by a human-merged change** in the client's repo or deployment config, with the named need written in that pull request.
4. **Passes its own design's values check** (the roadmap's exit check) before it is offered.

**What stays honest.**
- Building ahead of a named client still fails value 1's wording. That needs one line in the decision log *(proposed, number for the owner)*: "v1.x modules are built ahead of a named need as off-by-default modules; the named use is the owner's request and ring 0."
- Unused code rots. Every built module must run on ring 0 or in a nightly contract suite, or it is not built (§7 lists the ones that cannot meet this).
- Five modules weaken a safety rule or need someone to operate a new server. For those the "named need" is not thrift, it is the design's own gate. §7 recommends holding them.

## 2. Modules, in order

Order is by value to the first clients (vision §8 step 2: Assessment, Rescue, Evolve and Operate on existing codebases, at most two pilots; then step 3 Build, step 4 Modernize, step 5 Line B), then by dependency. Size: **S** is 1 or 2 work packages, **M** 3 to 5, **L** 6 or more.

| # | Module | Serves | Off switch | Needs | Size | Build? |
|---|---|---|---|---|---|---|
| ACC | Accept screen and its link | Rescue founder with no CLI (value 7) | `DeployConfig.accept.url` absent | v0.8 | M | Yes |
| TRG | `schedule` and `alert` triggers; inbound webhooks | Operate; base for CUR, SEC, CMP | No trigger in `Policy.apps.*.triggers`; `DeployConfig.hooks` absent | v0.8 | M | Yes |
| CMP | `migrate` and cleanup campaigns | Evolve, Operate; step 4 Modernize | Skill not attached; no scan schedule | TRG for scans | M | Yes |
| ASK | `ask` | Everyone at a pilot (F-005) | `core:answer` agent absent | v0.8 | M | Yes |
| ORT | OpenRouter route | A pilot with a second model vendor (decision 41) | Route not in the model map | v0.7 | S | Yes |
| CHT | Chat door for a team: other users, channels, install flow | A pilot team that lives in Slack | `DeployConfig.chat` absent | ACC; ASK for chat `ask` | M | Yes |
| CUR | Curator (`core:context-review`) | Startup and SMB context upkeep | No `schedule` lane for it | TRG, ASK's quote check | M | Yes |
| MAP | Multi-app fields and cross-app items | A pilot with two coupled apps | Fields absent | v0.8 | M | Yes |
| SEC | Security pack: scheduled scan, script monitor | A pilot with a storefront | Pack not in the lock | TRG | M | Yes |
| NPR | `core:new-product` | Step 3, A1 Build | Skill not invoked | v0.3 Spec route | S | Yes |
| SHD | Shadowing (`core:shadow`) | A client naming one recurring task | Sheet block unfilled | NPR none; compliance sheet | M | Yes, script behind spikes |
| PRS | Presidio at intake | A regulated client (decision 20) | `DeployConfig.redactor` absent | v0.8 tracker door | S | Yes |
| TMS | Teams adapter | A client on Teams | — | CHT | M | **Hold** |
| CLD | Cloud model routes | A client's cloud contract | — | ORT | M each | **Hold** |
| K8S | `k8s` sandbox adapter, Helm, Line B | The first cluster client; step 5 | — | v0.6 | L | **Hold** |
| BAO | OpenBao leases | A password that must enter a sandbox | — | v0.8 registry | M | **Hold** |
| SPR | SPIRE run identity | A third party that must verify a run | — | K8S in practice | M | **Hold** |

## 3. Rules every module follows

- **Own package or own folder.** An optional adapter is a new workspace package. The service core never imports it: `wiring.ts` loads adapters by the name in `DeployConfig` through one loader, and `.dependency-cruiser.cjs` gains a rule that forbids any other import path.
- **Own Compose overlay.** A module that needs a process (Presidio) ships `deploy/compose.<module>.yaml`. The default `compose.yaml` does not change.
- **Contracts first.** Each module opens with one small pull request to `packages/api` and `packages/seams` that the owner merges, as in every earlier plan.
- **No new store.** A module that needs rows adds them to Postgres through its one migration. Tables are empty until the module is on.

| # | Invariant (all modules) | Test |
|---|---|---|
| X-1 | With no module configured, the action catalogue, Compose services, image dependency list and `validate` result equal v0.8's | Snapshot tests in `e2e/`; a module pull request that changes a snapshot fails |
| X-2 | The service core imports no optional package | The dependency-cruiser rule |
| X-3 | A pack or run cannot switch a module on: every switch lives in `DeployConfig`, human-merged Policy or always-human paths | Table: switch × writer; a pack that adds a trigger or route fails `validate` |
| X-4 | A module that is on and misconfigured fails closed and names itself | One start-up test per module |

## 4. Module cards

Paths are under `core/` unless they start with `packs/`, `kit/` or `deploy/`.

### ACC — Accept screen
- **Adds.** A page that shows the whole brief, its criteria and the credential names, in a forge-authenticated session. MCP and chat hand over with its link. A non-engineer accepts with no local setup.
- **Design.** Security 5, decision 24, agent-requests.
- **Seam, switch.** `DeployConfig.accept {url, oauthClient}`. Absent: v0.3's CLI hand-over stays.
- **Paths.** `packages/service/src/accept/{page,session,routes}.ts`; `AcceptHandover` in `api/actions.ts` gains `url?`.
- **Deltas.** `accept.doors` gains `web`. Server-rendered HTML, no script bundle, no client framework *(ours)*.
- **Invariants.** ACC-1: accept completes only in a forge session whose user holds the level; a chat click or MCP call alone starts nothing (v0.3's extended invariant 13, widened by one door). ACC-2: the page shows the snapshot that the run will start from. Tests: table door × session; a brief changed after render is refused.
- **Acceptance.** `E-ACC-a`: Slack request, link, accept on the page, merge.
- **Spike, manual.** ACC-S1: forge OAuth web flow on a private listener. The client registers the OAuth client.

### TRG — Clock, `alert` and inbound webhooks
- **Adds.** The `schedule` and `alert` triggers (onboarding level 3) and a signed inbound endpoint. Forge webhooks replace polling where a listener exists (runtime §3); polling stays the default.
- **Design.** Signals, runtime, agents, security (sensor hardening), cost (start class `alert`).
- **Seam, switch.** `Policy.apps.<app>.triggers`; `DeployConfig.hooks {listen, secrets[]}`. Absent: no listener is bound.
- **Paths.** `packages/service/src/triggers/{clock,alert,hooks,verify}.ts`; `spec/src/subset-table.ts` (`schedule`, `alert` refused → enforced).
- **Deltas.** `RUN_TRIGGERS` gains `schedule`, `alert`; events `alert.received`, `hook.rejected`. Migration: `schedules (app, lane, cron, last_fired_at)`, `alert_events (id, source, fields jsonb, received_at)`.
- **Invariants.** TRG-1: an alert payload is fixed-shape fields only (ID, hex, number, yes or no); anything else is rejected, not trimmed. TRG-2: a bad signature costs no run. TRG-3: scheduled work queues from 80% of the monthly cap; `alert` passes (v0.7's rule). TRG-4: an `alert` run has no work item and publishes nothing. Tests: fuzz on payload shape; `FakeForge` records zero writes.
- **Acceptance.** `E-TRG-a`: a fake clock fires one scheduled run. `E-TRG-b`: a signed alert starts one run; a forged one starts none.
- **Spike, manual.** TRG-S1: how a hosted CI runner reaches a service on a private address (v0.8 binds no public listener): the client's ingress for `/v1/hooks/*` only, or a relay the client owns. The roadmap's open question "is a home desktop a server" is answered here by the owner.

### CMP — `migrate` and campaigns
- **Adds.** The `migrate` skill (sample, tune, sweep) and the scan reference for `raise`. One accepted item yields many small approve-merge pull requests.
- **Design.** Code health §3, onboarding §8, decision 34.
- **Seam, switch.** No service code beyond one rule below. Off: no schedule for the scan; the skill is unattached.
- **Paths.** `packs/core/skills/migrate/**`, `packs/core/skills/raise/references/{finders,cleanup-rules}.md`; `packages/service/src/gates/sweep.ts`.
- **Deltas.** A run may open more than one pull request for one item only on a `migrate` step, each inside the lane's `maxOpenPRs`.
- **Invariants.** CMP-1: a campaign item is agent-raised, so no sweep pull request auto-merges (decision 4). CMP-2: a sweep never touches `.github/code-health/**`. CMP-3: each pull request stays in one `CODEOWNERS` area and under `approveMerge.maxLines`; over it, the service refuses to publish. Tests: table tier × origin; a hostile diff fixture.
- **Acceptance.** `E-CMP-a` on a fixture repo with dead code: scan, raise, accept, three pull requests, slots respected.
- **Spike, manual.** The Apache-2.0-only OpenRewrite check (owner, 2026-11-30) ships in `kit/ci/`. Pricing of campaigns is the owner's open question.

### ASK — `ask`
- **Adds.** One read-only action on every door: checked quotes from certified context, or "not found".
- **Design.** Context ("Asking"), invariants 1 to 3.
- **Seam, switch.** The `core:answer` agent. Remove it and the action answers `not-enabled`.
- **Paths.** `packages/service/src/ask/{mount,quotes,caps,handler}.ts`; `api/actions.ts`; `cli`, `mcp`, `slack` handlers; `packs/core/agents/answer.md`, `packs/core/skills/answer/**`.
- **Deltas.** Action `ask {question ≤ 1000}` → `AskReply {claims[{quote, path, commit, behind, overdue}], notFound}`. Migration: `ask_log (person, at, masked_question, paths[])`, expiring with text at 30 days.
- **Invariants.** ASK-1: the mount holds only `AGENTS.md` and `context/**` at the protected commit, from repos the asker can read, minus `dataBoundaries.deny`; never code. ASK-2: a claim whose quote the service does not find at `path@commit` is dropped. ASK-3: the mask covers reply, stored question and raised gap. ASK-4: 20 a day per person; the reply goes to the asker only. Tests: a tar of the mount; a fabricated quote; a canary email; forge down means refused.
- **Acceptance.** `E-ASK-a`: an answer with two checked quotes. `E-ASK-b`: a person without read access to an app gets nothing from it.
- **Spike.** ASK-S1: the forge call that answers "can this person read this repo" for a private repo, and its rate.

### ORT — OpenRouter route
- **Adds.** The second built-in route (owner's request, decision 41).
- **Design.** Model access, "Routes" and "OpenRouter rules".
- **Seam, switch.** `ModelRoute`; a `route: openrouter` line in the model map. The same key adapter with a second host profile.
- **Paths.** `packages/route-key/src/openrouter.ts`; `packages/proxy/src/rules/openrouter.ts`; `service/src/onboard/checks/openrouter.ts`; one sheet row in `kit/`.
- **Deltas.** `EffectiveModelMap.route` gains `openrouter`; `prices` per slug.
- **Invariants.** ORT-1: the proxy refuses `~`, `@preset/` and `openrouter/*` slugs, strips `X-OpenRouter-Cache` and any `provider` object, and binds the host to the messages path. ORT-2: a response whose provider or model differs from the map fails the call closed. ORT-3: 403 and 404 queue; nothing is retried elsewhere. ORT-4: onboarding refuses the route while either BYOK switch is off. Tests: `proxyContract` with a fake upstream; v0.7's canary and subscription-token tests rerun on this route.
- **Acceptance.** v0.7's cap scenarios pass on the fake upstream.
- **Spike.** Model access's own: the response names the provider; non-Anthropic models through the messages format.

### CHT — Chat door for a team
- **Adds.** People other than the owner, in channels as well as DMs, each a chat account linked to a forge login; an install flow in place of pasted tokens; chat `ask`; status words for external agents (decision 52).
- **Design.** ADR-0003, context "Asking" 1, decisions 24, 51, 52.
- **Seam, switch.** `DeployConfig.chat {kind: slack, install, workspace}`. v0.1's pinned DM stays the default.
- **Paths.** `packages/slack/src/{install,link,channels}.ts`; `service/src/people/chat-link.ts`; `service/src/external/status.ts`.
- **Deltas.** Migration: `chat_links (chat_user, opaque_id, linked_at)`. Action `status` gains an `external` view with status words only.
- **Invariants.** CHT-1: an unlinked account, another workspace or a guest starts nothing and reads nothing. CHT-2: a link is made only in a forge session (ACC's). CHT-3: no brief, question or code text is posted to a channel; replies with text go to the person. CHT-4: the external view holds five words and a key, never text or names, and a per-agent switch turns it off. Tests: table account × action; a post snapshot.
- **Acceptance.** `E-CHT-a`: two linked people and one stranger in one channel.
- **Manual.** The app is the client's own, created from `kit/slack/manifest.yaml`. We ship no centrally distributed app: operator-model rule 3, nothing of ours reaches two clients *(ours; owner call 3)*.

### CUR — Curator
- **Adds.** `core:context-review` on a `schedule` lane, `stale_after`, the per-path counts and the staleness script.
- **Design.** Context ("How context learns"), decision 40.
- **Seam, switch.** A `schedule` lane naming the skill, with `maxOpenPRs: 1`.
- **Paths.** `packages/service/src/context/{counts,stale}.ts`; `packs/core/skills/context-review/**`; `packs/core/scripts/staleness.sh`.
- **Deltas.** Step input gains `ContextCounts` (per path: merged, rejected, reverted, rounds, failed checks, commits behind, citations). Frontmatter `stale_after` accepted.
- **Invariants.** CUR-1 (context 4): the step input holds counts and paths only; no gap text, no other run's text, nothing from private items. CUR-2: one open curator pull request per repo; at most 20 changed lines; empty counts mean no proposal. CUR-3: a raise naming a context path is checked only by a service-found quote. Tests: a type test on the input; a canary in a gap; a 21-line diff refused.
- **Acceptance.** `E-CUR-a`: a file whose paths are gone gets a removal proposal that waits for a person.

### MAP — Multi-app
- **Adds.** `apps.*.{path, environment, readers}`, `areas[].apps`, `mergeTiers.autoMerge.apps`; a cross-app item with linked pull requests (expand, migrate, contract).
- **Design.** Onboarding §5 to §6, decision 21.
- **Seam, switch.** The fields themselves, moved from refused to enforced in `spec/src/subset-table.ts`.
- **Paths.** `packages/spec/src/**`; `service/src/{mounts,items/cross-app}.ts`; `packs/core/skills/plan/references/cross-app.md`.
- **Invariants.** MAP-1: a run reads its own app and apps that list it in `readers`; default none. MAP-2: a pack cannot widen `readers`. MAP-3: a cross-app item gets comments only and is completed by a person (decision 21). Tests: a tar of the mount; `validate` on a widening pack.
- **Acceptance.** `E-MAP-a`: one item, two repos, two pull requests, each under its own tier.

### SEC — Security pack
- **Adds.** A scheduled skill that raises private requests; the script-monitor sensor template and its `alert` triage skill; one service page; one digest line.
- **Design.** Security ("Proactive defence"), decision 39.
- **Seam, switch.** `packs/security` in the lock; the sensor is a workflow a person commits under `.github/script-monitor/`.
- **Paths.** `packs/security/{skills,agents}/**`; `kit/ci/script-monitor.{yml,mjs}`; `service/src/ops/pages.ts` (the page for a private raise from an `alert` run); `service/src/digest/alerts.ts`.
- **Invariants.** SEC-1: the run never receives script bytes or a CI artifact. SEC-2: a benign verdict closes and merges nothing; it is one digest count. SEC-3: a suspected-malicious verdict is one private raise and one page per key; no pull request before a person accepts; no removal is proposed for a `critical` script. SEC-4: only the sensor writes the baseline. Tests: `FakeForge` zero writes; a page dedupe test; the sensor on recorded fixtures with hostile file names.
- **Acceptance.** `E-SEC-a`: a hash change produces the sensor's pull request, an alert, one private raise and one page.
- **Manual.** The onboarding SRI and CSP audit; the 48-hour log-only start; the sheet line naming who watches the schedule.

### NPR — `core:new-product`
- **Adds.** The pitch interview, one stack reference, two checklists and the `HANDOVER.md` template. No service code.
- **Design.** New product; decisions 29, 30.
- **Paths.** `packs/core/skills/new-product/{SKILL.md,references/stack-nextjs.md,checklists/*.md,templates/HANDOVER.md}`.
- **Invariants.** None new. NPR-1 is a lint: `SKILL.md` names no framework or platform (decision 29). The existing rules are rerun on an empty app: no run before `Policy.apps`, no push under `.github/**`.
- **Acceptance.** `E-NPR-a` on a scaffolded fixture repo: onboard skips history; a skeleton spec opens a pull request.
- **Manual.** Accounts, the scaffold commit and go-live are people's steps. One real dry run by the owner on a throwaway product.

### SHD — Shadowing
- **Adds.** `core:shadow` with its fixed prep script, and one block on the compliance sheet.
- **Design.** Shadowing. Spec delta: none.
- **Paths.** `packs/core/skills/shadow/{SKILL.md,scripts/prep.sh}`; `kit/sheet/shadowing.md`.
- **Invariants.** SHD-1: the script stages every frame as withheld, scans all text with the secret scan and the mask before the session opens, and deletes unpicked frames. SHD-2: the raw file path never appears in a request, commit or step input. Tests: `bats` on a fixture recording with a canary in the captions.
- **Acceptance.** A text-only take yields a draft skill and an outcome check that passes on the recorded state and fails on an untouched one.
- **Spikes.** Local speech-to-text; local OCR over frames; loading a branch skill in a fresh session; whether the hidden-text check covers a `session` pull request. Until the first two pass, build the session and text paths only.
- **Manual.** Counsel's purpose-limit wording; the sheet block is off until filled.

### PRS — Presidio
- **Adds.** A redactor in front of triage, for regulated clients.
- **Design.** Signals (opt-in), decision 20.
- **Seam, switch.** A new one-method `Redactor` seam whose default is the built-in mask in `api/mask.ts`; `DeployConfig.redactor {kind: presidio, url}`.
- **Paths.** `packages/redactor-presidio/**`; `deploy/compose.presidio.yaml` (image by digest); `seams/src/contract/redactor.ts`.
- **Invariants.** PRS-1: the built-in mask always runs as well. PRS-2: Presidio down means triage queues; raw text never goes on. Tests: `redactorContract`; a stopped fake.
- **Spike.** Recall on a sample of real, consented tickets; the result goes on the sheet.

## 5. Build waves

Each module is its own small plan in the earlier shape: a contracts pull request the owner merges, parallel work packages with owned paths, then wiring and scenarios. Modules in one wave share no owned path, except `api/actions.ts` and `subset-table.ts`, which each wave's contracts agent edits once for all its modules.

| Wave | Modules | Why now | Agents |
|---|---|---|---|
| 1 | ACC, TRG, CMP (skill half), ASK, ORT | The first pilots: a founder who cannot use a CLI, Operate's scheduled work, cleanup of existing code, the knowledge bot, the owner's second route | One contracts agent, then five in parallel |
| 2 | CHT, CUR, SEC, CMP (scans), MAP | Each needs wave 1: the link session, the clock, the alert endpoint | Five in parallel |
| 3 | NPR, SHD, PRS | Step 3 (Build) and the first regulated or shadowed client | Three in parallel |
| Hold | TMS, CLD, K8S, BAO, SPR | §7 | None until the owner decides |

Rules:
- A wave closes when every module's scenarios and inv-X-1 to X-4 are green and ring 0 has used each module once.
- Spikes run before the module's contracts pull request. A failed spike narrows the module; it never widens the default.
- A module may be dropped from a wave without blocking the others. Only the arrows in §2's "Needs" column bind.

## 6. Exit check

1. Every module's acceptance and invariants are green in CI; the v0.1 to v0.8 scenarios still pass.
2. The default-install snapshots (inv-X-1) are unchanged since v0.8.
3. Each built module has been switched on in ring 0 by a merged pull request and used once, and can be switched off by reverting it.
4. Each design's values check is re-read against what was built, yes or no per test.
5. Decisions 29, 30, 39 and 40 are recorded as closed; the proposed decision of §1 is in the log.

## 7. Recommended holds (owner calls)

| Module | Why not now | What would start it |
|---|---|---|
| **TMS** Teams | A second chat SDK and identity model with no user. It cannot run on ring 0, so it would rot | A signed client on Teams. CHT's link and post rules are written door-neutral so it is an adapter then |
| **CLD** Cloud routes | "Which cloud" decides the auth and the cap (model access: "per adapter"). Building three guesses is building for a client we have not met | A client's cloud contract. One adapter, for that cloud |
| **K8S** and Line B | The largest module; no cluster to test on; vision step 5 needs Line A references and counsel on our role (K3); runtime says "when the first cluster client signs" | That signing. Until then keep `sandboxContract` adapter-neutral, which costs nothing |
| **BAO** OpenBao | It is the one exception to "the sandbox holds nothing" (identity), and identity forbids installing it "for a client with nobody to patch, back up and unseal" it. Decision 7 reopens only on a named need | A client whose tests need a shared database, and who operates a secret store |
| **SPR** SPIRE | The service starts every sandbox, so nothing needs attesting; no third party asks to verify a run | A platform team that requires it |

Also not planned, because their own designs defer them: the `data-context` pack, stack packs, vendor policy files (decision 45), customer reply drafts (decision 22), live previews (decision 17).

If the owner overrules a hold, the cheapest honest form is: the seam's contract suite plus one adapter proven against a local container (OpenBao in dev mode, `kind` for `k8s`), with the live proof left as a manual item and the module labelled "unproven" in `deploy/`.

## 8. Owner choices

| # | Call | Recommendation |
|---|---|---|
| 1 | Record the build-ahead exception in the decision log | Yes, one line; value 1 is otherwise failed without a record |
| 2 | Hold the five modules of §7 | Yes |
| 3 | Slack install: one distributed app, or a per-client app from a manifest | Per client. "OAuth install" then means the client's admin installs its own app |
| 4 | A general `modules:` flag list in `DeployConfig` | No. Absence is the switch; a flag list is surface with no named use |
| 5 | Wave 1 before the first pilot signs, or beside it | Beside it: ACC and TRG first, because a pilot's first week needs them |
| 6 | Inbound reachability for hooks (TRG-S1) | The client's ingress limited to `/v1/hooks/*`; polling stays the fallback |
| 7 | Shadowing media paths before the STT and OCR spikes pass | No. Session and text only |
| 8 | Campaign pricing; the purpose-limit term | Open in code health and shadowing; this plan does not answer them |
