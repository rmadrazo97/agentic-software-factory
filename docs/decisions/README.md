# Decision log

> 2026-11-29 · Closes [open-items.md](drafts/open-items.md), judged from two independent decisions: [decider 1](drafts/decider-1.md) (simplicity) and [decider 2](drafts/decider-2.md) (client reality). Rule: where they agree, adopt; where they differ, take the lighter option unless the other closes a real safety or sellability gap.

**Not decided here.** Business questions stay with the owner: launch order, team, IP, naming, discovery process, rates. The runtime items (D5 provider, DBOS, rent vs run) are closed in [docs/runtime/README.md](../runtime/README.md) by a separate review.

## Decisions

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 1 | ADR-0004 factory as code | Accepted as written. MCP pins, signing and deeper `extends` stay deferred. Pack allowlist default: official packs only | Four kinds, one reuse rule, three verbs is the thinnest set (F-009) | ADR-0004, factory-as-code spec, STATUS |
| 2 | Readiness levels | Keep the four levels. Level 3 also needs the CI credential check; one root `CODEOWNERS` line is enough | Fixed checks, no scoring engine (F-010) | onboarding §4 |
| 3 | History analysis default | Keep `aggregates` | Privacy-safe, no model, already the built-in default | none |
| 4 | Agent-raised fixes | Never auto-merge | One invariant replaces taint tracking and loop counters (F-012) | none |
| 5 | Solo triage | The founder, from day one. No 30-day timer | Caps and a weekly digest bound the load; a handover clock is a contract term | agent-requests Defaults |
| 6 | Forge access | Only in the service | The sandbox holds nothing to steal (F-013) | identity |
| 7 | Production credentials | None for runs in v1. Reopen only on a named client need | Deploy is CI; worst case is test data | identity |
| 8 | Forges | GitHub only in v1 | One adapter; other forges' token lifetimes are unverified (F-013) | identity |
| 9 | Solo secrets | Plain Compose secrets, on an encrypted disk with owner-only files | Nothing extra to operate; runs hold test credentials only | identity Defaults |
| 10 | D1 autonomy ladder | Governed. The ladder already exists: people levels × app readiness × merge tier. Moving up is a human-merged Policy change | Three existing controls cover it (F-005, F-006, F-010) | STATUS §3 |
| 11 | D3 harness | Adopt runners, build no harness | Already decided by ADR-0003 | STATUS §3 |
| 12 | D5 sandbox | Closed in the runtime design | Separate review | STATUS §3 (pointer) |
| 13 | D6 observability | Emit OpenTelemetry; **Langfuse is the default backend** (owner's decision, 2026-11-29; design in [telemetry](../telemetry/README.md)). A client may point the export at its own backend | ADR-0002 needs OTel; Postgres is the only state (F-011) | STATUS §3 |
| 14 | D7 control repo | One per client, or `.factory/` in a single repo. Shared core ships as pinned packs. No overlays | Packs with a lock are the one reuse mechanism (ADR-0004) | STATUS §3 |
| 15 | Ideas I-001 to I-034 | See the verdicts below | Most were already used by findings | ideas README and cards |

## Disagreements resolved

| # | Decider 1 | Decider 2 | Ruling | Why |
|---|---|---|---|---|
| 1 | No change to the allowlist | Default: our org and the client's org | Keep the existing default (official packs only), now stated in the spec | Lighter; the client adds its org in one Policy line |
| 2 | Add the root `CODEOWNERS` sentence | Add the CI credential check to level 3 | Both | Identity already requires the check before any autonomous lane, so the table had a safety gap; the sentence keeps a solo founder moving |
| 5 | Founder from day one | Us for 30 days, then the founder | Founder from day one | Lighter: no timer or second state. Any help we give is a contract term, not design |
| 9 | Plain Compose secrets | The same, plus disk encryption and owner-only files | Add the two conditions | Closes plaintext-at-rest for two words of setup; no new component |
| 13 | Also edit F-001 | Add a paragraph to the runtime doc | STATUS row only | Findings and runtime are outside this pass |
| I-001 | Keep candidate | Adopt | Keep candidate | F-007 says it "fits", but no design uses it yet |
| I-004 | Reject | Adopt | Adopted (modified) | F-008's three skills do this job; no separate layer is added |
| I-006 | Reject as duplicate | Adopt, merge cards | Rejected, merged into I-020 | One card for one mechanism |
| I-016 | Adopt | Keep candidate | Adopted (modified) | The defaults-per-size tables already exist; offer packaging stays with the owner |
| I-027 | Back to candidate | Adopt | Stays adopted (modified) | Already adopted in F-001 principle 6; no reason to reopen |

## Idea verdicts

| ID | Verdict | Reason |
|---|---|---|
| I-001 | candidate | Revisit with the eval set (F-007) |
| I-002 | rejected | Covered by I-029 |
| I-003 | adopted | Service enforces, skills explain |
| I-004 | adopted (modified) | F-008's skills; no separate layer |
| I-005 | rejected | Covered by I-021 |
| I-006 | rejected | Duplicate of I-020 |
| I-007 | adopted | Lanes map in `factory.yaml` |
| I-008 | adopted | Agent requests, identity |
| I-009 | adopted | The only human queue |
| I-010 | adopted | `maxOpenPRs` |
| I-011 | adopted | Merge tiers (F-006) |
| I-013 | adopted | ADR-0003 service |
| I-014 | candidate | Wait for the chat door |
| I-015 | rejected | Superseded by F-013 |
| I-016 | adopted (modified) | Defaults-per-size tables only |
| I-017 | adopted | `SKILL.md` (ADR-0004) |
| I-019 | adopted | Fixed checks (F-006) |
| I-020 | adopted (modified) | Practice only; fields deferred |
| I-021 | adopted | Reviewer brief |
| I-022 | adopted | `verify-<app>` skill |
| I-023 | adopted | Answers Q3 (F-007) |
| I-024 | adopted | Verify method (F-007) |
| I-029 | adopted | Triage skill (F-008) |
| I-030 | adopted | Interview skill (F-008) |
| I-031 | adopted | `SPEC.md` deltas (F-008) |
| I-032 | adopted | Accepting human's level sets the lane |
| I-033 | candidate | Needs deferred MCP pins |
| I-034 | adopted | Draft = open PR, certified = merged; "learn" closed in the context design (round 3, item 32) |

I-012, I-018 and I-025 to I-028 were already adopted and are unchanged.

**Bookkeeping beyond item 15:** I-035 to I-038 are marked adopted because the final onboarding design already uses them. I-039 stays a candidate: code-intelligence packs are deferred.

**Net effect:** no new kind, field, component or ladder. Removed: the 30-day triage timer. Added: one level 3 check that identity already required, one `CODEOWNERS` sentence, two host conditions for Solo secrets.

## Round 2

> 2026-11-29 · Closes [open-items-2.md](drafts/open-items-2.md), from [decider 1](drafts/decider-1-round2.md) and [decider 2](drafts/decider-2-round2.md). They agree on all seven; the same rule applies to the two nuances, noted below. Onboarding is outside this pass.

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 16 | Line A tenancy | One VM (or namespace set) per client, operated by us. No pooled tenancy in v1; reopen when per-client patching hurts, near 20 clients | The cloud's VM is the tenant boundary, so the Core needs no tenancy code and both lines run the same Compose file (F-011) [S-348] | ADR-0001, runtime, STATUS |
| 17 | Live previews | None in v1. Reviewers get run evidence on the pull request, plus the client's CI preview where one exists. Reopen `expose` on a named client need | No port is opened, so runtime invariant 2 has no exception [S-275] | ADR-0003, runtime |
| 18 | Solo host without KVM | Autonomous lanes need one always-on Linux host with KVM. Without it the run fails closed; `gvisor` only by a reviewed Policy, no nested Compose, the app's CI tests. A laptop stays the way to try it | One default and one floor instead of per-host exceptions (runtime invariants 4, 5) [S-259, S-273] | runtime |
| 19 | Default local microVM | `sbx`, if it passes spike 1. No E2B Embed spike first: it is the named fallback if `sbx` cannot be locked to the proxy or its terms change. Record the `sbx` licence terms before the first paid install. **Revised by the owner in Round 7 (L3): E2B Embed is the default; `sbx` is optional** | Free, nothing to operate [S-259]; five adapter verbs confine the lock-in (ADR-0002); E2B Embed's host needs are unread [S-253] | runtime |
| 20 | Signals redaction default | Keep the built-in pattern mask. Presidio stays opt-in | No component, field or setting; opt-in only would send raw emails to the model provider [S-332] (F-014) | signals (pointer only) |
| 21 | Cross-app items | Comments only; a person completes them. No per-item release state | The release step stays a stateless, client-owned CI job [S-322, S-323]; a wrong automatic "released" tells a customer something false [S-328] | signals (pointer only) |
| 22 | Customer reply drafts | None. The factory drafts and sends nothing to customers in v1. Reopen only on a named client need | Drafting needs a support-tool credential and customer text inside a run; signals invariant 2 excludes both [S-314]. The reply queue is the support tool's feature [S-328] | signals (pointer only) |

**Nuances.** Item 18: both deciders give the same Policy fallback; no difference. Item 19: decider 2's two conditions are taken (the default holds only if spike 1 passes; a licence check joins spike 1), because runtime invariant 9 already blocks shipping it unproven and the check is one line in an existing spike. Items 17 and 18: both deciders suggest an onboarding line (offer the client's CI preview; "host has KVM"). Not added here: the runtime health endpoint already reports KVM; the onboarding owner may add them.

**Net effect:** no new component, field, adapter, store or spike. Removed: multi-tenancy as a Core concern.

## Round 3 (values alignment)

> 2026-11-29 · Closes the open items of [values audit 2](../values/audit-2.md) that touch agent-requests, signals, security, telemetry, new-product, context and the ideas. Rule: the smallest edit that passes the [values](../values/README.md) test; the Tensions table decides a pull. Items 27 and 30 are **defaults the owner can veto**.

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 23 | Triage runs before accept | One wording: a non-member item starts no run **except triage** until a member accepts its brief. Triage is the only pre-accept reader, has no tools and outputs only a draft brief | The gate was always on acting, not on drafting; the rule holds if triage is fooled (value 5) | signals 1 and 2, agent-requests, security |
| 24 | Accept at the chat door | Every door offers accept; it completes in a forge-authenticated session on the accept screen. Chat hands over with a link. **Amended 2026-12-12 by 24a** ([Round 12](#round-12-decision-doors-gh-115-2026-12-12)): accept is a human owner decision with proof, made on the doors the owner turned on in `decisionDoors` | Doors vs safe: safe wins. Same action at every door (value 2), one stronger step | security 5, agent-requests |
| 25 | `unverified` raises | Admitted, counted, never pushed: one digest count with a link, no digest slot | Filters lose real findings [S-290], so they stay; a person is sent only checked evidence (value 8) | agent-requests |
| 26 | Evidence IDs | Run and trigger-event IDs resolve in the run log. No alert or scanner store; traces are never read back. A scanner finding counts only with a re-runnable command | The run log is the only store (value 4); the ingest key is send-only | agent-requests |
| 27 | Run-log retention and the audit record | Text expires after 30 days. Run and security-event rows (fixed fields, no text) are kept 12 months. **Owner may veto the 12** | An audit record that is gone in 30 days fails value 5: incidents are found late. Text-free rows carry no deletion duty once the ID-to-person row is dropped | telemetry, security, signals. Runtime's "30 days" now means text |
| 28 | Trace retention | Follows the backend: 30 days where the plan has the setting; elsewhere traces stay until the client deletes them. No delete job | "One number" was false on Hobby, Core and self-hosted [S-364]; traces hold no text | telemetry |
| 29 | `core:new-product` names Next.js and Render | Kept, as one replaceable reference file. The skill's instructions name no framework or platform | Seams vs thin: thin. One seam (the pitch's `stack` line), one reference built | new-product |
| 30 | Scaffold for a non-engineer founder | An engineer at the client, or one of us in the guided session. No local setup from step 4 on. **Owner may veto; price is a contract term** | Everyone builds vs safe: safe. No run works before `Policy.apps` exists | new-product |
| 31 | `sbx` is not open source | Values exception, below | Decision 19 | none |
| 32 | I-034 "learn" | Closed by the context design; the card is `adopted` | Corrections reach context only as reviewed changes | ideas README, I-034, context |
| 33 | Where "failed a test, kept because" lives | The table below (values, How to use 3) | One place | this file |

### Values exceptions

| Design | Test failed | Kept because | Ends when |
|---|---|---|---|
| Runtime: default microVM `sbx` (decision 19) | 4 Borrow (not open source), 9 Client owns (licence unrecorded) | Free, nothing to operate; five adapter verbs confine it (ADR-0002); E2B Embed is the named fallback | Spike 1 records the licence. If the client could not keep running it without us, the default changes. **Ended 2026-11-30:** the default is E2B Embed, Apache-2.0 (Round 7, L3) |
| New product: stack reference names vendors (item 29) | 3 Seams (a vendor named inside a skill) | Seams vs thin; the file is replaceable and the instructions name none | A second reference exists, or it becomes a pack |
| Operator model: a Line A host in our cloud account | 5 Safe (our account admin reaches the host without a grant), 9 Client owns | Some clients cannot or will not hold a cloud account. One project per client, client co-owner, dump in client-held storage, root sealed | The project is transferred to the client; at contract end at the latest |
| Delivery: Solo exit with one owner and a named backup | 9 Client owns (the "understands" half: one person holds the theory) | A solo founder cannot name two owners; the backup holds the break-glass login (operator model) and does one drill; with no active owner nothing auto-merges ([delivery](../delivery/README.md)) | A second person leads a change |
| Model access: personal mode for the owner's PoC (decision 47). The owner's unattended lanes run on the owner's own Claude Code subscription | 5 Safe (the stored login sits where agent commands run; the model host has no endpoint binding). Cost invariants 1 to 3 do not hold (no proxy count, no dollar cap). Provider terms: our sources read it as not allowed on Pro or Max and unclear on Team or Enterprise [S-478, S-479, S-471] | The owner's decision for their own account, 2026-11-30; the owner accepts the risk to it. Mitigations: the owner's own machine, repos and items only, one level-holder who is the only requester, loopback service; the owner's unmodified `claude` CLI, never the Agent SDK or a `setup-token`, and the factory never reads the login; a dedicated VM or OS user holding only that login; `--strict-mcp-config`; worktree `.claude/**` and `.mcp.json` must match the protected branch at start; narrow allowed tools; plan limits, `timeoutMinutes`, `maxTurns`, one run at a time and a daily run cap; runs still in the run log. Login containment is a PoC spike, not yet proven ([model access](../model-access/README.md)) | The PoC ends or the first client signs, whichever is first; at once if Anthropic answers no. Then the route changes to a key route and the owner signs out of the PoC VM |
| Security 5: chat cannot complete accept (item 24) | 2 Doors (one extra step in chat) | Doors vs safe: a chat click proves no identity. Proposed as a Tensions row; adding it needs an ADR | The chat door carries a forge-authenticated session. **Amended 2026-12-12 (decision 24a):** chat may complete accept, adjust and cancel once the owner turns `chat` on in `decisionDoors`, with proof of the owner's linked chat account, and only for items a person requested; agent-raised items still need the CLI or the console. With `chat` off (the default) the exception holds as written |

**Net effect:** no new component, kind, field or store. One retention number added (12 months for text-free audit rows). Left to other owners: the same triage wording in the factory-as-code spec and identity; "card-like numbers" in the spec's mask line; the four CI checks in identity and onboarding; "dumps are encrypted" and the two retention numbers in runtime.

## Round 4 (yellow items)

> 2026-11-30 · Records the five designs finalised from the yellow scope items, each from a draft and three reviews, and the wrap-up check of them against each other and the closed designs. No design decision changed here. Each row is a pointer; the design holds the rule.

| # | Item | Decision | Why | Design |
|---|---|---|---|---|
| 34 | Code health | One `code-health` job in the client's CI fails a change that is worse than its merge base; no stored baseline. Red means full review (`mergeTiers.*.require`) and, where a person sets it, a forge required status. Old debt is paid by cleanup campaigns that reuse `raise` and `migrate` | Prompts do not stop decay; limits live under `.github/**`, which no agent can merge. No spec delta, no service code | [code-health](../code-health/README.md) |
| 35 | Cost and routing | The service counts spend at the run's proxy, prices each call once and stores it on the run row. A hard cap per run; one monthly cap with the last fifth reserved for human-accepted work. Fixed tiers: no router, no fallback, no free model. Cost defines "per accepted change" | Count, store and stop sit outside the sandbox (value 5); count mode fails closed until telemetry spike 1 passes | [cost](../cost/README.md) |
| 36 | Heartbeat and handover | The heartbeat is at most eight numbers per app and lives only in delivery. Handover is four exit checks from month one, not a phase. Dump and image are client-held from week one. With no active owner of `.factory/**` nothing auto-merges | One home for weekly numbers; speed never shown without stability; an abrupt exit loses nothing (value 9) | [delivery](../delivery/README.md) |
| 37 | Compliance and legal | A kit, not service code: one sheet, two Common Paper cover pages, one licence-check CI template, one broker letter. A process warranty, never "cannot infringe". Dependency licence check on; snippet scan off. Security notices forward to the client and our backstop (no outside backstop since Round 7, T2). SOC 2 only on a named buyer's written request | Buyers get recorded facts and standard documents; retention is a pointer to decisions 27 and 28; nothing is used before counsel reads it | [compliance](../compliance/README.md) |
| 38 | Team and operator model | A Line A host lives in the client's cloud account by default. None of us merges `.factory/**` alone. Host access is a per-client, 30-minute grant. Two release rings; a person promotes. We acknowledge within two working days; no night promise | Nothing of ours reaches two clients; absence stops releases and the client can run without us | [operator-model](../operator-model/README.md) |

### Contradictions fixed in the wrap-up

| Where | Was | Now |
|---|---|---|
| Delivery, this file's exceptions table | "The emergency key" | The client's account-owner login, as operator model decided |
| Delivery | "Operator model 6" (no such item) | Operator model's drill; the drill there now also lists the dump |
| Delivery | Small counts "replace cost's five" | Cut: cost already defers to delivery's 10 |
| Delivery | Number 8 had no degraded reading | "Not measured" where no job runs, as code health says |
| Compliance | The Line A host is our sub-processor | Only under the our-account exception; by default it is the client's own vendor |
| Compliance | "12-month run rows" | A pointer to decision 27 |
| Cost | Solo key is "the client's account" | The holder is security's open question 1 |
| Operator model | The backstop's incident duty was only in compliance | One pointer |

**Follow-ups applied:** agents (replay cost columns); telemetry (cache token counts); factory-as-code (the model map under `.factory/**`; `.github/code-health/` and `.github/licence-policy.yml` covered by always-human `.github/**`); security (Compliance points to the design); new-product (licence check in the baseline checklist); runtime (dump retention).

**Values:** no new failed test. The two exceptions these designs need (our cloud account; Solo exit with one owner) are already in the table above.

## Round 5 (owner references)

> 2026-11-30 · Records two amendments made from references the owner supplied, and the model-access revision. Each row is a pointer; the design holds the rule. No new component, kind, manifest field or store.

| # | Item | Decision | Why | Design |
|---|---|---|---|---|
| 39 | Proactive defence: browser scripts [S-510 to S-516] | In the security add-on pack: a fixed sensor in the client's CI hashes third-party scripts and is the only writer of the baseline, under always-human `.github/script-monitor/`. An `alert` run reads fixed fields only, publishes nothing and may raise once. Benign is counted and never closes or merges. Suspected malicious is a private raise and a fourth service page; a person opens any change | A restrictive CSP is the control, the monitor the backstop; reviewers over-trust a model's "benign"; a wrong verdict must not stop checkout at night | [security](../security/README.md#proactive-defence-browser-scripts); page and digest line in [telemetry](../telemetry/README.md) |
| 40 | Knowledge factory [S-517 to S-522] | Chase's three kinds are named as our context taxonomy. One curator skill, `core:context-review`, makes small edits from certified files, code and service counts; it never reads another run's text, gap text or traces (decision 26). The in-PR lesson stays. One optional key, `stale_after`. A raise naming a context path is checked only by a service-found quote | Every context change stays human-merged; invariant 4 is unchanged; a full rewrite destroys a context [S-521] | [context](../context/README.md); evidence rule in [agent-requests](../agent-requests/README.md); role in [agents](../agents/README.md) |
| 41 | Model access, revised | Lanes run on a metered credential the client owns: Anthropic's API by default, OpenRouter selectable per factory at onboarding. `factory start <item> --agent …` opens a person's own logged-in agent on their own seat. Personal mode (route `seat`) is designed, off and not built, behind two gates: Anthropic's written confirmation and a spike | Provider terms read subscription lanes as not allowed or unclear; people keep their own tools (value 2) | [model-access](../model-access/README.md) |

**Contradictions fixed in the wrap-up:** agents (`sre` row: an `alert` run with no work item publishes nothing); context (the curator reads the disagreeing files itself, never the gap's text); operator model (the fourth page stops nothing and goes to code owners). Benign verdicts and "traces are never read back" needed no change.

## Round 6 (business)

> 2026-11-30 · Closes three scope items: Pricing, Demand and competitors, Evidence from small companies (F-027). The owner asked for them closed. The method is decided; every price and threshold stays a starting hypothesis that the pilots tune. Each row is a pointer; [business](../business/README.md) holds the rule. No design, component, kind or field changes.

| # | Item | Decision | Why | Design |
|---|---|---|---|---|
| 42 | Pricing model | A2 Evolve by review slot (one unit of `maxOpenPRs`); A4 Operate at a fixed monthly fee per app under care; a paid Readiness Assessment credited against month one; model spend on the client's own capped account, no markup, not on our invoice; month to month with a pause. Never tokens, hours, headcount, pull requests or outcomes nobody can verify | Review is the scarce unit (value 8) and the buyer can count it [S-524, S-525]; effort units ended in refunds [S-526]; token margin is 0 to 10% [S-528] | [business](../business/README.md) §1, §3 |
| 43 | Positioning against vendors | "Governed and run for you, across tools, sized to your reviewers": cross-vendor, client-owned, with an accountable person. "Governed pipeline" alone is retired. "Rescue, then operate" is the entry offer for non-technical founders, as a fixed-scope variant of the assessment | Vendors ship the parts for their own stacks; the operation is the gap [S-530 to S-532]. Founders already pay for cleanup of AI-built apps [S-536]; every claim must be checkable [S-535] | [business](../business/README.md) §1 |
| 44 | Task-class policy | Low-risk classes first (chores, docs, style, CI). Features and fixes stay in full review until the client's own data agrees; widening is the client's merged Policy. A change whose changed lines no test runs never reaches auto-merge. Only the client's own numbers are quoted | Class decides more than the agent [S-538]; public rates overstate private code [S-537, S-540]; weak tests hide failure [S-542] (values 5, 6) | [business](../business/README.md) §1 |
| 45 | Should `mergeTiers` generate vendors' policy files? | No, not in v1. `mergeTiers` stays the single source and fixed checks stay the gate. A vendor's approval product may run as one more client-owned required status; it never lowers a tier. Reopen on a named client need after H5 passes; then as an adapter, with no vendor name in a manifest | Values 3 and 1: no vendor format in the Core, no build for a client we have not met. Value 5: a vendor's approval can be a model's judgement [S-530, S-531] | No change to the [factory-as-code spec](../factory-as-code/README.md) |
| 46 | Pilot plan becomes the calibration plan | H1 to H5 each tune named numbers on a set date: H1 after 10 conversations or 6 weeks; H2 and H3 at weeks 12 and 24; H4 at day 30 and week 12; H5 after 4 weeks. A failure changes a number or narrows an offer, not decisions 42 to 45 | Numbers are ours until a client's data exists; week 24 governs ([value](../value/README.md)) | [business](../business/README.md) §4 |

**Pointers for other owners, no edit made:** vision §5 (A2 Evolve "features/fixes per month" becomes slots) and §6 (the "governed pipeline" row); a diff-coverage job template and onboarding gap line (code health, onboarding); a task-class label on work items (delivery); base-branch policy read and observe mode as a check of the spec [S-530]; F-027's status line.

**Owner questions closed:** units, rescue, positioning and commitment (were Pricing 11, 14, 15, 16); the model-account half of Contracts 1. Pricing 12 onward is renumbered below.

**Net effect:** no new component, kind, field, adapter or store.

## Round 7 (owner answers, 2026-11-30)

> 2026-11-30 · Records the owner's answers to the open questions, given interactively: [owner-answers-2026-11-30.md](owner-answers-2026-11-30.md). The draft they answer is [suggested-answers.md](suggested-answers.md); where the two differ, the owner's answer governs. IDs follow the answers file. Each row is the owner's decision; the design holds the rule. Prices and terms are starting points that the pilots tune ([business](../business/README.md) §4). Licence facts: S-558 to S-561.

**Contracts and accounts**

| # | Question | Owner's answer | Design it changes |
|---|---|---|---|
| C1 | Who contracts for the GitHub App and Langfuse | The client pays; it uses its own Langfuse and GitHub | [compliance](../compliance/README.md) (owner question closed); matches business P4 |
| C2 | A Line A host in our cloud account | No host in our cloud at launch | [operator-model](../operator-model/README.md): the exception is not offered at launch |
| C3 | Response terms | Acknowledge within 2 working days; 4 announced closure weeks a year; a 5% credit per late day, capped at 25%; no 24/7 | [operator-model](../operator-model/README.md), Response and absence |
| C4 | Exit checks | A contract term; each side pays its own people's time | [delivery](../delivery/README.md), Handover |
| C5 | Heartbeat as proof of value | Information only; the value verdict is the contract's test | [delivery](../delivery/README.md), The heartbeat; [value](../value/README.md) |
| C6 | Liability cap, higher IP cap | **Deferred:** "no need to solve this now in early stages" | None. Stays open ([compliance](../compliance/README.md)) |
| C7 | 12 months of text-free audit rows | Keep 12 months | None: decision 27 stands |

**Pricing and offers**

| # | Question | Owner's answer | Design it changes |
|---|---|---|---|
| P1 | Launch order | Accept vision §8 | [vision](../01-vision.md) §8, §11 |
| P2 | Retainer or priced apart | Cleanup campaigns, the monthly upgrade pilot and fixed operating work are priced apart, not inside the fee | [business](../business/README.md) §3, exclusion list |
| P3 | Guided scaffold session | $2,000, credited against the first month | [business](../business/README.md) §3; decision 30 stands |
| P4 | `data-context` pack | No price until a client asks | [business](../business/README.md) §3 |
| P5 | A1 Build wording | Fixed time, variable scope | [vision](../01-vision.md) §5 |
| P6 | Publish our cost per accepted change | Not yet | [business](../business/README.md) §3 |
| P7 | Names | **Later:** keep the placeholder until a trademark check | None. Stays open |
| P8 | The two value terms | "No better": the last month is credited and exit is free. "Cannot tell": a credit only if an agreed plain fact fails | [value](../value/README.md) §5 |
| P9 | Any per-unit price | No per-unit price | [business](../business/README.md) §1; [value](../value/README.md) |
| P10 | Which buyer first | Lead with tech-native small teams; one non-technical "rescue, then operate" client as a pilot | [business](../business/README.md) §5 |
| P11 | Price points and currency | USD. Assessment $2,000; rescue $5,000; Operate $1,500 per app a month; Evolve $3,500 a month plus $1,500 per extra review slot | [business](../business/README.md) §3 |
| P12 | Pilot terms | List price; the first three clients get 25% off for 12 weeks in return for data and a reference | [business](../business/README.md) §3 |
| P13 | Published prices | Publish the fixed prices (assessment, rescue) and "from" prices for monthly offers | [business](../business/README.md) §3 |
| P14 | Channel | Direct sales only; no marketplace listings | [business](../business/README.md) §3 |
| P15 | Pilot capacity | At most two pilots at once; one onboarding at a time | [business](../business/README.md) §3, §4 |
| P16 | Shadowed production line | Inside the retainer | [shadowing](../shadowing/README.md) |
| P17 | Client refuses the purpose-limit term | The client is served; shadowing is off for them | [shadowing](../shadowing/README.md), Purpose limit |

**Team**

| # | Question | Owner's answer | Design it changes |
|---|---|---|---|
| T1 | Solo at launch; first hire | Solo at launch. **First hire not decided** | [operator-model](../operator-model/README.md). The first hire stays open |
| T2 | The solo backstop | Solo, with no outside backstop | [operator-model](../operator-model/README.md): the absence path relies on pages that also go to the client and on client-held break-glass. [compliance](../compliance/README.md): notices forward to the client only |

**Licences**

| # | Question | Owner's answer | Design it changes |
|---|---|---|---|
| L1 | Core and pack licence | Core and packs proprietary; every client gets a perpetual licence to keep and run what it has | [compliance](../compliance/README.md), Contracts; [delivery](../delivery/README.md); [vision](../01-vision.md) §11 |
| L2 | Moderne-licensed OpenRewrite recipes | Apache-2.0 OpenRewrite recipes only; a CI check allows only Apache-2.0 modules; no Moderne-licensed recipes [S-560] | [code-health](../code-health/README.md) §5 |
| L3 | Default sandbox | E2B (Apache-2.0) becomes the default sandbox [S-561]; `sbx` is optional, only under the client's own Docker account after Docker confirms in writing [S-559]. **Revises decision 19** and ends its values exception (decision 31) | [runtime](../runtime/README.md), The base and spike 1 |
| L4 | Envoy | Keep Envoy; the identity spike must test the alpha `credential_injector` filter against a hostile sandbox before use [S-558] | [identity](../identity/README.md), The base and Follow-ups |

**Counsel** (the owner's interim positions; none is a legal conclusion)

| # | Topic | Owner's answer | Design it changes |
|---|---|---|---|
| K1 | Counsel and broker | Engage counsel and an insurance broker before the first paid install. With no written AI cover: general cap only, no IP cap, ask a second broker | [compliance](../compliance/README.md), Contracts |
| K2 | Processor, breach notices, GDPR | Act as a processor; sign the Common Paper DPA; forward provider breach notices to the client; no client already under GDPR until counsel answers | [compliance](../compliance/README.md), Personal data and Incidents |
| K3 | EU AI Act role | Configurer of others' models and agents, not a provider of an AI system; no high-risk uses; counsel confirms before Line B or the first EU client | [compliance](../compliance/README.md), the sheet |
| K4 | Sub-processor notice gap | State the gap on the sheet; on objection, pause that provider, then switch | [compliance](../compliance/README.md), Provider terms change |
| K4a | Resale; "own work" on a seat | **Skipped at this early stage.** Personal mode stays off and unbuilt; no resale, since the client owns every model account | None: decision 41 stands. Stays open. *Later the same day, [decision 47](#round-8-owner-decision-2026-11-30) enabled personal mode for the owner's PoC only* |
| K5 | Additional Terms, warranty, remedy, law | **Skipped at this early stage** | None. Stays open |
| K6 | Shadowing | Employees may be shadowed with written consent and the purpose-limit term, outside works-council countries; works-council countries still need the works council's written agreement | [shadowing](../shadowing/README.md) |

**Pointers for other owners, no edit made:** security's open question 1 (who contracts for the keys) is answered by C1 and decision 41; agents (the monthly upgrade pilot is priced apart, P2); new-product (the guided session's price, P3; A1 Build's wording, P5); model access (K4a skipped, gates unchanged; see decision 47 for the owner's PoC).

**Net effect:** no new component, kind, field, adapter or store. One default changed (the local microVM, decision 19). One role removed (the outside backstop). One CI check added to the code-health kit (Apache-2.0 OpenRewrite modules only).

## Round 8 (owner decision, 2026-11-30)

> 2026-11-30 · One decision, given by the owner after Round 7. It is the owner's decision for the owner's own account.

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 47 | Unattended lanes on the owner's subscription | The owner: "For unattended lanes, make it use the Claude Code subscription for the PoC." Personal mode (route `seat`) is **enabled for the owner's PoC only**: the owner's own machine, repos and work items; the owner is the only level-holder and requester; never client work, a team, a server or Line A. The runner adapter starts the owner's unmodified, logged-in `claude` CLI headless; never the Agent SDK, never a `setup-token`; the factory never reads, stores or forwards the login. The containment spike (the former gate 2) becomes a PoC task. It ends when the PoC ends or the first client signs. For every client, personal mode stays off behind both gates. **Revises decision 41 and K4a's "off and unbuilt" for the PoC only** | The owner's choice for their own account. Our sources still read it as not allowed on Pro or Max and unclear on Team or Enterprise [S-478, S-479, S-471], and it fails value 5: so it is a [values exception](#values-exceptions) with an end condition, not a pass. The written question to Anthropic (K4a) is recommended; sending it is the owner's choice | [model-access](../model-access/README.md), Personal mode; pointers in [runtime](../runtime/README.md), [cost](../cost/README.md), [security](../security/README.md) and [architecture](../architecture/README.md) |

**Net effect:** one PoC-only launch on the runner adapter; route `seat` used inside one scope. No new kind, field or store. One values exception added.

## Round 9 (attended lane, 2026-11-30)

> 2026-11-30 · From the owner's request: the framework must also serve engineers who actively develop and run many agent sessions in parallel, keeping that work on the factory's production lines. Research Q34, [F-029](../../research/findings/F-029-attended-lane.md).

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 48 | The attended lane | Lane C ("human hours") is renamed the **attended lane**; lanes A and B are the unattended lanes. A person's own `session` pull requests appear in their "Needs you"; the `session` lane's `maxOpenPRs` limits how many reach reviewers; handoff runs through the item branch in both directions with no lock; a launcher takeover check guards sandbox-written files. Spec delta none; no new service action, store, field or telemetry attribute. Cut: automatic CI fix-up (needs O1), state hook, new brief fields, service-side conflict check, `TRACEPARENT` | Practitioners settle near three parallel threads and review is the limit [S-565, S-571, S-566]; tools hand off through the branch [S-591, S-593]; reviews A, B and C | [attended lane](../attended-lane/README.md); one line in the [operating model](../03-operating-model.md); F-029 |

## Round 10 (owner answers, 2026-11-30)

> 2026-11-30 · The owner answered the open items from Phases 2 and 3 and the attended lane, one by one. C6, P7, T1, K4a and K5 stay deferred.

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 49 | A3 Reviewer for a client with no engineer | **The client reviews.** The founder is the code owner and approves; we stay at Build and are never the only approver of a run we started. The rescue pilot is unblocked | The owner's choice. A non-technical reviewer is weaker, so the fixed checks, merge tiers and the "never auto-merge" list carry the weight; the client may still invite a reviewer | [actors & journeys](../02-actors-and-journeys.md) |
| 50 | O1 Work items for lane B events that are not alerts | **The service opens the item** from fixed event fields (dependency update, CI failure, curator), with no free text, so there is nothing to accept. The same gates apply at the pull request | Review A's thinnest option; no prose means no injection path through the item | [operating model](../03-operating-model.md) |
| 51 | A1 Digest cadence at Startup | **Weekly digest, plus a daily "needs you" message** only on days something waits | Protects attention; matches Solo weekly and SMB daily | [actors & journeys](../02-actors-and-journeys.md) |
| 52 | A2 What an external agent reads | **Status on all items**: status words only (queued, accepted, in review, done, declined); never brief text, code or names | The owner's choice. It can reveal what the client is working on; the client can switch it off per agent | [actors & journeys](../02-actors-and-journeys.md) |
| 53 | B1 Price of the attended lane's cap | **Not priced in v1.** The `session` lane's `maxOpenPRs` is set at onboarding to the client's reviewers | It is the client's own engineers' work | [attended lane](../attended-lane/README.md) |
| 54 | B2 Which offers include the attended lane | **Every offer** in this first version and the PoC | It adds no machinery | [attended lane](../attended-lane/README.md) |

## Round 11 (owner answers on the build, 2026-12-01)

> 2026-12-01 · The owner answered the calls the v0.7 and v0.8 builds raised, one by one.

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 58 | S7 Model key injection before spike ID-1 | **Yes, the model key only.** The proxy adds the client's model key (Anthropic, OpenRouter) to model calls now; every other secret's injection stays off until ID-1 | Without it the key route cannot run; the sandbox never holds the key | [plan v0.7](../poc/plan-v0.7.md) |
| 59 | Budgets and pricing | **Record only in this first version.** Clients bring their own model keys; the factory records calls, tokens and dollars (dollars only where a price row is given) per run and month for traceability. Caps and the 80%/100% rules warn and report; they never stop work. The provider's spend limit is the hard stop | We do not resell tokens; the client pays the provider directly | [plan v0.7](../poc/plan-v0.7.md) |
| 60 | Default levels | **Read repository writers from GitHub.** With no `levels` policy: everyone Propose, repository writers Build | Matches the factory-as-code default without a manual list | [plan v0.8](../poc/plan-v0.8.md) |
| 61 | Replay baseline test command | **The locked pack's `detect` and `baseline` steps**, as onboarding step 2 ran them. No new config field | Nothing new to configure | [plan v0.8](../poc/plan-v0.8.md) |
| 62 | OP-1 Operator access | **Cloud-managed pass only.** A 30-minute per-client grant through the cloud's own tool; install adds no OS user or key; the cloud audit log and the digest record it | No standing access on client hosts | [plan v0.8](../poc/plan-v0.8.md) |
| 63 | OP-2 Who records an offered release | **The service reads the update bot's open pull request** through the forge and records the date | Nothing to run on the host | [plan v0.8](../poc/plan-v0.8.md) |
| 64 | Team chat: failed runs for outsiders | **Show a safe outcome**: the word `failed` plus a fixed reason category (for example "checks did not pass", "over limit"), never logs, paths, code or names | Informs without leaking internals | [plan v1.x](../poc/plan-v1.x.md) |
| 65 | Team chat: channel history | **Optional, set in the factory's code definition** (`chat.history: true`); off by default, so the bot works through `/factory` in DMs. The Slack admin creates the Socket Mode token by hand at install | The client chooses the data the bot may read | [plan v1.x](../poc/plan-v1.x.md) |
| 66 | Decision 55, PoC runner | **Accepted.** PoC runs use a dedicated Lima VM on the owner's machine holding only the owner's `claude` login and run folders; egress open; inside decision 47's scope only | Unblocks ring 0 on the owner's own repos | [plan](../poc/plan.md) |
| 67 | Cloud for the v0.8 dry run | **The first pilot's cloud**, once a likely pilot is known | Build for one cloud, the one that matters | [plan v0.8](../poc/plan-v0.8.md) |
| 68 | Auto-merge | **On for low-risk tiers only.** A real switch, off by default, enabled by a human-merged config pull request; every merge blocker still applies; higher tiers stay report-only | The owner wants merges without a click where the risk is lowest | [plan v0.5](../poc/plan-v0.5.md), [plan v0.8](../poc/plan-v0.8.md) |
| 69 | Route for the PoC | **Stay on the Claude subscription (seat route) for the PoC** until there is a product to ship, then move to pay-as-you-go API usage. V7-11 (seat-route removal) waits until then. Decision 47 still holds: the seat route is for the owner's own work only, never client work; client installs use the client's own key | Cost and speed while building; API keys when it ships | [plan v0.7](../poc/plan-v0.7.md) |
| 70 | v1.x holds | **Hold all five** (Teams, cloud model routes, Kubernetes and Line B, OpenBao, SPIRE) until a named client need; seams stay adapter-neutral | No user to test against | [plan v1.x](../poc/plan-v1.x.md) |
| 71 | Slack app for client teams | **Per-client app** from our manifest; the client's admin creates and installs it; their tokens never reach us | Client keeps control of its workspace | [plan v1.x](../poc/plan-v1.x.md) |
| 72 | Inbound webhooks | **The client's ingress exposes only `/v1/hooks/*`**; polling stays the fallback when it is not set | Smallest exposed surface | [plan v1.x](../poc/plan-v1.x.md) |
| 73 | Team chat history scope | With `chat.history: true` and no channel list, **the bot reads every channel it is in**; a list narrows it | The client invites the bot to the channels it wants read | [plan v1.x](../poc/plan-v1.x.md) |
| 74 | Security in the first version | **Agentic defence ships in the first version (v0.8):** a security fast lane, a daily dependency watch against public advisories (OSV, GitHub), the `alert` trigger and the security pack brought forward from v1.x, and an optional production log watch. Log watch is **per app and off by default**: the client's own monitoring sends fixed-field alerts to `/v1/hooks/*`; an agent triages and raises privately; a person is paged; the agent never reads raw logs. The thesis goes into the vision and white paper | Owner's thesis: only agentic development can patch at the speed of agentic attacks (Q28, S-344). It is a PoC, so log watch stays simple and app-specific | [security](../security/README.md), [plan v0.8](../poc/plan-v0.8.md) |
| 75 | Auto-merge and required reviews | **Per-repo opt-out.** A client may relax required reviews on a repository they choose; onboarding records it and the digest shows it. Low-risk auto-merge (decision 68) works only on those repositories; every other repository keeps one approval plus code-owner review, and decision 49 holds there | GitHub blocks unapproved merges on protected repos; the client decides where speed beats a click | [plan v0.8](../poc/plan-v0.8.md) |
| 76 | Dependency-watch fixes and auto-merge | **Low-risk watch fixes may auto-merge** on repositories the client marked review-optional (decision 75). The cooldown exception still allows only the advisory's named fixed version, never simply the newest release; a malware advisory's fix never installs the flagged package | Speed where the client chose it, without trusting an attacker-set release | [plan v0.8 security](../poc/plan-v0.8-security.md) |
| 77 | Log-watch monitoring tools | **No tool chosen.** Log watch stays a generic fixed-field alert input; connectors for specific tools are built on demand per client | It depends on each client's product | [plan v0.8 security](../poc/plan-v0.8-security.md) |
| 78 | Alert and watch limits | **Keep the plan's limits** (2 alerts per rule-hour, 6 per hour, 24 per day; 3 watch-fix runs per app-day; 7-day ledger; 10 rules per app), each a config value | Flood protection against spoofed or misfiring alerts, not pricing | [plan v0.8 security](../poc/plan-v0.8-security.md) |
| 79 | Where the PoC runs | **Locally first** (the owner's machine: Lima VM, local Postgres, seat route per decision 69); cloud installs come after the first local tests. Decision 67's cloud dry run waits until then. Onboarding gets a local getting-started guide and agent-assisted setup | Faster, simpler first tests | [owner runbook](../poc/owner-runbook.md), [getting started](../getting-started/README.md) |
| 80 | Local mode for the latest version | **`deploy.mode: local`**: the Lima VM sandbox (decision 66, open egress), the seat route (decision 69), the owner's own repos only, GitHub Issues on the owner's repo as the tracker. The service refuses local mode for anything marked client work, and health and the digest show "local mode". E2B stays the default for cloud installs | Test every feature on the owner's Mac now (decision 79) | [getting started](../getting-started/README.md) |
| 81 | Dependency-file blocker vs watch fixes | **Exempt watch fixes only.** A watch fix that changes only the advisory's package to its named fixed version, and passes the post-install lockfile check, may auto-merge (low-risk tier, review-optional repo). Every other dependency change stays blocked | Makes decision 76 real without widening other changes | [plan v0.8 security](../poc/plan-v0.8-security.md) |
| 82 | Service access to package registries | **Read-only metadata lookups** from the public npm and PyPI registries only (publish times for the 7-day check); no installs, no other hosts; an unknown publish time fails closed | Enforces the cooldown outside the agent's reach | [plan v0.8 security](../poc/plan-v0.8-security.md) |

## Round 12 (decision doors, GH-115, 2026-12-12)

> 2026-12-12 · From the owner's request GH-115: accept, adjust, cancel and answer from more doors than the CLI. This entry amends decision 24 and the Tensions row "Security 5: chat cannot complete accept". The setting ships first and changes no behaviour; each door is wired by its own later change ([specs/GH-115](../../specs/GH-115/1-decision-doors-setting.md)).

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 24a | Who accepts, and on which doors (amends 24) | **Accept is a human owner decision with proof, made on the doors the owner turned on in `decisionDoors`.** The setting is `spec.decisionDoors` in the control repo's local policy (`.factory/policies/local.yaml`, the always-human path no run can widen): distinct names from `cli`, `console`, `mcp` and `chat`; absent, `cli` and `console`. The CLI is always one of them: a value without `cli`, with an unknown name, a duplicate or none is refused, and the service keeps the doors of the last applied config. Proof per door: the CLI as today; the console needs a GitHub sign-in no older than 8 hours; MCP needs the owner's OAuth session; chat needs the owner's linked chat account. Over MCP and chat only items a person requested can be decided: with `mcp` on, an agent in the owner's MCP client can decide items a person requested, and agent-raised items still need the CLI or the console. The same holds for chat. The rule covers accept, adjust and cancel only; kill, close, pause and resume stay on MCP and chat as today. Every decision is audited with its door | The owner decides where the owner decides, in code a person merges. Proof stays per door, and an agent cannot accept what an agent raised (value 5) | security 5, ADR-0003, plan v1.x ACC |

## Round 13 (reviews from the console and Security & access, 2026-12-21 and 2026-12-22)

> 2026-12-21 · The owner said yes to Approve and Request changes on the console's Inbox card as the person's own GitHub review (96). 2026-12-22 · The owner accepted the six defaults the build asked about (97 to 102, the SA/RV spec's D1 to D6; not the remote MCP door's D1 in `context/security.md`). Built by H-1 (#301), H-2 (#325), SA-1 to SA-7 (#313, #303, #319, #312, #324, #327, #329), RV-1 to RV-8 (#322, #326, #302, #332, #331, #334, #335, #336) and console #118, #120, #122, #123. Sign-in item 11 (#282) is what merges. This entry supersedes [PRD §5.3](../console-v2/operate-from-console-prd.md#53-what-a-review-does-default).

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 96 | Approve and Request changes from the console | **A real GitHub review by the signed-in person**, sent with a one-use token of a third GitHub App, the **review App** (`pull_requests: write` and nothing else, no webhook, expiring user tokens, device flow off). Console door only, never MCP, CLI or chat; bound only when the host file has `reviewApp`; local console only in v1. The service checks the door, `decisionDoors`, the person, the nonce (key, door, person, head), that the run is in review, the live role (switch off: the configured owner only), self-review (switch on: the person who asked approves only as an admin), the head, and that the review token names the same person; then it submits with `commit_id` set to that head and writes `review.submitted`. **It merges nothing and starts no fix:** the review poller counts the review as one made on github.com (item 11). The console keeps the token usable for at most 10 minutes and tries to revoke it after the action (one retry; a failure is logged). No `item_reviews` table, no levels, no "recorded, does not merge" class | People review where they already work, and GitHub stays the one record of who approved. The nonce and head binding guard the console action; they are not a merge boundary, because a person with `write` can already approve on github.com | `core/packages/service/src/review/submit.ts`, `core/packages/api/src/review-actions.ts`, `asf-gui/server/review-web.ts`, [runbook §5.10](../../core/README.md#510-reviews-from-the-console-the-review-app), `context/security.md` |
| 97 | D1: the `review.submitted` event moves X-1 | **Yes.** RV-2 (#326) re-recorded `status.output` for the one new event name; RV-7 writes it one release later | Answers are strict-parsed against the build's own schema, so the name ships before anything writes it | `core/packages/api/src/events.ts` |
| 98 | D2: a note that looks like it holds a secret | **Refuse it** (`note-secret`); it is not sent. A departure from PRD §5.1 ("masked") | The review carries the person's name, so the factory does not alter their words | `core/packages/service/src/review/submit.ts` |
| 99 | D3: role-gate refusals in the run log | **Yes.** With `access.fromGitHub` on, a role refusal is a `decision.refused` row, naming the person only when the factory already holds an opaque ID for them (SA-7, #329) | Without it the Security & access screen shows only the owner's refusals | `core/packages/service/src/intake/decision-role.ts` |
| 100 | D4: the review App, private or public | **Private until a second account has authorised it.** Whether another account can authorise a private App of a personal account is untested. If it cannot, `factory setup review --public --replace`. Public is acceptable then: a token needs the client secret to be minted and works only where the App is installed | The smallest reach until the test says otherwise | `core/packages/cli/src/commands/setup-review.ts` |
| 101 | D5: who sees the people list | **`read` on the app's repo**, filtered to the apps the reader holds a role on. GitHub itself shows a repo's collaborators only to people with push access; on a personal-account repo every collaborator is `write`, so today there is no difference | The owner's choice, stated so it is not an accident | `core/packages/service/src/access-view/` |
| 102 | D6: a collaborator's approval and the ruleset | **GitHub's rules decide, and the factory is never looser.** With `access.fromGitHub` on, an approval counts only if the ruleset would, and never fewer than one, on the head only; a standing request for changes holds every merge. A collaborator's approval, from the console or github.com, merges an item they did not ask for on a repo whose ruleset asks for no code-owner review (the factory repo today). That includes items nobody asked for (an event item or one with no requester): owner-only holds for the console's button, not for an approval made on github.com, and no self-review guard applies to them. Only onboarding items are never merged. Where a ruleset asks for code-owner review, each changed file that CODEOWNERS gives an owner needs an approval by one of its owners; an owner resolves only as the configured owner's `@login` or a team of the repo's organisation, so a file owned by any other `@login` never merges. The factory never edits a ruleset or CODEOWNERS | One source of truth for who may merge; the owner tightens it on GitHub, per repo, before the switch goes on | `core/packages/service/src/review/approvals.ts`, `context/security.md` |
| 103 | Who approves a plan | **GitHub's `triage` role on the app's repo.** With `access.fromGitHub` on, `accept` and `adjust` need `triage`, not `write`, and a run keeps going while the person who asked holds it. An approval still needs `write` (decision 102), and a plan that someone without `write` accepted or adjusted is never auto-merged, in any mode: a person with `write` merges it. The run is prioritised as any plan a person accepted. Personal-account repos have no `triage`, so this needs an organisation | A designer or product manager can approve what gets built with no right to push, and GitHub stays the only access list | `core/packages/api/src/roles.ts`, `core/packages/service/src/run/level.ts`, `core/packages/service/src/review/approvals.ts` (`planWriters`) |

## Proposed (PoC plan, pending the owner)

> 2026-11-30 · From the [PoC plan](../poc/plan.md) §17. Proposed, not decided: the owner accepts or changes them. The build proceeds on them; nothing runs on a real machine until the owner accepts 55.

| # | Item | Proposal |
|---|---|---|
| 55 | PoC runner isolation and egress | **Accepted as decision 66.** Inside decision 47's scope only: runs use a dedicated Lima VM on the owner's machine that holds only the `claude` login and run folders; egress is open; the service, Postgres and the GitHub App key stay outside. Sets aside runtime invariants 1, 2, 4 and 9 and security invariant 4 for the owner's own repos; recorded on each run row. No OS-user mode. Ends with decision 47, or when the E2B adapter passes conformance (v0.6). A values exception |
| 56 | Items in the service table | Until the tracker door, work items live in the service's Postgres. Fails value 9; ends at the launch-ready rung (v0.8) |
| 57 | Doors differ in the PoC | The CLI holds every action. The MCP door holds `get_step_input` only, with a token in place of OAuth. The Slack door (owner request) holds `request`, `status`, `needsYou`, `pause`, `resume` and `kill`, for one workspace and one user pinned in local config; it lacks `retry` and hands accept over to the CLI (decision 24). Fails value 2; ends at v0.3, when one catalogue serves all three doors. Since 2026-12-12 the doors that may decide are the owner's `decisionDoors` setting (decision 24a) |

## Open for the owner

Business only. No design waits on these. The owner answered this list on 2026-11-30: see [Round 7](#round-7-owner-answers-2026-11-30), the [answers file](owner-answers-2026-11-30.md) and the draft they answer, [suggested-answers.md](suggested-answers.md). IDs follow those files.

**Still open**

| # | Question | Status |
|---|---|---|
| C6 | The liability cap, and whether to offer a higher IP cap at all (compliance) | Deferred at this early stage |
| P7 | Names for the framework and the offers (vision §11) | Later, after a trademark check; placeholders stay |
| T1 | First hire: when, and factory engineer or engagement lead (vision §11; operator model) | Undecided. Solo at launch is decided |
| K4a | Whether passing model usage through to a client counts as "resale" under provider terms; a written answer from Anthropic on a person's "own work" on a seat, including personal mode ([model access](../model-access/README.md)) | Resale: skipped at this early stage. The written question to Anthropic: **recommended, the owner's choice**. Personal mode is on for the owner's PoC only (decision 47) and stays off for every client until Anthropic answers |
| K5 | Wording of the Additional Terms, the process warranty and the remedy; governing law and non-US jurisdictions (compliance) | Skipped at this early stage |

**Answered** (Round 7)
- **Contracts and accounts:** C1 to C5 and C7.
- **Pricing and offers:** P1 to P6 and P8 to P17.
- **Team:** T1 (solo at launch) and T2.
- **Licences:** L1 to L4.
- **Counsel:** K1 to K4 and K6, as interim positions that counsel still confirms (K1).
