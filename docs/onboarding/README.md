# Onboarding Codebases and Multiple Apps — Final Design

> Status: **final** · 2026-11-29 · From draft v0 and reviews A, B, C in `drafts/` · Evidence: [F-010](../../research/findings/F-010-onboarding-and-multi-app.md), S-220 to S-252 · Schema: [factory-as-code spec](../factory-as-code/README.md) · Example: [multi-app](../factory-as-code/examples/multi-app/.factory/factory.yaml)

## Summary
One skill, `core:onboard`, onboards any codebase: new or existing, any stack, any size. It detects, baselines, analyses history, assesses readiness, drafts context, and opens PRs that a human merges. The schema adds three App fields and seven Policy fields (`apps.<name>.triggers` and `readers`, `areas[].apps`, `mergeTiers.autoMerge.apps`, `dataBoundaries.deny` and `history`, `ceilings.models`). Everything else is Markdown and skills. One factory holds many apps. Shared context sits in the control repo. A cross-app change is one work item with one PR per repo.

## 1. The steps
One skill with fixed scripts, run under the Runner limits and `Policy.ceilings`. It first prints an estimate (files, commits, cost) and waits. Apps are onboarded one at a time.

| Step | Input | What happens | Output |
|---|---|---|---|
| **1. Detect** | Repo URLs | Scripts find languages, commands, CI, dev environment, generated paths, sub-apps. Ambiguity is asked, never guessed [S-240, S-241] | App entries, command list, exclude list |
| **2. Baseline** | Command list | Build and test **as found**. Tests run 3 times; differing results mean flaky. A red baseline never fails onboarding | Baseline: build status, failing and flaky tests |
| **3. Analyse history** | Git log, exclude list | Fixed tools compute aggregates (§2) | History aggregates |
| **4. Assess** | Baseline, aggregates, secret scan | Fixed criteria give a level per app (§4). Bad practices become gaps with proposed fix PRs | `onboarding-report.md`, proposed `Policy.apps` |
| **5. Draft context** | Steps 1–4 | `AGENTS.md` per app and area (commands, coupling, risks), shared system map and glossary, a `conventions` skill, a `verify-<app>` skill | Context drafts |
| **6. Onboarding PRs** | All outputs | Control-repo PR first: `factory.yaml`, policy, skills, report, shared context. Then one PR per app repo: `AGENTS.md` only. Hand-reviewable files only, under 400 lines per app [S-242] | An app is live when both PRs are merged |

A new codebase runs the same skill; step 3 is skipped. Nothing is applied silently.

**Prerequisites checked in step 1** ([decision log](../decisions/README.md), round 2): the host can deliver the Runner's `isolation` (a KVM host for `vm`; otherwise runs fail closed unless a policy allows `gvisor`); if the client's CI builds preview environments, the report offers to link them as review evidence, since the factory opens no live previews in v1.

## 2. History analysis
**What is computed** (per file, area and app; default window 24 months, 20,000 commits):
- **Conventions:** commit and PR style, change size, review wait, branch flow.
- **Hotspots:** files ranked by **change frequency**, then prioritised by **low code health**. Health is a complexity tool where the language has one, else file size. History alone gives churn, not complexity [S-247, S-248].
- **Coupling:** files that change together; across repos, by shared ticket ID [S-248].
- **Ownership:** top-owner share and number of **minor contributors** (under 5% of commits). Many minor contributors is the risk signal; a strong owner goes with fewer defects. A single owner is only a continuity risk [S-249]. Agents are minor contributors everywhere, so area owners review their changes.
- **Change risk:** large, widely spread changes are riskier [S-250]. Risk scores can raise review, never lower it.
- **Delivery baseline, per app:** from git and the forge: change size, PR open-to-merge time, merge frequency, revert and hotfix rate. Only with deployment events: DORA change lead time, deployment frequency, change fail rate [S-252]. The report says what could not be computed. Numbers are a "before", never targets.

**What it feeds:**
- Good practices go into the `conventions` skill.
- Bad ones become gaps with proposed fix PRs.
- Hotspots with low health or many minor contributors become suggested `Policy.areas` with `maxTier: full-review`.
- Areas with no owner become suggested `CODEOWNERS` gaps for a human to fill.

**Privacy rules:**
- Fixed tools only (git, no model). Identities are merged with `.mailmap`; bots and the factory's identity are excluded.
- Authors become pseudonyms before any model call.
- Reports name teams and areas, never people. Ownership is a count or a share.
- Routing uses `CODEOWNERS` and current teams only.

## 3. Data boundaries
Guardrails in `Policy`:
- `dataBoundaries.deny`: paths never checked out into a sandbox or sent to a model. An app that cannot build without them stays at level 1.
- `dataBoundaries.history`: `none`, `aggregates` (default) or `full`. Only `full` gives agents git history at run time [S-251].
- `ceilings.models`: the model tiers that may see this client's code.
- A fixed secret scan runs over history and every generated file, before any model call and before the PR opens. Findings are masked and listed by commit and path. They block the PR until acknowledged.
- `onboarding.secretScan.<repo URL>`: the owner's declared test fixtures for a repo whose tests need token-shaped text (fake GitHub, Slack or Stripe tokens). A finding in a declared path is counted as a fixture hit, by rule and count only, and does not block; the tree scan, the history scan and the onboard step's own `secret-scan` all apply the same list, and the service never takes the agent's word for it. Fail closed: A glob is allowed only when (1) it uses `A-Za-z0-9 . _ - @ + / *`, is relative, and has no empty, `.` or `..` segment; (2) it is not only wildcards; (3) it is narrow, one of: a test folder, a whole wildcard-free segment that is `test`, `tests`, `fixture`, `fixtures`, `golden`, `mock`, `mocks`, `fake`, `fakes` or `testdata` (case-insensitive, surrounding underscores dropped, so `__tests__/` counts); a test file name, a whole wildcard-free `.`/`-`/`_`-separated word of the file name that is one of those or `spec`, before a literal extension (`*.test.ts`, `*_spec.rb`, `*.fixture.json`; `test*`, `*fake*`, `*example*` do not count); a literal file path (no wildcard, the file name has an extension); or a fully literal folder chain, two or more folders with no `**` and no wildcard, and a file name with a literal extension (`core/.build/ahead-patches/*.patch`); (4) its file name is not a wildcard around one or two characters (`*i*`, `*_*`, `*.c`); (5) no segment could name `.env*`, `secrets`, `*.pem` or `*.key`, in any case. So `**/*.test.ts`, `packs/core/golden/**`, `core/.build/ahead-patches/*.patch` and `research/desk.html` pass; `src/**`, `*.ts`, `src/*.ts`, `config/**`, `*i*`, `core/packages/**/*.ts`, `**/spec/**`, `*fake*` and `test*` are refused. Private keys, live payment keys, files secret by name, and anything under `.env*`, a `secrets` folder at any depth, `*.pem` or `*.key` (in any case) block even inside a fixture path. In history, a blob is a fixture only when every path that ever held it is a fixture path, and the name rules run on every path. Two local policies naming the same repo are refused. The list is keyed by repo URL, not by app name, because the repo is not an app until its control pull request merges (`factory onboard` refuses a name that already has a Policy entry). It lives in the control repo's local policy (always human), with a required one-line `reason`; the onboarding report and `factory explain` show the globs, the reason and the hits.

## 4. Readiness gate
The service scores nothing. The skill computes a level from **fixed checks** and proposes `Policy.apps.<name>.triggers`. That field is the guardrail; a human merging it is the gate.

| Level | Criteria (all fixed checks) | Proposed |
|---|---|---|
| 1 Listed | Repo clones; secret scan clean or acknowledged | `request` (and `session`, always allowed), with `untested: true`: no auto-accept, no auto-merge; the report says changes may not be checked by tests |
| 2 Buildable | Build and test commands run in the sandbox; baseline recorded; `AGENTS.md` merged | `request`, checked by the app's tests |
| 3 Verifiable | No failing tests outside the quarantine list; CI runs on every PR; `CODEOWNERS` covers the app; smoke boot passes; CI credential check passes ([identity](../identity/README.md), including the four CI checks from [security](../security/README.md): on `factory/**` branches no secrets, a read-only token, no persistent self-hosted runner, previews only behind a protected environment) | + `backlog`, `schedule`, `alert`, `ci-failure`, `dependency-update`, `security-update` |
| 4 Trusted | Level 3; contract or end-to-end checks are required status checks | May be listed in `mergeTiers.autoMerge.apps` |

- Later runs must add **no new failures against the baseline**. Flaky tests are quarantined, never deleted.
- Readiness is necessary, not sufficient: merge tiers still decide every merge.
- Validation fails if a listed app has no `Policy.apps` entry.
- Level 1 takes requests (2026-12-15), so an app on any stack (docs only, or no test command found) is not a dead end. The Policy marks it `untested: true`, so no auto-accept rule accepts its briefs and auto-merge never merges it: a person accepts each brief and merges each pull request. Fix PRs can also run through `session`.
- One root `CODEOWNERS` line satisfies level 3; onboarding proposes it, so a solo founder is not held at level 2.

## 5. Apps
```yaml
spec:
  apps:
    web: { repo: https://github.com/acme/platform, path: apps/web }
    api: { repo: https://github.com/acme/api, environment: tools/dev/devcontainer.json }
```
Final fields: `repo` (required), `path`, `environment`. The service reads only these. Commands, the app graph and contracts are in `AGENTS.md`. Nothing is detected at run time; the lock stays packs-only.

One repo: `.factory/` lives in it. Several repos: `.factory/` lives in a small **control repo** [S-236]. Policies always come from its protected branch.

## 6. Many apps
- **Read:** a run reads its own app, plus apps that list it in `Policy.apps.<name>.readers`. Default: none. Shared context is the control repo declared as an app with `readers: ["*"]` [S-232].
- **Write:** only the work item's apps; one branch and one PR per repo [S-234].
- **Policy scope:** `areas[].apps` and `mergeTiers.autoMerge.apps` name apps. Paths are relative to the app root.
- **Cross-app change:** one work item, one plan, linked PRs [S-229, S-232]. The `core:plan` skill uses **expand, migrate, contract**: the provider adds, consumers move, the provider removes. Every step is compatible, so no ordering engine is needed.
- **Contracts:** Pact or OpenAPI-diff checks are the client's own CI checks, set as required status checks [S-235].
- **Stalled PR:** merged ones stay, the work item is flagged, nothing is auto-reverted.

## 7. Context
| Layer | Lives in | Written by |
|---|---|---|
| Shared (system map, glossary, decisions) | Control repo: `AGENTS.md`, `context/` | Agents draft by PR; owners certify by merging |
| Per app and area | `AGENTS.md` in the app repo | Same |
| Processes (conventions, verify) | `.factory/skills/` | Human-merged only; loaded for an app once listed in `apps.<app>.skills` (AU-8, [guide 07](../getting-started/07-optional-modules.md#skl-skills-per-app)) |
| Generated (repo map, history aggregates) | Service cache, keyed by commit | Skills; never committed |

Agents never write state under `.factory/`: it is always-human. Draft means an open PR; certified means merged. Each file records its source commit; a scheduled skill proposes refreshes ([context](../context/README.md)). Context loads per app, on demand [S-230, S-231], through every door (ADR-0003).

## 8. Large and legacy code
- Start at level 1 or 2; fix docs and tests first [S-220].
- Big migrations use the `migrate` skill: sample, tune, sweep, throttled by `maxOpenPRs` [S-227, S-228].

## 9. Deferred
Run-time detection; app graph fields; merge-order enforcement; service-side readiness scoring and automatic downgrade; named identities; code-intelligence and data-context packs; per-app merge-tier paths. Run lessons are no longer deferred: see [context](../context/README.md).

## 10. Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Readiness gates lanes | A, B, C | No scoring engine (B); a per-app trigger list in `Policy` (A), four levels | A red-baseline app must stay human-only (C) |
| Run-time detection, lock `apps` | A, B | Cut; the skill writes files | No detector code in the service |
| `tasks`, `provides`, `consumes` | B, C | Cut; `AGENTS.md` | Only agents read them |
| Agent-written `.factory/context/` | A, B | Moved out; generated facts cached | `.factory/**` is always-human |
| Policy paths across repos | A | `apps` on areas and auto-merge | Ambiguity failed open |
| Read-across too wide | C | `readers`, default none | Privacy hole beats thinness |
| Code sent to models | C | `dataBoundaries`, `ceilings.models` | Privacy hole |
| History identities | C | Pseudonyms; no named mode | Employee profiling |
| Secrets in history | C | Fixed scan blocks the PR | Safety hole |
| Red baseline | C | Recorded, not failed | Legacy code is often red |
| Cost bounds | B, C | Existing ceilings plus an estimate; no `onboarding` block | No new schema |
| Merge order | A, B, C | Expand-migrate-contract in a skill | "Consumers first" was wrong |
| Step order | A, B | Baseline before assess; one skill | Outputs connect |
| Hotspot, ownership, DORA | S-247 to S-252 | Corrected in §2 | Draft claims did not match sources |

Open questions: closed in the [decision log](../decisions/README.md).

## 11. On an OFS control repo (R1)

Since R1 the control repo's `.factory/` can be an Open Factory Spec tree ([the ASF profile](../factory-as-code/README.md)). The legacy kinds above (`Policy.apps`, `spec.apps`) then live in new places:

| Legacy | OFS tree |
|---|---|
| `spec.apps.<app>` and `Policy.apps.<app>` | `repositories[].x-asf.apps.<app>` in `factory.yaml` |
| `Policy.apps.<app>.triggers`, `readers`, `untested` | the same fields on that app entry |
| `mergeTiers.autoMerge.apps`, `dataBoundaries`, `ceilings` | `x-asf.policy` |
| `.factory/onboarding/<app>/onboarding-report.md` | `.factory/x-asf/onboarding/<app>/report.md` |

What changes in step 6, on an OFS tree:
- The control-repo PR is written by the settings writer, as one `addApp` edit. Comments and key order in `factory.yaml` are kept, and only the lines of the new app entry change.
- The PR may touch only these files under `.factory/`: `factory.yaml`, `x-asf/onboarding/<app>/report.md`, `skills/conventions/SKILL.md` and `skills/verify-<app>/SKILL.md`. Anything else is refused.
- `HANDOVER.md` is not written on this path, because the allowlist does not name it.
- Every check of the legacy path still runs: exactly one app added (inv-26), the level's triggers, `untested: true` exactly at level 1 and no other app moved (inv-77), the auto-merge list unchanged, `reviews` kept (decision 75), the secret and fixture checks, no hidden text, and the 400-line cap.
- The whole tree is validated as profile 1 before the PR opens.
- Branch, title, body and refusals are the same as on the legacy path. The service never merges the PR.

On a legacy control repo nothing changes. To move a control repo to OFS, run `factory migrate` (see [the runbook](../../core/README.md)).

