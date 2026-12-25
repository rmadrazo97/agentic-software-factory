# Factory as code: the ASF profile of the Open Factory Spec

The factory is defined by files in the control repo's `.factory/` folder. Since release R1 those
files are an **[Open Factory Spec](../ofs/README.md) (OFS) v0.1 tree**, read through the **ASF
profile 1**. Changes merge only by a pull request a person reviews. The service reads the tree at
the protected head of the default branch and applies it.

- **OFS** is an open format: workers, a blueprint of stages, skills, automations, runners and
  webhooks. ASF vendors the schemas and `SPEC.md` (see [docs/ofs](../ofs/README.md)).
- **Profile 1 restricts OFS.** Every tree ASF accepts is valid OFS 0.1. ASF refuses or narrows
  anything else. The OFS fields are an upper bound on what a run gets: secrets, egress, skills and
  repositories. No `x-asf` field can widen them.
- **`x-asf`** holds what only ASF needs. Profile 1 refuses every other `x-` key.
- The full design is [plan-ofs](../poc/plan-ofs.md). The decision is
  [draft decision 95](../decisions/drafts/ofs.md).

The legacy format (`apiVersion: asf.dev/v1alpha1`, kinds `Factory`, `Agent`, `Policy`, `Pack`) still
loads in R1. See [R1: the legacy format still loads](#r1-the-legacy-format-still-loads).

## Contents

- [Examples](#examples)
- [Layout](#layout)
- [The files](#the-files)
- [The x-asf blocks](#the-x-asf-blocks)
- [What profile 1 accepts](#what-profile-1-accepts)
- [Where ASF differs from OFS](#where-asf-differs-from-ofs)
- [The fixed blueprint](#the-fixed-blueprint)
- [Automations and triggers](#automations-and-triggers)
- [Skills](#skills)
- [The context management system](#the-context-management-system)
- [Packs and the lock](#packs-and-the-lock)
- [Secrets, bindings and trust anchors](#secrets-bindings-and-trust-anchors)
- [Owner review](#owner-review)
- [Operations and the emergency stop](#operations-and-the-emergency-stop)
- [The settings writer](#the-settings-writer)
- [Validate and explain](#validate-and-explain)
- [R1: the legacy format still loads](#r1-the-legacy-format-still-loads)

## Examples

Four examples sit in [`examples/`](examples/). A test (`core/packages/factory/src/examples.test.ts`)
and CI (`pnpm run validate:examples`) check each one.

| Example | What it shows | Verdict |
|---|---|---|
| [`hello-world`](examples/hello-world/.factory/factory.yaml) | What `factory init --no-lock` writes: one app, the core pack | valid |
| [`startup`](examples/startup/.factory/factory.yaml) | Two apps in two repositories, the visual pack, a local skill, Ask and a nightly context review | valid |
| [`multi-app`](examples/multi-app/.factory/factory.yaml) | Four apps in three repositories, plus five things profile 1 refuses | refused |
| [`pack`](examples/pack/ofs/pack.ofs.yaml) | An add-on pack's `ofs/` output, plus two files a pack may not ship | refused |

The examples are **lock-less** on purpose (`--no-lock`): a lock pins a real commit, and a doc should
not pin one. A lock-less tree validates, but every run fails the start check `lock`. See
[Packs and the lock](#packs-and-the-lock) for what a lock looks like.

Tests keep the examples in step with the code. `hello-world` must equal what `factory init` writes
(`core/packages/cli/src/examples-init.test.ts`). Each example's copied pack files and `blueprint:`
must equal what `factory install` writes from `packs/*` (`core/packages/factory/src/examples.test.ts`).
After a pack change, copy the changed files into the examples.

## Layout

The control repo's `.factory/` is the OFS root.

```text
.factory/
  factory.yaml                       # the OFS root, plus x-asf (apps, policy, models, deployment, operations)
  factory.lock                       # lock v2: where each vendored file came from (written by factory install)
  stages/<stage>.md                  # vendored: the kit text of a blueprint stage
  workers/<worker>/worker.md         # vendored: the agent card (body) and its x-asf
  workers/<worker>/skills/<pack>-kit-<s>/SKILL.md   # vendored: kit skills, composed into that worker's prompt
  skills/<s>/SKILL.md                # the skill library: your local skills and the vendored pack skills
  automations/<name>/automation.md   # what starts work
  runners/<name>.yaml                # the sandbox (exactly one)
  webhooks/<name>.yaml               # alert sources
  x-asf/kit/stdin.yaml               # vendored: the first user message per step kind
  x-asf/kit/triage-stdin.txt         # vendored: triage's request envelope
  x-asf/packs/<pack>/blueprint.yaml  # vendored: the pack's blueprint fragment
  x-asf/packs/<pack>/assets/**       # vendored: CI templates and onboarding scripts
  x-asf/onboarding/<app>/report.md   # written by the onboarding pull request
```

**Path rules.** Each breaks with a diagnostic code:
- At the root only `factory.yaml`, `factory.lock` and `README.md` may sit. Anything else is
  `unexpected-path`.
- Under `x-asf/` only lock-listed files and `x-asf/onboarding/<app>/report.md` may sit.
- `workers/<w>/` holds `worker.md` and `skills/**` only. `automations/<a>/` holds `automation.md`
  only. Runners and webhooks use the `.yaml` extension (`.yml` is `unexpected-path`).
- A local skill is one folder holding only `SKILL.md`. A vendored skill may also hold lock-listed
  files (the new-product skill's references).
- A stage file that is not lock-listed is `unknown-stage-file`.
- `scorers/` and `benchmarks/` are `unsupported-in-profile`. A `factory.yaml` below the root is
  `nested-factory-root`. Names that differ only in case are `case-duplicate`.
- A lock-less tree skips the lock-listed rules.

You edit `factory.yaml`, your automations, the runner, webhooks and local skills. You never edit a
vendored file by hand: `factory install` writes them, and with a lock apply refuses a changed one
(`vendored-file-changed`). A lock-less tree has no hashes, so an edit there is not caught.

## The files

### `factory.yaml`

The root. From [`startup`](examples/startup/.factory/factory.yaml), shortened:

```yaml
schemaVersion: "0.1"
name: startup
codeForges: [github]
repositories:
  - owner: acme
    name: storefront
    x-asf:
      apps:
        web:
          path: apps/web
          triggers: [request, schedule, ci-failure]
          readers: [console]
          skills: [checkout-flow, "visual:flow"]
networkPolicy:
  allowedHosts: []
  x-asf: {packageMirrors: true}
workerDefaults:
  harness:
    type: claude-code
    model: tier/coding-mid
    auth: {source: environment}
    x-asf: {version: 2.1.30}
  runner: sandbox
  x-asf:
    limits: {maxTurns: 60, timeoutMinutes: 45}
blueprint: { ... }          # written by factory install; see "The fixed blueprint"
x-asf:
  profile: 1
  packs:
    core: {git: "https://github.com/rmadrazo97/agentic-software-factory", ref: v0.9.0, path: packs/core}
  models:
    provider: anthropic
    tiers: {tier/coding-mid: fake-model-id}
  policy: { ... }
  operations: {dailyRunCap: 200, liveSteps: 1}
```

| Key | Profile 1 rule |
|---|---|
| `schemaVersion` | `"0.1"` (quoted) |
| `name` | a DNS label |
| `codeForges` | omitted or `[github]` |
| `repositories[]` | each holds at least one app under `x-asf.apps` |
| `secrets` | the catalogue of every secret name the tree uses. Listing a name grants nothing |
| `networkPolicy` | required. `allowedHosts` is the run's egress allowlist, within `ceilings.allowHosts` |
| `integrations[]` | only `type: slack`, at most once |
| `workerDefaults` | `harness` only (not `model`). `harness.type: claude-code`. `harness.model` is a tier from `x-asf.models.tiers` |
| `workerDefaults.secrets` | the secret names behind every app's `credentials`, sorted. ASF narrows it per run to the run's app |
| `blueprint` | equal to the vendored fragments (see below) |
| `x-asf` | the ASF blocks (see below) |

### `workers/<w>/worker.md` (vendored)

An agent card: YAML frontmatter, then the prompt body. The set of workers is exactly what the
pinned packs provide. You cannot add a local worker.

```markdown
---
description: Reads one app for review debt worth a person's time, and raises it with evidence.
x-asf:
  pack: review-kit
  agentRef: review-kit:reviewer
  tools: [raise]
---
# Reviewer
...
```

### `stages/<stage>.md` (vendored)

The kit text of one blueprint stage. Several stages may share one file (`fix.md` serves `fix`,
`conflict-fix`, `event-fix` and `event-conflict-fix`).

### `automations/<name>/automation.md`

What starts work. Frontmatter only; the body must be empty. Exactly one trigger. It targets a stage.

```markdown
---
displayName: Nightly context review
triggers:
  - provider: schedule
    event: cron_fired
    schedule: {name: context-review, cron: "0 3 * * *"}
stage: context-review
x-asf: {lane: scan, maxOpenPRs: 1}
---
```

See [Automations and triggers](#automations-and-triggers).

### `runners/<name>.yaml`

The sandbox. Exactly one file, the one `workerDefaults.runner` names.

```yaml
description: "The run sandbox (local mode: one Lima VM per live slot)."
platform:
  os: linux
  linux:
    dockerImage: asf-local-vm
```

`dockerImage` is an identity string, never pulled. In local mode it is `asf-local-vm`. In cloud mode
it is `<templateId>@<templateDigest>` of `x-asf.sandbox`.

### `webhooks/<name>.yaml`

An alert source. See [Automations and triggers](#automations-and-triggers).

### `skills/<name>/SKILL.md`

A skill: frontmatter with exactly `name` (equal to the folder) and a one-line `description`, then
text. See [Skills](#skills).

## The x-asf blocks

Each block has a JSON Schema in `core/packages/factory/schemas/x-asf/`. Unknown keys are refused.
Most fields moved verbatim from the legacy kinds, so their meaning is unchanged.

| Where | Schema | Fields |
|---|---|---|
| `factory.yaml` `x-asf` | `factory.x-asf.schema.json` | `profile` (always `1`), `packs`, `skills`, `models`, `nextRunner`, `policy`, `deployment`, `operations` |
| `repositories[].x-asf` | `repository.x-asf.schema.json` | `apps` |
| `workerDefaults.harness.x-asf` | `harness.x-asf.schema.json` | `version` (exact), `digests` |
| `workerDefaults.x-asf` | `worker-defaults.x-asf.schema.json` | `limits` (`maxTurns`, `timeoutMinutes`, `maxBudgetUsd`) |
| `networkPolicy.x-asf` | `network.x-asf.schema.json` | `packageMirrors` |
| `integrations[].x-asf` | `integration.x-asf.schema.json` | `history`, `door` (the team chat door) |
| worker frontmatter `x-asf` | `worker.x-asf.schema.json` | `pack`, `agentRef`, `tools` |
| blueprint stage `x-asf` | `stage.x-asf.schema.json` | `compose` |
| automation `x-asf` | `automation.x-asf.schema.json` | `lane` (`request`, `session`, `ask` or `scan`), `maxOpenPRs` |
| runner `x-asf` | `runner.x-asf.schema.json` | `isolation` (`vm`, `gvisor`, `container`), `sandbox` |
| webhook `x-asf` | `webhook.x-asf.schema.json` | `kind`, `app`, `lane`, `caps`, `fields`, `maxBodyBytes`, `perHour`, `windowSeconds`, `replayRetentionHours` |
| `x-asf.operations` | `operations.schema.json` | see [Operations](#operations-and-the-emergency-stop) |
| `x-asf.deployment` | `deployment.schema.json` (for docs) | the settings half of the old `deploy:` block |

### Apps (`repositories[].x-asf.apps.<app>`)

| Field | Meaning |
|---|---|
| `path` | Subfolder in a monorepo. Default: the repository root |
| `triggers` | What may start work on this app: `backlog`, `schedule`, `request`, `alert`, `ci-failure`, `dependency-update`, `security-update`. `session` is always allowed and not listed |
| `readers` | Apps whose runs may read this app's repository. `"*"` means all |
| `credentials` | Names of run credentials (`x-asf.deployment.credentials`) runs on this app may use. Names only |
| `skills` | Skill refs for this app, after the factory-wide `x-asf.skills` |
| `tracker` | `issues`: the app repo's own GitHub issues |
| `toolchains` | `node`, `rust`, `rustComponents`, `packages`, `postgres` |
| `maxParallelRuns` | At most this many runs of the app at once |
| `reviews` | `required` (default) or `optional` (decision 75). With `optional`, the CI check (and apply, for the control repo) accepts a CODEOWNERS without `* @owner` when owner-only rules cover `.factory/`, `.github/` and `CODEOWNERS` and the branch still requires code-owner review |
| `display.color` | The app's colour in the console: `blue`, `green`, `orange`, `violet`, `rose`, `slate`, `amber` or `teal`. Text for people; it decides nothing. Absent: the console picks one |
| `display.name` | The app's name for people in the doors, for example `Get Rusty` for the app `getrusty`. Trimmed, 1 to 60 characters, no control characters. Text for people; it decides nothing. `/v1/config` serves it folded (NFKC, invisible characters removed) and masked, so `™` becomes `TM` and a phone number `[phone]`; a name the mask puts out of shape (over 60 characters) is not served. Absent: the doors show the app's id |
| `related` | Other apps of this factory that share context with this one for planning |

The app root is the repository plus `path`.

`display.name` is set as code only: onboarding does not set it (`factory onboard` and the MCP
`onboard` tool take the colour and related apps, not the name). Add it to the app's entry in a
control-repo pull request:

```yaml
        getrusty:
          triggers: [request]
          display:
            name: Get Rusty
            color: rose
```

`related` names apps this factory lists, never the app itself, each once; `factory validate` refuses
anything else (`guardrail.app-related`). It is two-way: list it on one side, and every reader treats
the pair as related both ways (`factory config` and `/v1/config` show it on both apps). Onboarding
can set both: `factory onboard <repo> --name <app> --color teal --related web,api` (the MCP `onboard`
tool takes `display.color` and `related`). They ride on the estimate you accept, and the control-repo
pull request writes them into the new entry:

```yaml
repositories:
  - owner: acme
    name: shop
    x-asf:
      apps:
        shop:
          triggers: [request]
          display:
            color: teal
          related: [web, api]
```

### `x-asf.models`

| Field | Meaning |
|---|---|
| `provider` | The one model provider, for example `anthropic` |
| `tiers` | Tier → exact model ID (`tier/coding-mid: <model id>`) |
| `prices`, `monthlyBudgetUsd` | Price rows and a monthly budget (key route) |
| `seat.extraUsageOffConfirmedAt` | The owner's attestation for the seat route. A protected setting |

The plan (`seat` or key) is not a field. It follows `workerDefaults.harness.auth`:
`{source: environment}` is the seat route, `{source: secret, secretName}` the key route.

### `x-asf.policy`

The guardrails. One block now, not several policy files, so nothing combines across files.

| Field | Meaning |
|---|---|
| `levels.{ship,build,propose}` | Removed: GitHub's repo roles replace the levels, and these lists give nobody a right. While `access.fromGitHub` is off, an old config that still sets them loads, and only the configured owner may act. With it on, they are refused. Do not write them in a new config |
| `areas[]` | `{apps, paths, maxTier}`: `maxTier: full-review` puts every change to these paths under full review. `ship` and `build` are refused: nothing reads an area's own teams |
| `mergeTiers.autoMerge` | `{apps, paths, maxLines, require, mode}`: what may merge with no human |
| `mergeTiers.approveMerge` | `{maxLines, require}`: what may merge with one click |
| `ceilings` | Upper bounds: `tools`, `models`, `egress`, `allowHosts`, `maxTurns`, `maxBudgetUsd`, `timeoutMinutes`, `maxOpenPRs`, `maxRaisedPerDay`, `maxOpenRaised`, `isolation`, `alerts`. Checked, never clamped |
| `dataBoundaries` | `deny`: paths never read into a sandbox or model. `history`: `none`, `aggregates` (default) or `full` |
| `packs.allow` | Trusted pack sources (git URL patterns) |
| `onboarding.secretScan.<repo URL>` | `{fixtures, reason}`: secret-scan fixtures for a repo being onboarded |
| `ciRunners.<repo URL>` | `{labels, reason}`: self-hosted CI runner labels the credential check accepts (draft decision 94) |
| `autoAccept`, `acceptFromTracker`, `autopilot`, `autoMergeMaxRisk` | Standing accept rules and the autopilot preset |
| `decisionDoors` | Doors where the owner may decide: `cli`, `console`, `mcp`, `chat` |
| `fixSteps`, `conflictSteps`, `followUpOnExhausted` | Fix and conflict step budgets per run |
| `reviewAgent` | The read-only review agent after verify |
| `learn` | The learning switch |
| `context.autoMerge` | How the curator's context pull requests merge. Absent or `false`: a person merges them. `true`: the factory merges a context-only one when every guard holds (see [the context management system](#the-context-management-system)) |
| `remoteMcp.text`, `remoteMcp.write` | What the remote MCP door serves to a normal Claude chat. Both absent or `false`: three read tools with fields only. `text`: the read tools answer in full. `write`: the run-control tools too (see `core/README.md` §5.9) |
| `access.fromGitHub` | GitHub roles decide who may do what (`core/README.md` §5.8). It reaches the effective policy only when `true`. Absent or `false`: the configured owner holds every right, and people with write access to the control repo may accept, retry and stop runs. An old config that still sets `levels` leaves only the owner acting. OFS only: a legacy tree cannot set it |
| `access.remoteDecisions` | Reserved: checked and kept, but nothing acts on it. Whether the owner may decide at the console's remote address is set by the `decisions` block of the console's own `remote.yaml`. OFS only: a legacy tree cannot set it |

The detailed rules for `onboarding.secretScan` globs and `ciRunners` labels are unchanged. See
[onboarding](../onboarding/README.md) §3 and [declared CI runners](../decisions/drafts/declared-ci-runners.md).

### `x-asf.deployment`

The settings half of the old `service.yaml` `deploy:` block: `mode`, `clientWork`, `environment`,
`credentials` (run credentials, each naming a `secret`), `tracker`, `channel`, `pages`, `image`,
`dump`, `depWatch`, `accept`, `redactor`, `modelAccount`, `meter`, `openrouter`, `spikeS3` and the
proxy's `envoyDigest`. Where the old key named a place on this machine, it moved to `host.yaml`
instead. Schedules, Ask and hook sources became automation and webhook files.

## What profile 1 accepts

Every leaf of every OFS and `x-asf` schema is in one of three classes: **enforced**, **inert**
(text for people) or **refused**. A leaf with no class is refused. The table is
`core/packages/factory/src/profile-table.ts`; the full list is plan-ofs §6.2.

The main refusals (`unsupported-in-profile` unless named):

| Refused | Why |
|---|---|
| any `x-` key other than `x-asf` | `foreign-extension`: fail closed |
| `mcpServers` (factory and workers) | no MCP servers in runs |
| `networkPolicy.deniedHosts` | egress is an allowlist |
| `repositories[].deferred` | repositories are mounted per app `readers` |
| `workerDefaults.model`, `harness.reasoningLevel` | write `harness`; no reasoning level on this route |
| `cloudProviders`, `scorerDefaults`, `scorers/`, `benchmarks/` | not built |
| worker `model`, `harness`, `runner`, `secrets`, `networkPolicy`, `spawnableBy` | no per-worker overrides |
| automation `worker`, `model`, `harness`, `runner`, `secrets` | automations target stages only |
| runner `instanceShape`, `setupCommands`, `platform.mac`, `capabilities` | toolchains come from the app |
| GitHub, Slack, Linear and Jira triggers | not in the trigger vocabulary |

[`multi-app`](examples/multi-app/.factory/factory.yaml) shows five of these refusals.

## Where ASF differs from OFS

The deviation register. Each row has a key in `factory explain deviations`.

| OFS says | ASF profile 1 does | Why |
|---|---|---|
| `skills/**` reaches every worker | a skill reaches a worker only when attached | skill text must not reach triage unasked |
| the foreman is an agent | the foreman is the deterministic service; its body and `stages/merge.md` are never sent to a model | the pipeline is deterministic |
| `when` is prose a worker judges | `when` is an `asf:` key bound to a predicate | the pipeline is deterministic |
| automations may target workers; the body is the prompt | stage targets only; the body is empty | no free text appended to runs |
| factory `secrets` are granted to runs | a catalogue; grants come from `workerDefaults.secrets`, narrowed per app | least privilege |
| `auth.source: environment` means environment variables | the seat proxy supplies the credentials | the seat route |
| non-deferred repositories are cloned | mounted per app `readers` | narrower |
| the runner `dockerImage` boots the sandbox | an identity string, never pulled | Lima VM or E2B template |
| stage `inputs`/`outputs` bind data | documentation only | the engine's records carry data |
| prompt text lives in OFS slots | stdin envelopes live in `x-asf/kit/` | they are user-message data |

Warp's runtime cannot load ASF trees: it reads `v1alpha1` and rejects `x-` keys. ASF builds no
importer or exporter.

## The fixed blueprint

The blueprint **describes** the factory's deterministic pipeline. It is never sent to a model, and
you cannot change it. `factory install` writes it as the union of the pinned packs' fragments
(`x-asf/packs/<pack>/blueprint.yaml`). Apply compares it with that union and refuses a difference
(`blueprint-differs`). Text fields (`displayName`, `description`, `inputs`, `outputs`, gate
`prompt` and `outputs`) are not compared.

The core pipeline, as `factory install` writes it at v0.9.0:

| Stage | Worker | Next stage, when |
|---|---|---|
| `triage` | triage | gate `accept` (`asf:no-standing-accept-rule`); then `end` (`asf:declined`), `triage` (`asf:change-requested`), `spec` (`asf:route-spec-or-program`), `build` (`asf:route-direct-or-brief`) |
| `spec` | spec | gate `accept-spec` (`asf:criteria-changed`); then `end` (`asf:declined`), `spec` (`asf:questions-asked`), `verify` (`asf:route-program`), `build` (`asf:spec-settled`) |
| `build` | implement | `verify` |
| `verify` | verify | `end` (`asf:pull-request-merged-or-closed`), `event-conflict-fix`, `conflict-fix`, `event-fix`, `fix`, `end` (`asf:checks-failed-no-fix-steps-left`), `merge` (`asf:checks-passed`) |
| `fix`, `conflict-fix` | implement | `verify` |
| `review` | review | `event-fix`, `fix`, `merge` (`asf:review-done`) |
| `merge` | foreman | gate `approve-merge` (`asf:merge-tier-needs-human`); then `end`, `verify` (`asf:head-moved`), the fix stages, `review` (`asf:review-agent-on`), `end` (`asf:service-merged`) |

**Entry stages** have no edge into them. An automation or the service starts them:

| Stage | Worker | Started by |
|---|---|---|
| `session` | session | the session automation |
| `ask` | answer | the ask automation |
| `context-review` | curator | a schedule automation |
| `onboard` | onboard | `factory onboard` |
| `event-build`, `event-fix`, `event-conflict-fix` | sre | `ci-failure`, `dependency-update` and `security-update` events |
| `scan-*` | the add-on's workers | a schedule or webhook automation (security pack) |

The `asf:` keys are a closed list in `core/packages/factory/src/predicates.ts`, each with a
description. A service test binds every key to an engine transition.

**Prompts.** Each stage's `x-asf.compose` lists the fixed kit: `prompt` (the stage file), `body`
(the worker card) and `skill:<name>` (a worker skill). Runtime additions stay in service code: app
skills, visual skills, the new-product skill, the raise skill, the checks rule, the sre card for
event runs and the stdin envelopes. `factory explain blueprint` lists them per stage.

## Automations and triggers

Each automation has exactly one trigger and an `x-asf.lane`. The lane fixes the trigger and the
target.

| Trigger (`provider` / `event`) | Lane → stage | How many |
|---|---|---|
| `asf` / `request_received` | `request` → `triage` | exactly one, named `development` |
| `asf` / `session_started` | `session` → `session` | at most one |
| `asf` / `question_asked` | `ask` → `ask` | at most one; present and enabled = Ask is on |
| `schedule` / `cron_fired` | `scan` → `scan-*` or `context-review` | any; at most 16 enabled |
| `webhook` / `received` | `scan` → `scan-*` | any |

- **Filters** are plain lists. `filter.apps` must name existing apps.
- **Schedules:** `schedule: {name: <automation name>, cron: "<5 fields>"}` in UTC. No `@daily`
  descriptors. At most once an hour.
- **`enabled: false`** turns a scan or ask automation off. The `development` and session automations
  cannot be turned off this way (`automation-enabled-unsupported`); delete the session automation to
  turn sessions off.
- **App triggers still gate runs.** `request` allows `asf/request_received`, `schedule` allows
  `schedule/cron_fired`, `alert` allows `webhook/received`. `ci-failure`, `dependency-update` and
  `security-update` come from the service's event polling, with no automation.

**Webhooks.** A `webhooks/<name>.yaml` file is an alert source:

| OFS field | Profile 1 |
|---|---|
| `authMode: signature` + `signatureScheme: asf-alert-hmac-sha256` | HMAC, kind `alert` |
| `authMode: signature` + `signatureScheme: github-hmac-sha256` | HMAC, kind `github` |
| `authMode: token` | token, kind `alert` only |
| `authMode: url-token` or another scheme | refused (`webhook-auth-unsupported`) |
| `secretName` | needs a host binding with `use: hook` |
| `x-asf` | the legacy hook source's fields, bounded by `x-asf.policy.ceilings.alerts` |

An alert source is served only when three things hold: its webhook file is enabled, the host binds
its secret with `use: hook`, and some app's `triggers` has `alert`. An unbound secret turns off that
source only. The listen address is `host.yaml hooks.listen`.

## Skills

A skill under `skills/` reaches a worker **only when attached** (a deviation from OFS):
- through `x-asf.skills` (every app) or an app's `skills`, for the spec, build, fix, verify and
  review steps;
- `visual-*` skills attached to an app also reach triage and spec;
- `core-raise` reaches a worker only through its `raise` tool, and `core-checks` only build and fix
  steps;
- `security-*` skills reach only their stage's `compose`.

Worker skills (`workers/<w>/skills/<pack>-kit-<s>/`) reach only their own worker.

**Refs:** a bare name (`checkout-flow`) is `skills/checkout-flow/SKILL.md`. `core:verify` is the
core pack's `skills/core-verify/`. `<pack>:<name>` is an add-on pack's skill. A local name may not
start with a pack's prefix (`reserved-skill-prefix`).

**Limits (unchanged):** at most 8 attached; a local skill at most 16 KiB, 48 KiB in total; text
only. `factory validate` notes each local skill as `skill-loaded` or `skill-not-loaded`.

## The context management system

Skills are text the owner attaches in `.factory/`. The **notes** are different: each app keeps them
in its own repository, so they travel with the code. They are not part of the OFS tree.

- **Where.** `AGENTS.md` and Markdown files under `context/` hold the app's rules and decisions.
  `context/recent/` holds recent answers and learned lines: hints, not rules.
- **Read.** Triage gets the notes as input, read at the protected branch; when room runs out, a note
  goes in as its title and first sentence. A private app's notes are given only when the item's
  issue repository is private too. Spec, build and fix read `context/` (not `context/recent/`).
  Verify, and the review agent when it is on, read them before they judge; no note loosens a check.
  `factory status <key>` has a `notes:` line.
- **Grown.** A build or fix may report up to three `learned` lines. The service writes them into the
  run's own pull request, in `context/recent/<accept date>-<key>.md`.
- **Approved.** A note reaches the main branch only through a pull request the owner merges. The
  pull request body shows the learned lines, and lists any other note the run changed.
- **Curated, manually or automatically.** The scheduled curator (`core:context-review`) proposes small
  context edits, and with `learn` on a `context/lessons.md`, each in its own pull request. Who merges
  them is one setting, `x-asf.policy.context.autoMerge` (legacy `policy.spec.context.autoMerge`):
  absent or `false`, a person; `true`, the factory, at the curator's next scheduled run, when every
  changed path is `AGENTS.md` or `context/**` (never `.factory/**` or `.github/**`), the curator's
  size caps hold (one file, 20 lines added plus deleted; a lessons file 40 lines), checks are green, the pull
  request is mergeable, its head is the one the curator published, and the repo is review-optional
  (decision 75). The merge is logged as `merge.auto` mode `context`, naming the agent and the
  setting. See [context](../context/README.md) "How context learns".
- **Seeded.** Onboarding may add `context/product.md` and `context/terms.md` to the app pull request,
  beside `AGENTS.md`. Each is a new file only, at most 80 lines and 16 KB, written from facts read in
  the repo. Any other `context/` file refuses the step. For an app onboarded before that, one plain
  `factory request --app <app> "Seed the context management system: add context/product.md and
  context/terms.md …"` adds them.

## Packs and the lock

A pack is a git repository whose `packs/<name>/ofs/` and `x-asf/` folders are built from its
sources. `factory install` vendors them into `.factory/`:

| In the pack | In `.factory/` |
|---|---|
| `ofs/<x>` | `<x>` |
| `ofs/blueprint.yaml` | `x-asf/packs/<pack>/blueprint.yaml` |
| `x-asf/kit/*` | `x-asf/kit/*` |
| `x-asf/assets/**` | `x-asf/packs/<pack>/assets/**` |

`ofs/pack.ofs.yaml` is the manifest (see [`pack`](examples/pack/ofs/pack.ofs.yaml)). Install refuses
any file its `provides` does not cover.

**Packs cannot govern.** A pack may ship workers, worker skills, pack skills, stage files, its
blueprint fragment, the core kit and assets. It may not ship automations, runners, webhooks,
`factory.yaml` keys, policy, or edges into core stages. Install and apply refuse any of these with
`pack-cannot-govern`. Only an automation or an app `skills` entry a person writes turns a pack's
content on.

**Which packs load:** `core`, and the add-ons `security`, `new-product` and `visual`. Any other pin
is refused (`lock-pack-pin`). Each pin is a tag `vX.Y.Z` or a full commit SHA, never a branch. Its
`git` URL must pass `x-asf.policy.packs.allow`.

**Lock v2** (`factory.lock`), written only by `factory install`:

```yaml
lockVersion: 2
packs:
  core:
    git: https://github.com/rmadrazo97/agentic-software-factory
    ref: v0.9.0
    path: packs/core
    commit: <40-hex>
    contentHash: sha256:<hex>
    files:
      workers/triage/worker.md: sha256:<hex>
      stages/triage.md: sha256:<hex>
      x-asf/packs/core/blueprint.yaml: sha256:<hex>
      x-asf/kit/stdin.yaml: sha256:<hex>
      # ... every vendored file
```

- `factory install --update` fetches each pin, checks it, writes the vendored files, the
  `blueprint:` and the lock. It never overwrites or deletes a file the lock does not list
  (`install-would-overwrite-local`).
- `factory install --frozen` does the same checks and writes nothing. It fails on any difference.
- **At apply** the service checks every lock-listed file against its hash, the lock against
  `x-asf.packs`, the blueprint against the fragments, and fetches each pin again to check it
  upstream (`vendored-upstream-mismatch`).
- **A lock-less tree** skips those checks, but every run fails the start check `lock`.

## Secrets, bindings and trust anchors

Everything that changes what the factory does is code. The host file, `host.yaml`
(`~/.config/asf/host.yaml`; per instance `~/.config/asf/instances/<n>/host.yaml`), keeps only three
things:

| Kind | Examples | Rule |
|---|---|---|
| **Bindings** | `postgres`, `ports`, `vm`, `harnessBinaryPath`, `mirrorRoot`, `githubApp`, `listen`, `hooks.listen` | where this machine keeps something |
| **Trust anchors** | `controlRepo`, `owner`, `organisation`, `oauth` (including `oauth.mode`), `trust.*` | what the control repo must not assert about itself |
| **Secret bindings** | `secrets.<NAME>` | where a secret's value is, and what it is for |

**The binding test.** A key belongs in `host.yaml` only if it is a location (changing it can stop
the factory or a module, but never widens what a run may reach) or a trust anchor. A behaviour key
in `host.yaml` is refused with `moved-to-code`, naming where it goes.

```yaml
controlRepo: acme/factory-control
owner: {login: octo-owner, id: 1001}
trust:
  pageOrigins: ["https://pages.example.com"]
secrets:
  NPM_READ_TOKEN:         {file: /home/fake/.config/asf/keys/npm-read, use: run, hosts: [registry.npmjs.org]}
  ANTHROPIC_API_KEY:      {file: /home/fake/.config/asf/keys/anthropic, use: model}
  GITHUB_APP_PRIVATE_KEY: {file: /home/fake/.config/asf/github-app.pem, use: github-app}
  ALERT_SIGNING_KEY:      {env: ASF_ALERT_SECRET, use: hook}
```

Each binding names exactly one of `file`, `env` or `secretRef`, and a `use`. **Uses:** `run`,
`model`, `hook`, `sandbox`, `dump`, `github-app`, `oauth-app`, `slack-bot`, `slack-app`,
`slack-oauth`, `door-cli`, `door-slack`, `door-slack-team`.

**Code names a secret only in a slot of the matching use:**

| Code slot | Use |
|---|---|
| `x-asf.deployment.credentials[].secret` | `run`; the credential's `host` must be in the binding's `hosts` |
| `workerDefaults.harness.auth.secretName` | `model` |
| `webhooks/*.yaml` `secretName` | `hook` |
| `x-asf.deployment.dump` credentials | `dump` |
| the runner's sandbox key | `sandbox` |

- The service-secret uses (`github-app`, `oauth-app`, `slack-*`, `door-*`) can never be named by
  code.
- A wrong use is `secret-use-mismatch`. A credential host outside `hosts` is
  `secret-host-not-allowed`.
- A destination in code (a dump sink, a page origin, an image repository, a model upstream) must be
  inside the matching `trust.*` list, or it is `outside-host-trust`.
- No secret value may appear in the tree. The secret scan reports `secret-in-tree` with the path
  only, never the value.
- **Start check `secrets-bound`:** an unbound model secret is an error. Any other unbound name turns
  off only its module or credential, with a notice.

## Owner review

- `.factory/**` is always human: no run can change it, and the service never merges it.
- **Protected settings** (the deployment mode, the sandbox template, digests, the dump sink, pages,
  the image, attestations) are ordinary code, owner-reviewed like the rest. The settings writer
  never edits them.
- **CODEOWNERS check.** Apply reads the CODEOWNERS file GitHub uses (`.github/CODEOWNERS`, then
  `CODEOWNERS`, then `docs/CODEOWNERS`). It refuses a commit where that file is missing or holds any
  rule other than `* @<owner login>` (`codeowners-changed`). The owner login comes from `host.yaml`.
  When the control repo's own app entry is `reviews: optional` (decision 75), apply also accepts
  owner-only rules that cover `.factory/`, `.github/` and `CODEOWNERS`, as the CI check does.
- **Rulesets check.** Apply refuses a new commit while the control repo's live protection is weaker
  than `core/github/rulesets/*.json` (`rulesets-weaker`) or cannot be read (`rulesets-unreadable`).
  It retries with backoff. On app repositories a weaker ruleset is only a notice.
- A refused commit keeps the last valid config.

## Operations and the emergency stop


`x-asf.operations`, all optional; the defaults are today's behaviour (a local install shown):

```yaml
operations:
  paused: false            # true: no new run starts
  pauseReason: ""
  pausedApps: []           # apps that start no new runs
  dailyRunCap: 1000        # 0 to 1000; default 1000 in local mode, 10 in cloud mode
  liveSteps: 1             # 1 to 4; above 1 in local mode only
  sessionPollSeconds: 60   # 30 to 3600
```

**When each takes effect.** `paused`, `pauseReason`, `pausedApps` and `dailyRunCap` take effect at
the next apply. `liveSteps` and `sessionPollSeconds` take effect at the next service
start, as do `x-asf.deployment`, the runner sandbox, the chat door, webhooks, harness digests and
automation switches (`enabled`). An apply stores them. `factory status` then shows a line
`restart      needed: <keys>`, and `factory operations` shows `restart-needed: <keys>`. Restart
safely: `factory pause`, wait until `factory status` lists no item `running`, `scripts/poc.sh
restart`, `factory resume`. A restart mid-step ends the step and costs the run an attempt.

**Stopping is instant.** `factory pause`, `factory kill --all` and `factory kill --app <app>` stop at
once, as before, and never wait for GitHub. On an OFS install the service then carries the stop
into code:
- It opens a **stop pull request** as itself, on a `factory/operations-stop-…` branch. The edit sets
  `paused: true` with the reason, or adds the app to `pausedApps`. It changes nothing else.
- If GitHub is down, the stop still holds and the pull request is opened later.
- Once the stop PR is merged and applied, the code holds the stop and the service drops the
  emergency flag.

**Resuming.** `factory resume` (all) or `factory resume --app <app>`:
- With only the flag set, runs restart at once and the stop PR is closed.
- When the code says paused, the service opens a **resume pull request**. Runs restart only once it
  is merged and applied. `resume` never clears a code pause by itself.
- A new stop closes any open resume PR for that scope.

The effective pause of a scope is the emergency flag **or** the applied code. A stop PR merged with
`paused: false` edited in leaves the factory stopped. On a legacy install nothing of this changes:
the stop is the flag and the app blocks, as before.

**`factory operations`** (OFS installs; also the MCP tool `operations`) shows what is in force: the
effective pause and cap, what the code says, each stop with its stop or resume pull request, "stop
PR pending", "emergency stop not in code", the keys that need a restart, and drift. `factory status`
adds a line when one of these needs you.

## The settings writer


CLI, MCP and console changes to settings become control-repo pull requests. The service never
merges, approves or reviews them.

```sh
factory settings propose dailyRunCap=500 app.web.triggers=request,ci-failure --reason "Busy week"
```

| Edit word | Changes |
|---|---|
| `dailyRunCap=<n>`, `liveSteps=<n>`, `sessionPollSeconds=<n>` | `x-asf.operations.<key>` |
| `app.<app>.triggers=<t1,t2>` | the app's `triggers` (empty: none) |
| `automation.<name>.enabled=true\|false` | the automation's `enabled` |

- **It does not pause.** The CLI refuses `paused=…`, `pauseReason=…` and `app.<app>.paused=…`
  itself, before it calls the service ("pausing is not a settings proposal"). Through MCP, the
  console or the API, the action refuses such an edit (`operations-owned`) and proposes nothing. Use `factory pause`,
  `factory kill --app` and `factory resume`: they stop at once and open their own pull request.
- The same action is the MCP tool `settings_propose` (owner, `/mcp` only) and the console route
  `POST /v1/settings/proposals`. See [the settings API](../console-v2/settings-api.md).
- It needs Ship level. Run tokens and agent sessions are refused.
- It is served only while the applied tree is OFS.
- The writer edits only the lines it needs; comments and order stay. It validates the whole tree,
  with `host.yaml`, before it opens anything. A change outside the declared paths is refused.
- The pull request is on `factory/settings/<slug>-<id>`, titled "Factory settings: …". Its body
  lists each edit as before → after and says when each setting takes effect.
- Never written by the writer: protected settings, `secrets`, `workerDefaults`, `networkPolicy`,
  `integrations`, runners, webhooks, `x-asf.deployment`, `x-asf.models`, `x-asf.packs`,
  `x-asf.policy`, and an app's `credentials` and `readers`. Edit those by hand in a pull request.
- Onboarding uses the same writer to add an app.

## Validate and explain

| Command | What it does |
|---|---|
| `factory validate --ofs-only <dir>` | Pure OFS 0.1: schemas, invariants and resolution. Any OFS tree |
| `factory validate [path]` | OFS 0.1 plus profile 1, as apply checks it (no host half) |
| `factory explain [target]` | Rows with an origin (`file:line` or `built-in`) and a note |
| `factory install --frozen` / `--update` | Check the lock, or rewrite it (see above) |
| `factory migrate [path]` | Plan the move of a legacy tree; `--write` writes it |
| `factory github rulesets check\|apply <owner/name>` | Compare a repository's live rulesets with the committed ones, or apply them |


`factory explain` targets on an OFS tree:

| Target | Rows |
|---|---|
| `blueprint` | per stage: worker, gates, edges with each `asf:` key's description, and the runtime additions |
| `operations` | every `x-asf.operations` key, its default and when it takes effect |
| `automations` | trigger, stage, enabled, lane and `maxOpenPRs` |
| `deviations` | the deviation register |

A row path or its prefix also works (`blueprint.triage`, `operations.dailyRunCap`). On an OFS tree,
`--diff` and `--would-accept` are refused.

**Diagnostics** read `file:line rule message`. The closed list of codes and their layers is plan-ofs
§6.10.

## R1: the legacy format still loads

Release R1 reads both formats, by content: `schemaVersion` means OFS, `apiVersion: asf.dev/v1alpha1`
means legacy.

- The applied format picks the host file: a legacy tree uses `service.yaml`, an OFS tree uses
  `host.yaml`.
- Apply refuses an OFS commit while `host.yaml` is missing or invalid (`host-not-migrated`).
- Once an OFS commit has applied, a later legacy tree is refused (`legacy-format-downgrade`) and the
  last valid config stays.

**Moving a control repo** is one way: once an OFS commit applies, a legacy tree is refused
(`legacy-format-downgrade`). An install with the accept page's sign-in client, the Slack door,
webhook alert sources or the key route cannot move in R1. Move the pack pins to `v0.9.0` first
(required: a pin with no `ofs/pack.ofs.yaml` is refused `lock-pack-manifest`). Then run
`factory migrate` in a checkout of the control repo. Without `--write` it only plans. With
`--write` it writes the OFS tree, `host.yaml` (0600) and `migrate-report.md`, moves the legacy tree
to `.factory-legacy-<time>/`, and keeps `service.yaml`. It refuses unless the effective config stays
equal. Commit only `.factory/` and merge it by pull request. All steps:
[the R1 notes](../releases/r1-v0.9.0.md#upgrade-an-install).

R2 removes the legacy reader after every control repo has moved. The legacy kinds are described in
[the drafts](drafts/v0.md) and in this page's git history.
