# Security and Isolation

> Final design, 2026-11-29, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Research: Q17, Q28, Q5, Q18, Q7 (S-333 to S-362, with S-305). Builds on [identity](../identity/README.md), [runtime](../runtime/README.md), [agent requests](../agent-requests/README.md), [signals](../signals/README.md), [onboarding](../onboarding/README.md) and the [factory-as-code spec](../factory-as-code/README.md). It points to their invariants and does not repeat them. Claims from S-356 to S-362 are *(unverified)* summarised reads.

> Amended 2026-11-30 with [Proactive defence: browser scripts](#proactive-defence-browser-scripts), from [draft](drafts/proactive-v0.md) and reviews proactive-A, B, C. Research: S-510 to S-516 (S-513, S-515 and S-516 are partial reads, *(unverified)*).

> Amended 2026-12-01 with [Agentic defence](#agentic-defence), for decision 74. Research: Q28, S-344 (partial read), S-351, S-286, S-287.

## Summary
Assume every agent will be fooled and every kernel, browser and runtime has an unpatched bug: flaws are found faster than they are patched [S-343, S-344], and plain containers do not contain untrusted code [S-333, S-342]. Defence is therefore **architectural, not detection** [S-338, S-337]: a compromised run holds nothing worth stealing, reaches only what it was given, and leaves nothing a later run trusts. Identity and runtime deliver most of this. This document is the **blast-radius index** and closes the gaps: memory and caches, files that agents load, the service itself, client CI, and us. New surface: no component, no manifest field, eight invariants, one built-in never-auto-merge list, four CI checks, one event list. The proactive-defence amendment adds one service page and one digest line; no component, field, event, invariant or path rule.

## Service vs skill
**The service enforces** (ADR-0003) the invariants below and emits the security events. **Skills decide** nothing here. **People** review what agents will read later, register tools and credentials, pull the kill switch and patch hosts.

## Blast radius
**If one run is compromised**

| It tries to | What stops it | Owner |
|---|---|---|
| Steal credentials | The sandbox holds none; the proxy injects per endpoint; test class only | Identity 2, 3, 5 |
| Send code or data out | The proxy is the only route, fixed at start; `open` is refused with private code; mirrors are read-only. **Residual:** allowed hosts and client CI | Identity 4, 7; here 4 |
| Escape to the host | One microVM per run, destroyed at the end; no host socket or mount | Runtime 3 to 5 |
| Reach another run, the service or Postgres | Unreachable from a sandbox; runs never call each other | Runtime, egress contract |
| Reach another client | Nothing is shared between clients | Isolation, below |
| Push or merge bad code | No forge credential; merge tiers; always-human paths; never-auto-merge paths | Identity 6; here 3 |
| Poison future runs | No memory outside git; caches come from the protected branch | Here 1 |
| Fool the next run or a person | Its text is data; runs start from the brief stored at accept | Signals 1, 2; here 2, 5 |
| Flood the factory | Raise caps; human accept | Agent requests |

**Beyond one run**

| What | Why it matters | Limit | Residual |
|---|---|---|---|
| The service (control plane) | Holds the App key, the model key and the root-equivalent runtime channel; parses sandbox output and webhooks | Invariant 2; webhooks are signature-checked; sandboxes cannot reach it. Outer wall: the forge's branch protection, which the App cannot change (identity: no admin, no `workflows`, pushes only to `factory/**`) | It can read mounted repos and merge whatever protection lets the App merge. So auto-merge is off by default |
| Postgres | Briefs and the run log; no secret values | Only the service reaches it; dumps are encrypted; text expires after 30 days, and of an accepted undo only what it takes back stays (request keys, commits and a date) ([telemetry](../telemetry/README.md), Retention) | Masked text of briefs |
| A run's proxy | Holds the model key and that run's test credentials | Outside the sandbox; one per run; stopped with it | The model key |
| Model key | Spend; client code goes to the provider | One key per client; a spend cap set at the provider; rotated after a factory-level kill | Spend up to the cap |
| Client CI | Runs agent-written code outside the proxy | The level 3 check, extended below | Code on a factory branch can leave through CI |
| Us: packs, service image, operators | One mistake reaches every client | Per-client keys; updates are pinned pull requests the client merges; operator access is time-limited and logged | A patient attacker in our build |
| A tired reviewer | Review is the only wall for memory [S-334, S-339] | Invariant 3; review budget (`maxOpenPRs`) | At Solo, requester, reviewer and operator are one person |
| Telemetry backend | Receives security events | Events carry names and decisions only | — |
| A vendor's browser script | Runs in every visitor's browser and can turn hostile with no change to the client's code [S-512] | The client's CSP and SRI; the script monitor as backstop (Proactive defence) | Visitors stay exposed until a person acts and the deploy finishes; a cloaked script is not seen |

## Rule of Two
A **review test** for new lanes, tools and policies, not a service invariant: the service cannot tell what "untrusted input" is [S-336]. What is true of our runs:

- An implementing run has untrusted text (A), private code (B), and state change or egress (C). C is **narrowed and fixed in advance**, not cut: the service writes only to the run's branch and pull request; egress is the model, read-only mirrors and `allowHosts` (identity, Lethal trifecta).
- Triage is the only reader of raw text before accept; it has no tools and outputs only a draft brief (signals 1, 2).
- Only `egress: open` opens C fully; invariant 4 refuses it with private code. No A/B/C tags.
- A script-monitor `alert` run has no A: it gets fixed event fields and never the script's bytes (Proactive defence). Its only state change is one `raise`.

## Memory, caches and resume
- **No shared memory store outside git.** Learnings, context and skills change only by pull request (onboarding §7); a vector store or "lessons" table would break invariant 1.
- **Caches** (sandbox images, generated context) are built by the service from protected-branch commits, keyed by app and commit. A run that changes its `devcontainer.json` builds an image for itself only.
- **Resume inputs** (branch, CI output, pull-request comments) are untrusted. Rights come from Policy at each start.
- **Briefs.** The accept screen shows the whole brief: fixed fields, capped length. Every door offers accept, and it completes in a forge-authenticated session on the accept screen: chat hands over with a link, and a chat click alone is not enough (doors vs safe: safe wins, [decision 24](../decisions/README.md)). The run starts from the snapshot stored at accept.

## Files that agents load
Review tires [S-334], so two fixed rules carry the load:

- **Never-auto-merge paths**, one built-in list: agent instruction and skill files (`AGENTS.md`, `CLAUDE.md`, `context/**`, skill folders), harness and MCP config, sandbox definitions (`devcontainer.json`, Dockerfiles, Compose files) and package-manager config. Dependency manifests and lockfiles auto-merge only on the `dependency-update` and `security-update` triggers, so a person sees every dependency an agent adds on its own (slopsquatting [S-350]).
- **Hidden text.** The service refuses to publish added lines in instruction and skill files that hold invisible or bidirectional Unicode or HTML comments [S-353].

The digest labels such pull requests "changes what agents read"; there is no forced separate pull request, because documentation moves with code. The service writes the harness config: repo and skill files never set hooks or MCP servers.

## Isolation and hardening
- **One factory per client (Q5).** Requirement: no control plane, Postgres, proxy, sandbox host, GitHub App key or model key is shared between clients. A namespace set needs its own nodes. Tenancy itself: [decision item 16](../decisions/README.md).
- **`container` is not a security boundary** [S-333, S-342]: a residual risk behind a local policy, never deployed by us with autonomous lanes.
- **Factory-owned containers** (service, proxy, Postgres): minimal hardened base images rebuilt by our CI; on a cluster, the "Restricted" profile with `hostUsers: false` (Kubernetes 1.36+) [S-347]. Sandbox images are the app's own.
- **Browsers** run in the run's sandbox: fresh profile, no stored logins, proxy allowlist.
- **Client CI.** The level 3 check (identity) gains four fixed checks: jobs on `factory/**` branches get no secrets, a read-only token, no persistent self-hosted runner, and previews only behind a protected environment.

## Supply chain
- **Packages.** No mirror component. `package-mirrors` is an allowlist of registry hosts, read-only (GET, HEAD). The service writes package-manager config into the sandbox: 7-day minimum release age, install scripts off [S-351, S-349]. An injected agent can override it there, where nothing is worth stealing; the update bot's cooldown and the lockfile rule above are outside its control. Security updates bypass the cooldown with human review. Script allowlists for native modules live in the app's own config, a never-auto-merge path.
- **MCP servers and tools** are service config, registered by a person; the lock stays packs-only. Local servers run from digest-pinned images. Remote servers are off by default; once registered, the service stores a hash of the tool names, descriptions and schemas and refuses a mismatch [S-352].
- **Packs and the service image** update by pull request with a pinned digest, opened after the same 7 days, merged by the client.
- **Browser scripts.** Scripts the client's pages load by URL sit outside every lockfile and cooldown; see Proactive defence, below [S-510, S-512].
- **Model provider.** Provider and plan are pinned in the deployment's model map. In an outage runs queue; there is no fallback to other terms [S-358].

## Detection and response
- **v1 detection is the proxy log and the run log**, both outside the sandbox. Falco on the host cannot see inside a microVM, and its demo logged about 160 false alerts per benign session [S-354]: an option for `gvisor` clusters with someone to read it.
- **Denied egress** is counted per run and shown in the digest. Nothing kills automatically: the denial already stopped the attempt, and tools probe addresses innocently. A person pulls the kill switch (identity).
- **Patching.** The health endpoint reports the age of host updates and images; past 14 days the digest warns.
- **Security pack:** an add-on, not a default. It holds a `schedule` lane whose skill raises private requests [S-355], and the script monitor below: a CI sensor template plus a triage skill.

## Proactive defence: browser scripts
**The threat.** A page's third-party script is fetched by URL on every visit, so the vendor, or whoever controls the vendor, can change it at any time. Optimizely's own CDN served skimmers and exploit kits to at least 178 organisations for about 17 hours, with no change to any victim's code [S-512]. The post's answer: a cheap fixed sensor notices a change, and only then wakes an agent [S-510]. We take that shape and move every write to people and to the client's CI.

| The post [S-510, S-511] | Here |
|---|---|
| A fixed scheduled job hashes and diffs; no polling agent | Kept. The sensor lives in the client's CI and works without us |
| The alarm wakes an agent in the cloud, never on a laptop | Kept, and already true: `alert` lanes need the always-on host (runtime), and no lane runs on route `seat` (model-access 1). The owner's PoC on route `seat` (decision 47) runs no `alert` lane |
| The agent reads the diff and may fetch the scripts | Changed. The run reads fixed fields only; the diff is for the person |
| Benign is closed silently | Changed. Counted and shown; it closes and merges nothing |
| Malicious: the agent opens a quarantine pull request | Changed. A private request and a page; a person opens or merges any change |
| The agent keeps notes on a persistent machine | Refused (invariant 1). A lesson is a person's line in the inventory |

**The pack is two things:** a CI sensor template, which a person commits (the App has no `workflows` permission, identity), and a triage skill for an `alert` lane. Nothing is added to the service except one page.

**Structural first.** Monitoring is the backstop, not the control. Only a restrictive `script-src` blocked the payload, on 15% of the sites checked [S-512]. At onboarding the skill audits once and raises one baseline request (agent requests, Day one): `integrity` on static scripts, `Integrity-Policy-Report-Only` to list unpinned loads [S-513], and a narrow CSP. Scripts a vendor reconfigures cannot be pinned, and SRI fails silently for the site owner [S-514]; those are monitored.

**Sensor (client CI, no model).**
- On a schedule it fetches each inventoried script and security header and hashes it against the baseline. It executes nothing.
- Inventory and baseline live under `.github/script-monitor/`. `.github/**` is a built-in always-human path, so no lane can auto-merge a hash and the App cannot approve one: no `areas` entry, no pack policy, no spec field (the precedent is `.github/code-health/`). The job reads both from the protected branch.
- An inventory line holds: script ID, URL, owner, reason, what breaks if it is removed, `critical` (payment, login, 3DS) and `hash: off` for scripts that differ on every fetch.
- **The sensor is the only writer of the baseline.** On a change it opens its own pull request with the new copy: one per script, titled "Unverified script change", the script's owner as reviewer. It carries no verdict and no model text. There is no rolling "benign" pull request: analysts shown an agent's benign verdict missed 46% of the wrong ones, against 17% without it [S-515, synthetic cases].
- It then posts fixed fields to the `alert` trigger: script ID, old and new hash, sensor run ID, pull-request number, and flags it computes (size change, a host not in the inventory, `critical`). Every field has a fixed shape (ID, hex, number, yes or no), so the payload holds no prose.
- With no model involved, the workflow also opens an issue for the owner when: a script or security header appears or disappears, a fetch fails, the factory does not answer, a baseline pull request is older than 7 days (ours), or a `critical` script changes at all.

**The `alert` run.** It starts from the fixed fields (signals, acceptance gate) and reads the inventory in its checkout. It has no work item, so it publishes nothing (signals 3), and it gets no CI artifact: no service change. Its only output is at most one `raise`, with the alert event ID as evidence (agent requests) and the key built from script ID and new hash. Because it never reads the script, the attacker cannot address it; for the same reason its verdict is a guess from metadata, shown as a claim.

| Outcome | What happens | What never happens |
|---|---|---|
| **Benign** | No raise. The digest counts it as "judged benign by a model, not reviewed" | It never closes or merges the sensor's pull request; the owner still reviews the diff |
| **Unclear** | One raise naming the script's owner, who decides in the "Needs you" digest | — |
| **Suspected malicious** | One `private` raise. **The service pages operator chat for a private raise from an `alert`-triggered run**, once per key, naming the app's code owners, with fixed fields and links only | No pull request before a person accepts. An accepted fix follows signals 1: it never auto-merges. For a `critical` script the brief proposes no removal; a person opens that change. Every quarantine change states what visitors lose and how to revert |

A client who wants pages that load scripts kept at full review writes `areas: [{paths: [...], maxTier: full-review}]` in a local policy. `mergeTiers.*.paths` only lists what may auto-merge.

**Flood control. Nothing is dropped silently.**
- The sensor alerts once per script and hash, and again only on a new hash. A repeat raise on an open item adds an occurrence and uses no cap (agent requests, Dedupe).
- The first 48 hours (ours) are log-only. A person then marks ever-changing scripts `hash: off`; presence and headers stay monitored, and the digest lists them.
- The workflow has an hourly cap per script. Over it, alerts are counted and the workflow opens one issue assigned to the code owners: one notice, not one per alert.
- On the factory side the raise caps apply; a refused raise is `raise.cap_hit`, counted in the digest. Private raises never expire. The sensor's own pull request and issues do not depend on any cap.
- Alert runs start past the 80% budget line ([cost](../cost/README.md)); the hourly cap is what bounds that spend.
- **Digest**, in a week with alerts, one line: alerts, judged benign, raised, capped.

**Sensor hardening.** The template uses no third-party action, or pins each by commit; hosted runners only; size and time limits; file names come from the inventory, never from a response. Its token is the job's own, limited to contents and pull requests of that repo. Its one secret is the `alert` webhook secret: if it leaks, forged alerts cost runs and pages up to the caps, and widen nothing. **Cost:** every 10 minutes [S-510] is about 144 runs a day, roughly 4,300 billed CI minutes a month. The default is hourly (ours); PCI asks for weekly at least [S-514]. The interval is template input.

**Lessons.** A reviewer's correction is a line the reviewer adds to the inventory, in a human-merged pull request, as shipped triage products do with reviewed lessons [S-516]. No agent notes.

**Honest limits.**
- **Cloaking.** The sensor sees what a fetch from CI address ranges sees. An attacker can serve CI a clean file, serve a personalised page, or load a second script from the first; none is seen.
- **Speed.** Detection is as fast as the interval. Visitors stay exposed until a person acts and the deploy finishes. The page has no acknowledgement; at Solo the one responder may be asleep.
- **A dead schedule is silent.** The sheet names who checks the workflow.
- **PCI DSS.** The inventory and alerts *support* requirement 6.4.3. They do not satisfy 6.4.3 or 11.6.1: 11.6.1 means changes "as received by the consumer browser" [S-514]. An app that takes cards uses a browser-based monitor, which can post to the same `alert` trigger.
- **No CSP.** 68 of 256 affected organisations had none [S-512]. An enforcing CSP can break inline scripts, so the audit proposes `Content-Security-Policy-Report-Only` first. Where the header lives in a CDN console, outside git, the request carries the header text for a person to paste. Until then the baseline records "no CSP" and the client's sheet says so ([compliance](../compliance/README.md)).

## Agentic defence
> Added 2026-12-01 for [decision 74](../decisions/README.md): it ships in the first version, v0.8 ([plan amendment](../poc/plan-v0.8-security.md)). Revised the same day for the amendment's safety and buildability reviews. Invariants continue the PoC plans' numbers (inv-85 on).

**Thesis.** AI now finds and fixes real bugs cheaply: DARPA's AIxCC finalists found 86% and patched 68% of planted bugs, at about 45 minutes and $152 a task, and Big Sleep cut off an SQLite exploit before it was used [S-344]. Attackers use the same tools to weaponise known flaws: monthly CVE disclosures doubled in 2026, the median time from publication to exploitation fell from 120 to 80 days, and one AI-found bug was exploited four days after disclosure [S-344]; most supply-chain attacks live for hours to days [S-351]. The owner's thesis follows: only agentic development can find, fix and patch at the speed and scale of agentic attacks. Speed without evidence is slop, though: uncurated AI reports buried curl, while curated ones with evidence gave about 50 merged fixes [S-286, S-287]. So **fixed code detects, agents triage and fix, people merge**, and nothing here widens a right or a merge tier.

| Part | Detects | Agent | Person |
|---|---|---|---|
| Fast lane | — | Urgent security work runs first | Reviews it first |
| Dependency watch | A fixed daily job | `sre` writes the fix | Merges |
| `alert` trigger and security pack | The client's CI sensor | Triage from fixed fields | Decides |
| Log watch (optional, per app) | The client's monitoring tool | Triage from fixed fields and the runbook | Acts on a page |

### Security fast lane
- **Queue.** These runs get start class `security` and are claimed before all other queued runs, `person-accepted` ones included: `sre` runs of `critical`, `high` and malicious-package (`MAL-`) items, `alert` runs, and runs of accepted `private` items. The service writes the class when it inserts the run, never later. `security` replaces v0.7's `alert` class, which old rows keep and which claims the same way. Nothing is preempted. Under decision 59 no budget line queues anything.
- **Volume.** `medium`, `low` and `unknown` items queue in normal order. The watch starts at most 3 runs per app and day *(ours)*; the rest wait for the next day and show as "waiting" in the digest. Watch items are the service's (decision 50), so no raise cap bounds them; this cap does.
- **Cooldown exception.** The service writes the package-manager config of Supply chain (7 days, install scripts off) into every sandbox as user-level files; no code writes it yet, so v0.8 builds it. On an `sre` run of a `security-update` item, and only there, it excepts **one version**: the lowest fixed version above the installed one that a reviewed source names (a reviewed GHSA, or the forge's own alert). Before writing it, the service checks OSV for a `MAL-` record on that exact version. Every other package, transitive ones included, keeps 7 days. With no reviewed fixed version there is no exception: the brief says so, and the run proposes a mitigation or stops. Repo files (`.npmrc`, `pnpm-workspace.yaml`, `[tool.uv]`) and CLI flags can override user files, and some managers exclude per package, not per version (spike FL-1). So a fixed-code check after install requires the lockfile to resolve exactly the named version; an ecosystem that cannot honour the exception gets none.
- **Review.** Tiers are unchanged. Whenever the service wrote an exception for a run, its pull request carries the auto-merge blocker `cooldown-exception` and shows the version's publish time, so a person always reviews it, even where decision 68's low-risk switch is on. Whether every watch-opened pull request carries it in v0.8 is an owner call (recommended: yes). Fast-lane pull requests take the first slots of "Needs you". For `critical`, `high` and `MAL-` items the service sends one `security.fix` page per item when the pull request is ready.
- **Measure.** The digest shows the median hours from the watch first seeing a finding to a ready pull request: the thesis's own number.

### Daily dependency watch
- **A fixed service job:** no model, sandbox or run. A daily timer in the service loop runs it for each app whose merged `triggers` list `security-update` (onboarding level 3). It reads the app's dependencies from the forge's dependency graph (an SBOM of the default branch, built from the repo's manifests and lockfiles) and checks them in one batch against OSV. OSV carries GitHub's advisories (GHSA), the ecosystems' own databases and malicious-package reports. v0.8's Dependabot-alert poll stays as the second source.
- **Fixed fields only** (decision 50): ecosystem (v0.8's closed list, mapped to OSV and purl names), package and version (shape-checked, no spaces), advisory ID (GHSA, CVE or OSV pattern), severity (`critical`, `high`, `medium`, `low`, `unknown`), the one reviewed fixed version, if any, and the advisory's publish time. No summary, description or reference text reaches the item, the brief or a run. A package name is data: the brief quotes it as such.
- **Dedupe.** There is one open item per app, package and version. A new advisory for it, the same advisory under an alias, or the same finding from the forge poll adds an occurrence. A forge alert gives a version range, so it joins the latest SBOM row for the installed version; without one it keys by GHSA. Closed items follow agent requests' blocking rule.
- **Coverage.** All ecosystems the dependency graph resolves. The job also lists lockfiles from a fixed name table; paths come only from that table. A lockfile whose ecosystem has no package in the graph, and a row that fails the shape check, show as "not watched" in the digest. A failed query shows as "not checked today", never as "clean".
- **Malicious packages** (OSV `MAL-` records) open a private `critical` item with no fixed version: remove the package or pin it back. Until the fix merges, every run of that app gets no test credentials and the version denied in its package-manager config where the manager allows. The page says "possible compromise: rotate CI secrets".
- **Egress and data.** The service, never a sandbox, gains `api.osv.dev`. Only rows from a public registry are sent; packages under the app's `depWatch.privatePrefixes` never are. OSV is named in the compliance sheet and `dataBoundaries`. `depWatch.osv: false` leaves only the forge poll.

### `alert` trigger and security pack, moved into v0.8
The amendment's §3 lists each file: ported from the `v1x-wave23` branch, or written new where nothing was built. The branch is not merged.
- **From TRG:** `/v1/hooks/<source>`, all the client's ingress exposes (decision 72); the `alert` trigger and its `scan` step; TRG-1, 2 (amended below), 4, 5 and 6. No clock and no `schedules` table: `schedule` lanes stay in v1.x. Polling stays the default.
- **From SEC:** `packs/security` as a pinned add-on, the script monitor, the `alert.raise` page and the digest's alert line; SEC-1 to 4. `security:scanner` ships inert: it needs a `schedule` lane.
- **New:** log watch's fields, token auth and `rules.yaml` check; a `log-triage` agent and skill.
- `alert` runs never use route `seat`; they are proven on the dry-run install's key route. They are given no credential and model-only egress, never `allowHosts`.

### Production log watch (optional, per app)
**Off by default.** It turns on for one app when a person merges a hook source in `DeployConfig.hooks` naming the app and its `alert` lane, and `alert` in that app's `triggers`. Each app has its own source, secret, rules and runbook: what looks suspicious depends on the app.

**Flow.**
1. The client's own tool runs its own rules on its own logs. When a rule fires, the tool POSTs to `/v1/hooks/<app>-logs`.
2. The body holds fixed fields only: `app`, `rule`, `severity`, `count`, `window` (seconds) and `alert_id`. Each is an ID or a number. An unknown field, prose or a wrong `app` is rejected, not trimmed (TRG-1). `rule` must be a rule ID in the app's `rules.yaml` at the protected commit; any other is rejected and costs no run.
3. The `alert` run starts from these fields. It reads the app's checkout, including `.github/log-watch/rules.yaml`: at most 10 rules *(ours)*, each with its ID, what it means, its owner, its dashboard URL, when it is benign, when to suspect an attack, and the runbook steps. `.github/**` is always-human, so no lane can rewrite what triage reads, and nobody outside can add a rule.
4. **The run never reads raw logs.** It is given no credential, whatever the app lists, and reaches only the model. The fields hold no log line and no link.

| Outcome | What happens |
|---|---|
| Benign | No raise. Counted as "judged benign by a model, not reviewed" |
| Unclear | One raise naming the rule's owner, with the alert as evidence |
| Suspected attack | One `private` raise, and one `alert.raise` page to the app's code owners linking the rule's dashboard from `rules.yaml`. No pull request before a person accepts. An accepted item takes the fast lane |

The raise key is `log:<app>#<rule>`. Since only person-merged rules are accepted, log watch holds at most 10 open raises per app, and a leaked token cannot fill the raise cap.

**Ingress and auth.** The listener takes `POST /v1/hooks/<source>` only, with an 8 KiB body cap *(ours)*, and checks the secret before parsing. Monitoring tools cannot compute the factory's HMAC scheme, so TRG-2 is amended: an alert source may use `auth: token`, a static secret of at least 32 bytes sent as `Authorization: Bearer` and compared in constant time. Bad secrets give one `tamper.signal` per source and hour. The replay ledger keys a token source by `alert_id` and keeps it 7 days *(ours)*; the tool must send an ID unique per firing (spike LW-1), else the template joins its alert ID with the firing time. Token auth is weaker than HMAC: a leaked token buys runs and pages up to the caps but widens nothing. Rotation is in the setup guide.

**Pages.** Every page goes to the client's destination. Our destination gets only the page kind and a count for `alert.raise` and `security.fix`, so private items never reach us (decision 62). Link unfurling is off.

**Flood control. Nothing is dropped silently.**
- A repeated `alert_id` costs nothing. A rule that fires again while its item is open adds an occurrence and sends no page.
- Caps per source *(ours)*: 2 alerts per rule and hour, 6 per hour, 24 per day. Over a cap, alerts are counted as "capped", not run, and one notice goes out per hour (TRG-6). The daily cap bounds spend, which decision 59 otherwise leaves to the provider's limit. Private raises never expire.
- The guide asks for 48 hours on the tool's own notifications first, and alerts on change, not on every evaluation.

**Setup guide** (`packs/kit/log-watch/SETUP.md`, one page per app): (1) the 3 to 10 rules worth waking someone for, with IDs; (2) `rules.yaml`, with each rule's dashboard URL; (3) the hook source and secret in `DeployConfig`; (4) the tool's webhook: header, body template and which events; (5) a test post, which should give one benign count in the digest; (6) who gets the page; (7) rotating the token; (8) the off switch, which is to remove the source.

The guide carries one worked example, for the pilot's own monitoring tool (an owner call; exact variables wait for spike LW-1). Any tool works if it can send one header and shape the body; otherwise the client runs a relay that signs with the HMAC scheme (an owner call).

**Honest limits.**
- The tool decides what fires: no rule, no alert. Nothing correlates alerts across apps. This is not a SIEM.
- The verdict is a guess from a few fields and a runbook, shown as a claim. A benign verdict is counted, never trusted [S-515].
- Speed is the tool's window plus one run; the page has no acknowledgement, and with no 24/7 cover (C3) nobody may be awake.
- On the PoC runner (decision 66) egress is open. There, "never reads raw logs" rests on no credential and no log line, not on the network.
- Token auth is weaker than HMAC. Base images and OS packages are in no lockfile; `patch.stale` covers only our images.

### Invariants
| # | Invariant |
|---|---|
| 85 | Fast-lane work (`critical`, `high`, `MAL-`, `alert`, accepted private) is claimed first, by a class written at insert. Order changes nothing else: no gate, level or tier. The watch starts at most its daily run cap per app |
| 86 | The cooldown exception covers one version, the lowest reviewed fixed version, only on an `sre` run of a `security-update` item, from fields the service read, never with a `MAL-` record on it. The lockfile must resolve exactly that version. A pull request whose run had an exception written never auto-merges |
| 87 | The watch is fixed code with no model or run. Its items hold only shape-checked fields; no advisory text reaches an item, brief or run. Only public-registry rows leave the install |
| 88 | There is one open item per app, package and version; aliases and repeats add occurrences. An uncovered lockfile, a rejected row or a failed query is shown and never read as clean. While a `MAL-` item is open, the app's runs get no test credentials |
| 89 | The moved code keeps TRG-1, 2 (as amended), 4 to 6 and SEC-1 to 4. With no hook source and no pack pin, the install serves what v0.8 served, plus the fast lane and the watch |
| 90 | A log alert holds only its declared fields; `app` matches the source and `rule` is in `rules.yaml` at the protected commit. An `alert` run is given no credential and model-only egress |
| 91 | A log alert run's only output is at most one raise. A suspected attack is private and paged once per item; our destination gets a count only. Nothing publishes |
| 92 | Log watch is off unless both switches are merged. Token auth is allowed only on alert sources, at least 32 bytes, checked in constant time before parsing. Repeats and floods past the rule, hour and day caps are counted, never dropped silently |

## Security events
The service and the proxy, never the sandbox, emit these as OpenTelemetry events on the run's trace: to Langfuse by default (decision 13; transport and retention in [telemetry](../telemetry/README.md)). The run log in Postgres stays the audit record: its event rows hold no text and are kept 12 months ([telemetry](../telemetry/README.md), Retention).

**Minimum attributes on every event, where they exist** (mapping in [telemetry](../telemetry/README.md)): `run`, `app`, `requester` (opaque ID), `agent`, `work_item` (key), `decision` (`allowed`, `denied`, `refused`), and a fixed `reason` code. **Never:** secret values, tokens, brief or prompt text, customer text, URL paths or queries. Credentials and tools appear by registered name, destinations by host.

| Event | Emitted when | Extra attributes |
|---|---|---|
| `credential.issued` | The service gives a proxy a credential | name, class, expiry |
| `credential.injected` | The proxy adds one to a request | name, host, method |
| `credential.header_stripped` | The sandbox sent its own credential header | host |
| `egress.denied` | The proxy or network refuses a destination | host, port; `internal: true` for the service, Postgres, host, metadata address or another sandbox |
| `isolation.unavailable` | A run does not start because the deployment cannot deliver its isolation | requested, available |
| `gate.refused` | A run-time gate refuses: trigger, unaccepted item, credential, `egress: open` with private code, model outside the map | gate |
| `brief.accepted` | A member accepts a brief | acceptor ID, credential names shown |
| `publish.refused` | Hidden text, or a run with no work item | check |
| `merge.decision` | The service merges or declines | tier, checks, never-auto-merge hit |
| `raise.cap_hit` | A raise is refused at a cap | cap |
| `tool.hash_mismatch` | A registered tool's hash differs | tool |
| `tamper.signal` | Proxy stopped outside the service, an orphan reaped, a webhook with a bad signature | signal |
| `kill_switch` | Pulled at run, app or factory level | scope, actor ID |
| `operator.access` | One of us opens or closes a session on a client's factory | operator ID, expiry |
| `patch.stale` | Host or image updates are older than 14 days | component, age |

## Compliance
Consulting material, not service design, specified in [compliance](../compliance/README.md), which governs where this summary differs: a one-page **"AI use and compliance" sheet** per client, from a consulting-kit template, reviewed by counsel. It lists:
- provider, plan and terms: no training on client content; SOC 2 report on request [S-356];
- our EU AI Act role: deployer while we operate the factory, possibly provider for a product under our name; coding agents are not high-risk by default; the AI-literacy duty applies now [S-360];
- contract: no copyright warranty for AI-written parts [S-359, US only]; liability cap and written AI-coverage confirmation [S-362].

The service's only part: each run records its pinned provider and plan.

## Service invariants
1. Nothing a run writes is read by a later run, except through its own branch and pull request or a raised request. Caches are built by the service from protected-branch commits; no run writes to them.
2. Everything that comes out of a sandbox, CI, a pull-request comment or another run is data. It never widens rights, and the service never executes it: it builds commits from exported files and runs no hooks or git config from a sandbox.
3. Never-auto-merge paths always get a human, and hidden text in instruction and skill files is refused at publish.
4. `egress: open` is refused when any mounted repo is private or the app lists a credential. Missing data fails closed. Mirror hosts are read-only.
5. Accept is a human owner decision with proof, made only on the doors the owner turned on in `decisionDoors` (the control repo's local policy; the CLI is always one of them). Each door needs its proof: the CLI as today, the console a GitHub sign-in no older than 8 hours, MCP the owner's OAuth session, chat the owner's linked chat account. Over MCP and chat only items a person requested can be decided; agent-raised items still need the CLI or the console. The same holds for adjust and cancel. Every decision is audited with its door. The run starts from the brief stored at accept. *(Amended 2026-12-12, [decision 24a](../decisions/README.md#round-12-decision-doors-gh-115-2026-12-12); before: "Accept, from any door, needs a forge-authenticated session.")*
6. A run uses only the provider and plan in the deployment's model map. If unavailable, it queues.
7. A tool runs only as registered: pinned by digest, or by tool-list hash for a remote server. On mismatch it is refused.
8. Security events come from the service and the proxy only, with the fixed attributes above and nothing else ([telemetry](../telemetry/README.md) 2).

**Deployment rule:** nothing in the second blast-radius table is shared between clients.

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Honest limit | One person is requester, reviewer and operator | Two people on always-human paths | Code owners |
| Auto-merge | Off | Level 4 apps, minus never-auto-merge paths | The same |
| Isolation | `vm`; `gvisor` only by reviewed Policy (decision 18) | `vm` | Kata, or `gvisor` |
| Host patching | Unattended OS updates; client merges the image pull request | We patch (Line A); access logged | Client's platform team |
| Detection | Denied-egress count in the weekly digest; kill switch | Events in Langfuse, watched by us on Line A | OpenTelemetry export to the client's SOC; Falco optional on `gvisor` |
| Client CI | Hosted runners; the four checks | The same | The same, plus restricted runner egress |
| Packages | Built-in config; update bot cooldown | The same | Client's artifact proxy as the mirror, if it has one |
| MCP | Local, digest-pinned only | The same | Remote servers by registration |
| Security pack | Off, but one SRI and CSP audit at onboarding. An app that takes cards uses a hosted browser monitor | Add-on: sensor hourly, after 48 hours log-only | Add-on, or the client's browser monitor posting to `alert` |
| Keys | One GitHub App and one model key per client | The same | Client's own |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Document size | B | An index plus the gaps; no restated invariants | Most controls live in identity and runtime |
| Rule of Two as invariant; "C is cut" | A, B, C | Review test only; C is narrowed and fixed; one checkable rule for `open` | The service cannot classify input; every run changes state |
| `egress: open` with private repos | A, B, C | Refused by the service (C), not left to approval (A) or advice (B) | Safety; one fixed check |
| Memory invariant | B, C | No store outside git; reworded to cover caches | The only threat no other design closed |
| Image and context caches; resume inputs | A, C | Built from the protected branch; resume input is data | Unreviewed things later runs trusted |
| Review fatigue; auto-merge as memory | C | Never-auto-merge list; hidden-text check; no forced separate PR | Fixed checks, not more reviewing |
| New dependency raises the tier | v0, C | Manifests and lockfiles auto-merge only on update triggers | A path-and-trigger check; no per-ecosystem parser |
| The service missing from the table | C | Second table; invariant 2; forge protection as outer wall | The crown jewel was unlisted |
| "Publish only after checks" | A | Corrected: push after each step, merge waits | Matches identity and runtime |
| Client CI outside the proxy | C | Four fixed checks at level 3; residual stated | No component; hosted runners keep open egress |
| Us as an insider | C | Per-client keys; pinned update PRs; logged operator access | One poisoned pack must not reach every client |
| Brief laundering | A, C | Whole brief shown; forge-authenticated accept; snapshot | Signals already stores the brief |
| Model fallback, spend | C | Fail closed; cap at the provider | Pinned terms must hold in an outage |
| MCP hashes in `factory.lock` | A, B | Service tool registry: digest pin, hash for remote | The lock is per pack; MCP is service config |
| Mirror undesigned; fields | A, B | No mirror, no fields: service-written config, read-only hosts, update-bot cooldown | Honest about what an injected agent can override |
| Falco; tamper → kill | A, B, C | Proxy and run logs; no automatic kill; Falco optional at SMB | Blind inside a VM; nobody reads alerts at Solo |
| Auto-rebuilt images; patch stop at 14 days | A, B, C | We rebuild our images; patch age reported and warned, no stop | A stop would tie clients to our release rhythm |
| Hardening scope; DHI SLA | A | Factory-owned containers only | Sandbox images are the app's; the SLA is paid |
| `container` vs assume breach | A | Stated residual; not with autonomous lanes | Not a boundary [S-342] |
| Silo wording; "answers Q5" | A, B | Requirement here; tenancy in decision 16 | Decided once |
| Browser origin limits, SMT, classifiers, trusted publishing | A, B | Cut | New mechanisms, or moot with one VM per client |
| Security lane | B, C | Add-on pack | A lane, a skill and `raise` |
| Compliance | A, B | A consulting sheet; corrected claims; pointer only | Not isolation; several claims overreached |
| Proactive defence [S-510]: where it lives | Owner; proactive B | The security add-on pack: a CI sensor template and a triage skill | Sensor first, agent only on change; no component |
| Who writes the baseline | Proactive A, B, C | The sensor only, by its own pull request under `.github/script-monitor/` | Built-in always-human path: no lane, including `backlog`, can auto-merge a hash; no policy field needed |
| How the changed file reaches the run [S-510, S-511] | Proactive A, B | It does not: fixed event fields only; the diff is in the sensor's pull request | No service fetch of a CI artifact; the attacker cannot address the run |
| An `alert` run has no work item | Proactive A, B | Its only output is `raise`; no standing item | Signals 3 and invariant 1 hold unchanged |
| Benign verdicts [S-515] | Proactive A, C | Counted and shown; never closes or merges; one unlabelled pull request per script, no rolling one | Reviewers over-trust an agent's "benign" |
| Automatic quarantine pull request [S-510, S-512] | Proactive B, C | A private raise and a page; a person opens or merges; no proposed removal of a `critical` script | A wrong verdict must not stop checkout at night |
| Urgency | Proactive B, C | One generic service page: a private raise from an `alert`-triggered run | About 17 hours of exposure [S-512]; thin vs safe: safe wins, and no pack path enters the service |
| Floods | Proactive C | Once per script and hash; log-only start; `hash: off`; caps that count and notify once | Tag managers differ on every fetch; the real alert must not be the one dropped |
| Sensor as a dependency; cost | Proactive C | Pinned, own minimal token, hosted runners; hourly by default | It parses hostile bytes; about 4,300 CI minutes a month at 10 minutes |
| Cloaking; SRI limits; PCI wording [S-513, S-514] | Proactive A, C | CSP is the control, the monitor the backstop; "supports, does not satisfy" 6.4.3 and 11.6.1 | The sensor is not a consumer's browser |
| Clients with no CSP | Proactive C | Report-only first; "no CSP" recorded and on the sheet | An enforcing header can break the site; headers may live outside git |
| Agent notes, persistent machine [S-511, S-516] | Draft; proactive B | Refused; lessons are a person's inventory line | Invariant 1; shipped triage agents also use reviewed lessons |
| Policy field; invariant 3 clause; lesson file; extra pointers | Proactive A, B | Cut. `areas[].maxTier` is the right field if a client wants one | Restatements, or a field that does not exist |

## Follow-ups
Identity and onboarding: the four CI checks at level 3. Telemetry: carry the event list (done in [telemetry](../telemetry/README.md)). Consulting kit: the compliance sheet (done in [compliance](../compliance/README.md)). Runtime spike 1: read-only mirror hosts in Envoy. Telemetry, Alerts: a fourth service page, for a private raise from an `alert`-triggered run, and the digest line (done). Compliance: the browser-scripts sheet line (done).

## Open questions for the owner
Business only:
1. **Who contracts for the keys?** The design needs one GitHub App and one model account per client: the client's own, or ours and re-billed?
2. **Counsel and insurer** for the compliance sheet, before the first paid install.
