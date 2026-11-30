# Security and Isolation

> Final design, 2026-11-29, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. Research: Q17, Q28, Q5, Q18, Q7 (S-333 to S-362, with S-305). Builds on [identity](../identity/README.md), [runtime](../runtime/README.md), [agent requests](../agent-requests/README.md), [signals](../signals/README.md), [onboarding](../onboarding/README.md) and the [factory-as-code spec](../factory-as-code/README.md). It points to their invariants and does not repeat them. Claims from S-356 to S-362 are *(unverified)* summarised reads.

## Summary
Assume every agent will be fooled and every kernel, browser and runtime has an unpatched bug: flaws are found faster than they are patched [S-343, S-344], and plain containers do not contain untrusted code [S-333, S-342]. Defence is therefore **architectural, not detection** [S-338, S-337]: a compromised run holds nothing worth stealing, reaches only what it was given, and leaves nothing a later run trusts. Identity and runtime deliver most of this. This document is the **blast-radius index** and closes the gaps: memory and caches, files that agents load, the service itself, client CI, and us. New surface: no component, no manifest field, eight invariants, one built-in never-auto-merge list, four CI checks, one event list.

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
| Postgres | Briefs and the run log; no secret values | Only the service reaches it; dumps are encrypted; text expires after 30 days ([telemetry](../telemetry/README.md), Retention) | Masked text of briefs |
| A run's proxy | Holds the model key and that run's test credentials | Outside the sandbox; one per run; stopped with it | The model key |
| Model key | Spend; client code goes to the provider | One key per client; a spend cap set at the provider; rotated after a factory-level kill | Spend up to the cap |
| Client CI | Runs agent-written code outside the proxy | The level 3 check, extended below | Code on a factory branch can leave through CI |
| Us: packs, service image, operators | One mistake reaches every client | Per-client keys; updates are pinned pull requests the client merges; operator access is time-limited and logged | A patient attacker in our build |
| A tired reviewer | Review is the only wall for memory [S-334, S-339] | Invariant 3; review budget (`maxOpenPRs`) | At Solo, requester, reviewer and operator are one person |
| Telemetry backend | Receives security events | Events carry names and decisions only | — |

## Rule of Two
A **review test** for new lanes, tools and policies, not a service invariant: the service cannot tell what "untrusted input" is [S-336]. What is true of our runs:

- An implementing run has untrusted text (A), private code (B), and state change or egress (C). C is **narrowed and fixed in advance**, not cut: the service writes only to the run's branch and pull request; egress is the model, read-only mirrors and `allowHosts` (identity, Lethal trifecta).
- Triage is the only reader of raw text before accept; it has no tools and outputs only a draft brief (signals 1, 2).
- Only `egress: open` opens C fully; invariant 4 refuses it with private code. No A/B/C tags.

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
- **Model provider.** Provider and plan are pinned in the deployment's model map. In an outage runs queue; there is no fallback to other terms [S-358].

## Detection and response
- **v1 detection is the proxy log and the run log**, both outside the sandbox. Falco on the host cannot see inside a microVM, and its demo logged about 160 false alerts per benign session [S-354]: an option for `gvisor` clusters with someone to read it.
- **Denied egress** is counted per run and shown in the digest. Nothing kills automatically: the denial already stopped the attempt, and tools probe addresses innocently. A person pulls the kill switch (identity).
- **Patching.** The health endpoint reports the age of host updates and images; past 14 days the digest warns.
- **Security lane:** an add-on pack, not a default: a `schedule` lane whose skill raises private requests [S-355].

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
5. Accept, from any door, needs a forge-authenticated session. The run starts from the brief stored at accept.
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
| Security lane | Off | Add-on | Add-on |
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

## Follow-ups
Identity and onboarding: the four CI checks at level 3. Telemetry: carry the event list (done in [telemetry](../telemetry/README.md)). Consulting kit: the compliance sheet (done in [compliance](../compliance/README.md)). Runtime spike 1: read-only mirror hosts in Envoy.

## Open questions for the owner
Business only:
1. **Who contracts for the keys?** The design needs one GitHub App and one model account per client: the client's own, or ours and re-billed?
2. **Counsel and insurer** for the compliance sheet, before the first paid install.
