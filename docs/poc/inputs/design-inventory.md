# PoC input: what the designs require

> 2026-11-30 · Input to PoC planning; adds no decision. Sources: designs under `docs/`, the [decision log](../../decisions/README.md) (1–54), the [architecture model](../../architecture/model.md). "Personal mode" is [decision 47](../../decisions/README.md#round-8-owner-decision-2026-11-30): the owner's machine, repos and items; the owner as only requester; the unmodified, logged-in `claude -p` in a VM or OS user holding only that login and the worktrees ([model access](../../model-access/README.md)).

## Summary
- **v0.1** needs C2 (service), C3 (Postgres), a thin C1 (CLI plus a loopback MCP brief tool), a minimal C6, three C7 skills and C9 (GitHub). C4 is the PoC VM. C5, the key route, C11 and C12 wait.
- With no proxy and no dollar cap, v0.1's safety rests on what the VM cannot hold or reach, on server-side gates and on decision 47's start checks.
- **v0.5, the key route** (Envoy, E2B Embed, cost caps), is the big step; no client work skips it.

## 1. Components in the PoC

| ID | Invariants that matter first | PoC: build, fake or defer |
|---|---|---|
| C1 Doors ([ADR-0003](../../adr/0003-doors-not-a-harness.md)) | Accept needs a forge-authenticated session ([security](../../security/README.md) 5; decision 24). The brief reaches `claude` only as an MCP tool result | **Build:** the CLI commands `request`, `accept`, `needs-you`, `status` and `kill`, and a loopback MCP server with one tool, "get brief". **Defer:** chat; `ask`, `raise` and `replay`; `factory start` (v0.2) |
| C2 Service | Gates run in the service. Guardrails, `CODEOWNERS` and the merge tier come from the protected branch (spec rule 7). A run reads only the approved brief and never approves or merges. The service stamps the key. `maxOpenPRs` holds. Missing data fails closed | **Build** it on loopback; it polls the forge (runtime, The run). **Fake:** the digest is `needs-you`; "apply" reads `.factory/` at the protected head for each run. **Defer:** heartbeat |
| C3 Run store | One transaction per state change (runtime 8). One row per run, with `route: seat` | **Build** it on Compose. Spend is recorded as "seat, uncounted" ([cost](../../cost/README.md)). **Defer:** credential registry, retention jobs, nightly dump |
| C4 Sandbox and runner | No forge token inside (decision 6). Nothing lives only in the sandbox (runtime 6). A time limit (runtime 7). One run at a time | **Fake** it with the PoC VM. Git bundles stand in for `putFiles` and `getFiles`. **Defer:** E2B Embed and the five sandbox verbs (v0.4) |
| C5 Run proxy | Cost invariants 1–3; identity 3 and 4 | Model traffic does not pass through it on route `seat` (the values exception). Envoy comes in v0.4 and v0.5 |
| C6 Factory as code | Strict schema. Settings stay at or under ceilings. Apply is all-or-nothing. Always-human paths | **Build:** `runners`, `lanes` and `apps`; one local Policy with `levels`, `apps.*.triggers`, `mergeTiers` and `ceilings`; a model map with route `seat`; validation of parse, schema and guardrails. **Defer:** packs, lock, `install`, `explain`, `extends` |
| C7 Core pack | A role card of at most 40 lines, naming no vendor ([agents](../../agents/README.md)) | **Build:** `implementer`; `core:triage`, with no tools; `core:verify`, which writes the review brief. **Defer** the rest |
| C8 Context | Read at the protected-branch commit | **Fake:** owner-written `AGENTS.md`. **Defer:** `ask`, curator |
| C9 Forge, CI, tracker | The App has no admin or `workflows` right and pushes only to `factory/**`. The four CI checks ([identity](../../identity/README.md)) | **Build:** the GitHub App and a ruleset. **Fake:** items live in the service table, not in a tracker. **Defer:** release step; `code-health` (v0.3) |
| C10 Model providers | Pinned model, no fallback (security 6) | **Fake:** the owner's plan through `claude`. **Defer:** the Anthropic API key (v0.5); OpenRouter |
| C11 Telemetry | The sandbox emits nothing (telemetry 1). Only allow-listed fields leave (telemetry 2) | **Defer** to v0.3. Until then the run log is the record |
| C12 Kit | Counsel and broker before the first paid install (K1) | **Defer**, except the values-exception row and the plan-and-terms line |

## 2. Minimum usable slice (v0.1)

**The path.**
1. The owner runs `factory request` on one of their repos. The repo is listed at readiness level 2, where only `request` is allowed.
2. `core:triage` runs as `claude -p` with no tools and drafts a brief, on the Direct or Brief route (F-008).
3. The owner runs `factory accept`. It completes after a GitHub device-flow login.
4. The service checks out the protected branch, minus `dataBoundaries.deny`, into a fresh worktree in the VM.
5. The service runs `claude -p` with the brief tool, `--max-turns` and a narrow `--allowedTools`.
6. After each step the service exports the commits and pushes them to `factory/<key>`. It opens a pull request stamped with the item key and the run link.
7. Once CI is green, a fresh `claude -p` with no session writes the review brief, and the service sets `factory/verify` ([agents](../../agents/README.md), invariant 1).
8. The service picks the merge tier from the Policy at the merge base. Auto-merge is off at Solo (security, Defaults), so the tier is approve-merge or full review.
9. The owner approves; the service merges.
10. `needs-you` lists briefs to accept, pull requests by tier, and failed runs.

**Safety invariants v0.1 must hold**

| # | Invariant | Owner |
|---|---|---|
| 1 | Route `seat` runs only inside decision 47's scope. An item from anyone but the owner starts no run, triage included. Loopback only, no inbound door | model access; signals 1 |
| 2 | No forge token, SSH key, browser profile or other secret in the VM. Only the service checks out, pushes and merges | decision 6; identity 6 |
| 3 | The unmodified `claude` only. Never the Agent SDK, `--bare`, a `setup-token` or `bypassPermissions`. The run refuses to start if `CLAUDE_CODE_OAUTH_TOKEN` or any variable on the clear list is set. The service never reads the login | decision 47 |
| 4 | `--strict-mcp-config`. At start and at resume, `.claude/**` and `.mcp.json` in the worktree must equal the protected branch. A run that changes them goes to full review | model access, Containment |
| 5 | The brief is data. The system prompt is fixed kit text; the brief arrives only as an MCP result | model access; signals 2 |
| 6 | The service enforces `timeoutMinutes`. Also: `--max-turns`, one run at a time, a daily run cap, extra usage off | decision 47; runtime 7 |
| 7 | Guardrails and the tier come from the protected branch. `.factory/**`, `.github/**` and `CODEOWNERS` are always-human | spec; identity 6 |
| 8 | The never-auto-merge list. Hidden text in instruction files is refused at publish | security 3 |
| 9 | Accept needs a forge-authenticated session. The run starts from the brief snapshot stored at accept | security 5 |
| 10 | On `factory/**`, the four CI checks: no secrets, a read-only token, no persistent self-hosted runner, previews only behind protection | identity; decision log, disagreement 2 |
| 11 | Only the branch, the pull request or a raise carries over to a later run. Sandbox output is data: the service runs no hook or git config from it | security 1, 2 |
| 12 | Kill switch at run and factory level | identity |
| 13 | `maxOpenPRs`: a full lane queues | value 8 |
| 14 | Fixed-pattern mask and key stamp on published text | signals 3 |

**Accepted, not passed:** agent commands can read the login; model calls have no egress binding (model access, Containment). The empty VM bounds the loss.

**Explicitly deferred** (owning design): proxy and dollar caps ([cost](../../cost/README.md), identity); microVM, egress contract, reaper ([runtime](../../runtime/README.md)); parked questions, crash resume (runtime; [operating model](../../03-operating-model.md) §2); packs and lock ([spec](../../factory-as-code/README.md)); `core:onboard` ([onboarding](../../onboarding/README.md)); raises ([agent requests](../../agent-requests/README.md)); `ask`, curator ([context](../../context/README.md)); export, retention ([telemetry](../../telemetry/README.md)); ratchet, auto-merge ([code health](../../code-health/README.md), decision 44); tracker, release ([signals](../../signals/README.md)); heartbeat ([delivery](../../delivery/README.md)); value ([value](../../value/README.md)); `factory start` ([attended lane](../../attended-lane/README.md)).

## 3. Increment ladder

Each step is usable alone. "Ring 0" is our own factory ([operator model](../../operator-model/README.md), Releases).

| Step | Adds | Designs, decisions | Exit check |
|---|---|---|---|
| **v0.1 Loop** (C1–C4, C6, C7, C9) | §2 | decisions 6, 23, 24, 47; security 1–5 | Five real changes merged, each with a key, run link, review brief and tier. A branch that edits `.claude/settings.json` is refused at start. `kill` ends a run. No forge token is found in the VM. A run past its timeout fails with its branch exported |
| **v0.2 Full line** (C1, C2, C6, C7) | Spec route with parked questions: waiting ends the VM session, and the run resumes from its branch. Crash requeue. `factory start` with its takeover check, and the `session` lane's `maxOpenPRs`. MCP OAuth. Core as a pinned pack, with `validate`, `install --frozen` and the lock. `core:onboard` on a second repo | runtime; decisions 48, 54; onboarding §1, §4; spec, Packs | The second repo goes live only through merged onboarding PRs. A run survives a service restart. The takeover check stops on an `AGENTS.md` written in the sandbox. `--frozen` fails on a tampered pack |
| **v0.3 Gates and observation** (C2, C3, C9, C11) | `raise`, with caps and its evidence re-run. `code-health` in `require`. Auto-merge for `docs/**` at level 4, with the coverage rule. Security events exported to Langfuse. Weekly digest. `explain`. Text expiry after 30 days. **H5** | agent requests; decisions 13, 26, 27, 34, 44–46; [business](../../business/README.md) §4 | H5 recorded: 4 weeks, one vendor, 10+ changes. A red `code-health` forces full review. Langfuse holds no text. The digest shows `unverified` only as a count |
| **v0.4 Sandbox and egress** (C4, C5) | The `docker` adapter with E2B Embed. Containment candidate A: commands run through an MCP tool into the microVM. The PoC VM's only exit is a proxy that passes model and login hosts. The egress conformance suite | runtime spike 1, invariants 1–10; model access; decisions 18, L3 | A hostile worktree cannot print the login, or the failure is recorded in the exception row. Escape tests are denied. With no KVM, runs fail closed |
| **v0.5 Key route** (C3–C5, C10) | An API key injected by Envoy, after the hostile test. Count mode first, then usage mode. `maxBudgetUsd`, the monthly cap with its reserved fifth, and `prices`. The harness pinned by digest. Personal mode ended: the PR, sign-out, VM deleted, exception row closed | identity; L4; cost invariants 1–3; decisions 35, 41, 47 | One month of ring 0 on the key route. A run stops at its cap. At 80%, scheduled work queues. `seat` is refused. A sandbox cannot exfiltrate the key |
| **v0.6 Launch-ready** (vision §8 step 2) | Install on a KVM VM in a client cloud account, with the client's own App. Credential registry. Encrypted dump with a tested restore. Health endpoint, pages, every kill-switch level, host grants. Full onboarding with the value baseline. Heartbeat. Tracker door and release step. `sre` lane B (decision 50). `replay`. Release rings. Compliance kit; counsel and broker | decisions 16, 18, 27, 36–38, 42–44, 50, K1; onboarding; delivery; value; compliance | A dry-run install in an account we own, from onboarding to the first merge. Restore and kill drills pass. One heartbeat and one value judgement match hand counts. Counsel and broker letters on file |
| **v1.x Full design** | On a named need: chat (J3); `ask`, curator; security pack; shadowing; `core:new-product` (A1); campaigns, `migrate` (A3); OpenRouter; `k8s`, Line B; OpenBao, SPIRE, Presidio; multi-app | context; security, Proactive; shadowing; new-product; decisions 29, 30, 39, 40; vision §8 steps 3–5 | Each item passes its design's values check |

v0.4 may precede v0.3 to cut the owner's account risk. v0.5 turns urgent on a "no" from Anthropic (K4a) or a client near signing.

## 4. Spikes and unknowns

| Spike | Question | Source | By |
|---|---|---|---|
| PoC-1 | Which permission mode runs a narrow tool list headless | model access | v0.1 |
| PoC-2 | Whether hooks or settings written mid-run load. Can a user-scope or `--settings` file, `--add-dir`, or a deny rule on `.claude/**` stop them? | model access | v0.2 |
| PoC-3, 4 | Login unreadable (candidate A or B). Does the CLI work behind the proxy, and which hosts does it need? | model access | v0.4 |
| RT-1–3 | E2B Embed or gVisor locked to Envoy; how the service drives E2B; a Mac via a Linux VM. Cold resume and host size. Queue library; devcontainer build | runtime; execution | v0.4–v0.6 |
| ID | Envoy TLS and per-path injection; the alpha `credential_injector` against a hostile sandbox | identity; L4 | v0.5 |
| TEL-1–5 | Streamed `usage` read in Envoy (also cost spike 1); root-span rendering; level filter; prices; backdated spans | telemetry; cost | v0.3, v0.5 |
| MA | A subscription token is rejected as a key; OpenRouter names the provider | model access | v0.5 |
| AG-1–3 | Held-out tests with no model; old commits install under the 7-day release age; four harnesses run headless | agents | v0.5 |
| CH-1 | The base-to-head comparison for one linter | code health | v0.3 |
| COST-2, DEL-1, 2, VAL-1 | Review minutes against hand timing; the tracker door; one heartbeat and one value judgement by hand on our own factory | cost; delivery; value | v0.6 |
| OPS, COMP, SH | Host grant, `pam_exec` hook; sheet under `.factory/`, snippet scan; shadowing's STT and OCR | operator model; compliance; shadowing | v0.6, v1.x |
| H5 | Whether a vendor policy file in observe mode carries our tiers | business §4; decision 45 | v0.3 |

**Unknowns the designs leave open**
1. **Harness pin or the unmodified CLI.** Agents invariant 2 wants a digest pin with auto-update off; decision 47 says "unmodified". Proposal: record the version on the run row and turn auto-update off in user scope. The owner confirms.
2. **Where items live.** Signals keys items to the tracker; v0.1 keeps them in the service table. That is acceptable only because there is no client (value 9).
3. **Brief-tool auth before OAuth:** a run-scoped, read-only grant worth nothing if stolen.
4. **The service-to-VM channel.** It is root-equivalent (runtime 10). Which mechanism carries it, and how bundles move with no forge credential in the VM.
5. **When the CI check applies.** Onboarding puts it at level 3; identity and disagreement 2 say "before any autonomous lane". v0.1 applies it at level 2.
6. **Day-one harness.** Agents names OpenCode; the PoC uses `claude`. At v0.5, keep it on a key or replay to OpenCode.
7. **Diff coverage (decision 44).** Round 6 left only a pointer to a job template, and it needs a design before any auto-merge.
8. **"Own machine."** Is an always-on home desktop "a server"? It decides `schedule` lanes.
9. **K4a.** A "no" from Anthropic ends route `seat` for v0.1 to v0.4.
