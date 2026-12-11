# Factory as Code — manifest spec (v1alpha1)

> Final spec, 2026-11-29, from [draft v0](drafts/v0.md) and reviews A, B, C in `drafts/`. `asf.dev` is a placeholder API group.

## Summary
A factory is defined by a few YAML and Markdown files in `.factory/`, reviewed in git like Kubernetes or Compose files. Manifests **declare** packs, runners, lanes, agents and guardrails. Skills, harnesses and the service **do** the work. Surface: four kinds, one reuse mechanism (`extends`), one lockfile, three manifest verbs on the CLI.

## Design rules
1. **One envelope:** `apiVersion`, `kind`, `metadata.name`, `spec`. No `status`, labels or owner fields in files [S-200, S-208].
2. **Strict schemas.** One JSON Schema per kind. Unknown keys are errors. There are no extension keys [S-202, S-218].
3. **Data, not templates.** No templating, variables or interpolation. One reuse mechanism: `extends` [S-204, S-193].
4. **Settings request; guardrails bound.** A setting above a guardrail fails validation. It is never clamped [S-191, S-198].
5. **Content stays in its own files.** A prompt is the Markdown body of an agent file. Skills are plain Agent Skills folders [S-210]. References are explicit names, never globs [S-204].
6. **Manifest plus lockfile.** Packs are pinned to a tag, and the lock records the exact commit and content hash [S-209, S-214, S-215].
7. **Guardrails come from the protected branch,** never from the pull request that changes them (F-006).
8. **Apply is all-or-nothing** and the last valid version stays live [S-190].
9. **Processes live in skills,** not in manifests or framework code (ADR-0003, F-007, F-008).
10. **Capabilities, not vendors:** `model: tier/coding-mid`, mapped per deployment (ADR-0002).

## File layout
```
.factory/
  factory.yaml             # kind: Factory (exactly one)
  factory.lock             # generated, committed, never hand-edited
  agents/<name>.md         # kind: Agent: YAML frontmatter + prompt body
  policies/<name>.yaml     # kind: Policy (guardrails)
  skills/<name>/SKILL.md   # plain Agent Skills
```
Names are DNS labels (`a-z`, `0-9`, `-`). `metadata.name` must equal the file name. One YAML document per file. Review routing uses `CODEOWNERS`.

## Kinds

### Factory
| Field (`spec.`) | Type | Required | Meaning |
|---|---|---|---|
| `packs.<alias>` | `{git, ref}` | no | `git`: HTTPS URL. `ref`: tag `vX.Y.Z` or full commit SHA. No branches |
| `policies` | list of Policy refs | no | Guardrails in force. Every local policy file must be listed |
| `runners.<name>` | Runner | yes, incl. `default` | How agents run |
| `lanes.<name>` | Lane | yes, ≥1 | Who starts work (F-003) |
| `apps.<name>` | App | no | Applications the factory works on. Omitted: the repo holding `.factory/` is the only app. See [onboarding](../onboarding/README.md) |
| `skills` | list of Skill refs | no | Issue 14: the factory-wide skill tier, every app's (each app's own `skills` adds to it; a ref in both loads once). Same refs and checks as an app's `skills`, the caps counted per app. See [guide 07](../getting-started/07-optional-modules.md#skl-skills-per-app) |
| `chat.history` | boolean | no | Team chat channel history ([decision 65](../decisions/README.md)). `false` (default): the bot works only through `/factory` in DMs and asks for the minimal Slack scopes. `true`: the install asks for the channel history scopes and the bot may read the channels it is in. Read only while the deployment turns team chat on |

**Runner:** `harness: {type, version}` (required; `type` is the name of a harness registered in the deployment, like a tool name: the spec lists none; version is exact), `model` (required, `tier/<name>`), `sandbox: {isolation: vm|gvisor|container, egress: none|package-mirrors|open, allowHosts: [host]}` (default `vm`, `package-mirrors`), `limits: {maxTurns, maxBudgetUsd, timeoutMinutes}`. `isolation` is the kernel boundary around the agent and the app it boots; which adapter delivers it is deployment config. `limits.timeoutMinutes` is wall-clock time summed over the run's sandboxes. See [runtime](../runtime/README.md).

**Lane:** `triggers` (required; any of `backlog`, `schedule`, `request`, `alert`, `ci-failure`, `dependency-update`, `security-update`, `session`), `agent` (Agent ref; required unless `triggers` is only `session`), `intake` (Skill ref, F-008), `maxOpenPRs` (review budget).

Autonomous lanes never approve their own gates: a service invariant, not a field.

**App:** `repo` (required: HTTPS git URL, or `.` for this repo), `path` (subfolder in a monorepo; default: the repo root), `environment` (path to the app's own `devcontainer.json`, relative to the app root, if it is not at a standard location), `skills` (AU-8: Skill refs attached to this app only, after the factory-wide `spec.skills`, at most 8 together: a bare name is `.factory/skills/<name>/SKILL.md`, `core:<name>` a skill of the pinned core pack, `<pack>:<name>` a skill of a pinned add-on pack (issue 14); their text joins this app's spec, build, fix, verify and review steps; see [guide 07](../getting-started/07-optional-modules.md#skl-skills-per-app)). The **app root** is `repo` plus `path`. These are the only fields: the service reads them to clone, scope and sandbox. Nothing is detected at run time. The onboarding skill writes these values in the onboarding PR, and what only agents read (build, test and run commands, the app graph, contracts) lives in each app's `AGENTS.md` and in skills. An app name used in a Policy must exist here.

### Agent
| Field (`spec.`) | Type | Required | Meaning |
|---|---|---|---|
| `extends` | Agent ref into a pack | no | Preset to inherit from |
| `description` | string | no | One line |
| `runner` | runner name | no | Default: `default` |
| `skills` | list of Skill refs | no | Skills loaded for this role |
| `tools` | list of names | no | Tool/MCP server names registered in the service |
| *(body)* | Markdown | yes, unless `extends` | The prompt |

### Policy
| Field (`spec.`) | Type | Meaning |
|---|---|---|
| `levels.{ship,build,propose}` | list of host teams | Permission levels (F-005). `"*"` means linked organisation members |
| `apps.<name>` | `{triggers, readers, credentials}` | Per-app gate. `triggers`: lane triggers that may start work on this app (`session` is always allowed and is not listed). `readers`: apps whose runs may read this app's repo (`"*"` means all). `credentials`: names of credentials registered in the service that runs on this app may use. Default with no entry: every trigger; no readers; no credentials. See [identity](../identity/README.md) |
| `areas[]` | `{apps, paths, ship, build, maxTier}` | For these paths, `ship`/`build` replace the level's teams. `maxTier`: `approve-merge` or `full-review`. `apps`: app names; omitted means every app |
| `mergeTiers.autoMerge` | `{apps, paths, maxLines, require}` | What may merge with no human (F-006). `apps`: app names; omitted means every app |
| `mergeTiers.approveMerge` | `{maxLines, require}` | What may merge with one click |
| `ceilings` | `{tools, models, egress, allowHosts, maxTurns, maxBudgetUsd, timeoutMinutes, maxOpenPRs, maxRaisedPerDay, maxOpenRaised, isolation}` | Upper bounds on Runner, Lane and Agent settings. `isolation`: the weakest sandbox isolation a Runner may request. `models`: the `tier/<name>` values a Runner may use. `maxRaisedPerDay`: requests one agent may raise per day. `maxOpenRaised`: undecided agent-raised requests across the factory. See [agent requests](../agent-requests/README.md) |
| `dataBoundaries` | `{deny, history}` | What may reach a model. `deny`: paths never checked out into a sandbox or read into a model context. `history`: `none` (no history analysis, shallow clones), `aggregates` (fixed scripts compute pseudonymous statistics; agents get shallow clones; the default) or `full` (agents may also query git history) |
| `packs.allow` | list of git URL patterns | Trusted pack sources. Default: official packs only; a client adds its own org, or its mirror of the official packs, in a local policy |
| `onboarding.secretScan.<repo URL>` | `{fixtures, reason}` | Secret-scan fixtures for a repo being onboarded, keyed by `https://github.com/<owner>/<name>` (the repo is not an app yet, so it has no `apps` entry). `fixtures`: globs from the repo root (as `dataBoundaries.deny`; letters, digits, `. _ - @ + / *` only); a finding there is counted as a fixture hit and does not block. `reason`: one line, shown in the onboarding report. A glob is allowed only when (1) it uses `A-Za-z0-9 . _ - @ + / *`, is relative, and has no empty, `.` or `..` segment; (2) it is not only wildcards; (3) it is narrow, one of: a test folder, a whole wildcard-free segment that is `test`, `tests`, `fixture`, `fixtures`, `golden`, `mock`, `mocks`, `fake`, `fakes` or `testdata` (case-insensitive, surrounding underscores dropped, so `__tests__/` counts); a test file name, a whole wildcard-free `.`/`-`/`_`-separated word of the file name that is one of those or `spec`, before a literal extension (`*.test.ts`, `*_spec.rb`, `*.fixture.json`; `test*`, `*fake*`, `*example*` do not count); a literal file path (no wildcard, the file name has an extension); or a fully literal folder chain, two or more folders with no `**` and no wildcard, and a file name with a literal extension (`core/.build/ahead-patches/*.patch`); (4) its file name is not a wildcard around one or two characters (`*i*`, `*_*`, `*.c`); (5) no segment could name `.env*`, `secrets`, `*.pem` or `*.key`, in any case. So `**/*.test.ts`, `packs/core/golden/**`, `core/.build/ahead-patches/*.patch` and `research/desk.html` pass; `src/**`, `*.ts`, `src/*.ts`, `config/**`, `*i*`, `core/packages/**/*.ts`, `**/spec/**`, `*fake*` and `test*` are refused. Private keys, live payment keys, files secret by name, and anything under `.env*`, a `secrets` folder at any depth, `*.pem` or `*.key` (in any case) block even inside a fixture path. Local policy only, one policy per repo. See [onboarding](../onboarding/README.md) §3 |
| `ciRunners.<repo URL>` | `{labels, reason}` | Draft decision 94: self-hosted runner labels the CI credential check accepts in that repo's workflows, keyed by `https://github.com/<owner>/<name>` (so an onboarding repo has them too). Without one, only GitHub-hosted `ubuntu-*`, `macos-*` and `windows-*` labels pass; any other literal label, a runner group or an expression fails. `labels`: 1 to 10 literal labels (`A-Za-z0-9 . _ -`); not `self-hosted`, `linux`, `macos`, `windows`, `x64`, `x86`, `arm` or `arm64` (every self-hosted runner has those) and not a hosted name. In `runs-on`, `self-hosted` passes only beside a declared label. `reason`: one line. Only for a runner that gives each job a fresh, throwaway VM: the owner declares this, the factory does not verify it. Local policy only, one policy per repo. See [declared-ci-runners.md](../decisions/drafts/declared-ci-runners.md) |
| `learn` | `true` or `false` | AU-17: the learning switch. `true` keeps fixed-field lessons per app (no text), lets the curator propose `context/lessons.md` for a person to merge, and shows standing-rule suggestions in the digest and `needs-you`. Absent or `false`: off. Local policy only; between local policies `false` wins. See [optional modules](../getting-started/07-optional-modules.md) |

All fields are optional. All paths are relative to the app root (`apps.<name>.path`; the repo root when it is unset). `validate` refuses an `areas[].paths` or `mergeTiers.autoMerge.paths` entry that starts with its app's root, since it would silently stop matching. `dataBoundaries.deny` is matched both ways: under every app root of the repo and also as written from the repo root, so adding `path` never un-denies a file. Anything not matched by a merge tier gets full review. Merge tiers use fixed checks only (paths, size, status checks); a model may raise a change to more review, never lower it.

### Pack
`pack.yaml` at the root of a pack repo: `metadata.name` plus `spec.description` and `spec.requires.api` (required, for example `asf.dev/v1alpha1`).

## References
`ref := [<pack-alias>:]<name>`
- A bare name is local: `checkout-flow` is `.factory/skills/checkout-flow/`.
- `core:verify` is `skills/verify/` in the pack with alias `core`. The alias must equal the pack's `metadata.name`.
- The field decides the kind (`skills` → Skill, `agent` → Agent, `policies` → Policy).
- Inside a pack, a bare name means the same pack.
- A dangling reference is an error.

## Reuse and merging
Reuse order: reference a pack's agents directly; `extends` one to change it; otherwise copy the file. `extends` is single-parent and one level deep: pack agents cannot extend. All listed policies apply together.

| What | Rule |
|---|---|
| Agent scalar (`description`, `runner`) | **replace** if set locally, else inherited |
| Agent list (`skills`, `tools`) | **replace** the whole list if set locally. Lists never merge |
| Agent Markdown body | **replace** if non-empty, else inherited |
| Policy `levels.*`, area `ship`/`build` per path | **intersect** |
| Policy `apps.<name>.triggers`, `apps.<name>.readers`, `apps.<name>.credentials` | **intersect** |
| Policy `areas` | **union** of entries (an entry's `apps` is part of the entry); `maxTier` takes the **most reviewed** |
| Policy `mergeTiers.*.paths`, `mergeTiers.autoMerge.apps`, `ceilings.tools`, `ceilings.models`, `ceilings.allowHosts`, `packs.allow` | **intersect** |
| Policy `mergeTiers.*.require` | **union** |
| Policy `maxLines`, `ceilings.max*` (including `maxRaisedPerDay`, `maxOpenRaised`), `timeoutMinutes` | **min** |
| Policy `ceilings.egress` | **min** in the order `none` < `package-mirrors` < `open` |
| Policy `ceilings.isolation` | **min** in the order `vm` < `gvisor` < `container` |
| Policy `dataBoundaries.deny` | **union** |
| Policy `dataBoundaries.history` | **min** in the order `none` < `aggregates` < `full` |
| Policy `onboarding.secretScan.<repo URL>.fixtures` | one local policy per repo (validation refuses a second; the table would **intersect**); a pack policy cannot declare any |
| Policy `ciRunners.<repo URL>.labels` | one local policy per repo (validation refuses a second; the table would **intersect**); a pack policy cannot declare any |

A policy that leaves a field unset adds no constraint. If no policy sets it, the built-in default applies. No field uses **max**.

**Built-in defaults are a floor for packs.** A pack policy combines with the built-in default by the same table, so it can never be looser than the default. Only a **local** policy (`.factory/policies/`, an always-human path) replaces a built-in default; pack policies then combine with it as above. Example: `ceilings.isolation: container` in a pack policy has no effect unless a local policy also sets it.

## Settings and guardrails
**Settings** are Factory and Agent fields; local wins over pack. **Guardrails** are every field of `Policy`. They live in `.factory/policies/` and in pack `policies/`, and combine by the table above, so adding a policy can only tighten, and only a local policy can move a built-in default (see the floor rule above).

- Validation fails if a setting exceeds a ceiling: an unlisted tool, a model tier outside `ceilings.models`, wider egress, weaker isolation, a higher limit, a pack outside `packs.allow`.
- Validation fails if an app listed in `Factory.apps` has no `Policy.apps` entry in a local policy, or if a local policy names an app that is not listed. `Policy.apps` is a run-time gate, not a ceiling: the service refuses to start a run on an app for a trigger that is not allowed, and mounts only the run's own apps plus the apps that list them as `readers`.
- `Policy.apps.<name>.credentials` is a run-time gate too: a run gets only the credentials listed for its app. A name that is not registered in the service fails apply. A credential never opens egress: its hosts must also pass the Runner's `egress` and `allowHosts`.
- `ceilings.maxRaisedPerDay` and `ceilings.maxOpenRaised` are run-time gates too: at a cap the service refuses the `raise` action. Private items are counted separately against the same caps. `0` stops raising.
- A work item that no member with a level created (agent-raised, external agent, integration, customer) starts no run **except triage**, on any trigger, until a member accepts its brief (triage is the only pre-accept reader, has no tools and outputs only a draft brief; [decision 23](../decisions/README.md)), and its fix never auto-merges; only a human clears an agent-raised item's `private` flag: service invariants, not fields.
- A run reads the approved brief, never raw item text; the service stamps the work-item key and run link on what it publishes and masks fixed patterns (emails, phone numbers, card-like numbers, secrets) in commit messages and pull-request text; a run with no work item publishes nothing: service invariants, not fields. See [signals](../signals/README.md).
- For each pull request the service reads policies, `CODEOWNERS` and `factory.lock` from the **merge base on the protected default branch**, never from the PR head.
- With several repos, policies and `factory.lock` always come from the protected default branch of the repo holding `.factory/` (the control repo); `CODEOWNERS` comes from the merge base of the repo the PR is in.
- Built-in always-human paths: `.factory/**`, and `.github/**` and `CODEOWNERS` in every app repo. No file can remove them. Agent credentials cannot approve or merge them. Agents therefore never write state under `.factory/`: generated context is cached by the service from protected-branch commits, not committed. These paths already cover the deployment's model map (one file under `.factory/**`, read from the control repo's protected branch; [cost](../cost/README.md)), `.github/code-health/` ([code health](../code-health/README.md)) and `.github/licence-policy.yml` ([compliance](../compliance/README.md)): no new path rule.
- The sandbox holds no forge credential, runs never receive a production credential, credentials and egress never widen during a run, and a run never approves or merges: service invariants, not fields. The service checks out, publishes to the run's own branch and pull request, and merges after the merge-tier checks.
- A sandbox reaches the network only through its proxy, never runs below the Runner's `isolation` (if the deployment cannot deliver it, the run does not start), and runs nested Docker only at `vm`: service invariants, not fields.
- Built-in never-auto-merge paths, in every app repo: agent instruction and skill files (`AGENTS.md`, `CLAUDE.md`, `context/**`, skill folders), harness and MCP config, sandbox definitions (`devcontainer.json`, Dockerfiles, Compose files) and package-manager config. Dependency manifests and lockfiles auto-merge only on the `dependency-update` and `security-update` triggers. No file can remove them. This line is the norm; [security](../security/README.md) explains it.
- Nothing a run writes is read by a later run except through its own branch and pull request or a raised request; `egress: open` is refused when a mounted repo is private or the app lists a credential; a tool runs only as registered (pinned by digest or tool-list hash); a run uses only the provider and plan in the deployment's model map: service invariants, not fields. See [security](../security/README.md).
- The sandbox holds no telemetry key and emits no telemetry; the service exports only fixed fields (names, opaque IDs, hosts, counts, reason codes), never brief, prompt or customer text; export never blocks a run: service invariants, not fields. The export target is deployment config. See [telemetry](../telemetry/README.md).
- A harness runs only as registered (pinned by digest) and the model ID behind a tier never changes; the step after green checks starts with no harness session; a replay run publishes nothing and is graded only by the service: service invariants, not fields. See [agents](../agents/README.md).
- `ask` mounts only context paths at the protected-branch commit, from repos the asker can read on the forge, minus `dataBoundaries.deny`; it has no tool but `raise` and publishes nothing; an answer holds only quotes the service found at `path@commit`; the mask also covers `ask` replies, stored questions, raised gaps and lines an agent adds to context paths; a scheduled run gets counts and paths computed by the service, never another run's text or anything from private items: service invariants, not fields. `ask` is capped at 20 questions per person per day, built in. See [context](../context/README.md).
- Missing data fails closed.
- Built-in defaults with no policy: everyone Propose, repository writers Build, nothing auto-merges, egress `package-mirrors` (registry hosts read-only; package installs with a 7-day minimum release age and install scripts off), isolation `vm`, only official packs allowed, history `aggregates`, no cross-app reading, no credentials beyond the model access every run needs, each agent may raise 2 requests a day with 3 open in total.
- Manifests have no field for secret values. A Policy carries credential names only; what a name means (endpoints, where the value lives, test or production class) is service configuration, like tools.

## Packs
A pack is a git repo with `pack.yaml`, `agents/`, `skills/` and `policies/`. The version is a SemVer tag; publishing is `git tag`. Packs cannot depend on packs, so there is no resolver and there are no version ranges. A bot opens update PRs.

**Trust.** The pack's URL must match `packs.allow`, read from the protected branch. There are no signatures in v1alpha1: the pinned commit and content hash give integrity, and every lock change is an always-human path. Pack skills run only inside the runner sandbox. Pack policies can only tighten: they never move a built-in default (Reuse and merging).

**Mirrors.** A pack is a plain git repo, so nothing ties it to our org. A client that must keep running without us mirrors the packs it uses into its own org, points `packs.<alias>.git` at the mirror and adds one `packs.allow` line in a local policy. The lock's commit and content hash stay the same, so `factory install --frozen` proves the mirror is identical.

**Lockfile** (`factory.lock`), one entry per pack:
```yaml
lockVersion: 1
packs:
  core:
    git: https://github.com/asf-packs/core
    ref: v1.2.3
    commit: 4b1e0a7c9d2f3a5b6c7d8e9f0a1b2c3d4e5f6a7b
    contentHash: sha256:9f2c…   # hash of the pack's file tree
```
`factory install --frozen` fails if the lock is missing, disagrees with `factory.yaml`, or the fetched content does not match [S-214].

## Validation
The same layers run in the CLI, CI and the service:
1. **Parse:** YAML 1.2; no anchors, duplicate keys or multiple documents [S-198].
2. **Schema:** per file; unknown keys are errors [S-218].
3. **Resolve:** references, `extends`, name equals path, lock matches.
4. **Guardrails:** effective settings within the combined policies.

Errors read `file:line  rule-id  message  fix`.

## Versioning
`v1alpha1` may break between releases. All files in one tree use one `apiVersion`, and unknown versions are refused. A Kubernetes-style deprecation policy and `factory migrate` arrive with `v1beta1` [S-201].

## Apply
- Only the service applies, from a merged commit on the protected branch.
- `.factory/` at that commit is the whole desired state. A deleted file removes its resource.
- If any layer fails, nothing changes: the last valid version stays live, the commit gets a failed status, and owners are alerted.
- Runs in flight finish on the version they started with.

## CLI
- `factory validate` — run all layers locally or in CI.
- `factory install` — fetch packs from the lock (`--frozen` in CI; `--update` rewrites the lock).
- `factory explain [agent/<name>]` — print the effective config, with each value's origin file and line and the ceiling that bounds it. CI posts the before/after diff of this output on every PR that touches `.factory/`.

These three verbs handle manifests. **Door actions** (such as `raise`, `ask` and `replay`; ADR-0003) are service actions, the same on every door; on the CLI door they read `factory ask`, `factory replay`. They add no manifest surface and are specified in their own designs ([context](../context/README.md), [agents](../agents/README.md), [agent requests](../agent-requests/README.md)).

`factory start <item> --agent <name>` is a local launcher on the CLI door: it starts the person's own logged-in agent with the item's brief. It is not a manifest verb, a field or a new service action ([model access](../model-access/README.md)).

## Deferred
Overlays and per-environment config; typed `extends` parameters; list-append and prompt-append modes; OCI registries and signatures; pack dependencies and version ranges; per-executable approval for pack scripts; MCP server definitions and pins in manifests; shadow-mode promotion fields; labels and annotations; CEL rules and organisation rule bundles; SchemaStore publishing; mixed `apiVersion`s; run-time detection and app entries in the lock; app graph fields (`tasks`, `provides`, `consumes`) and merge-order enforcement; readiness scoring in the service; per-app merge-tier paths; named identities in history analysis; production credentials for runs; per-lane credentials; credential definitions in manifests; sandbox provider, size, warm-pool, idle, pause, fork and preview fields.

## Decisions from review
| Issue | Reviewer(s) | Decision | Why |
|---|---|---|---|
| Eight kinds | B, C | Four: Factory, Agent, Policy, Pack. Runner and Lane are maps in `factory.yaml` | Thinnest set that still separates settings from guardrails |
| `Intake` kind | B, C | Deleted; a lane names an intake skill | Routes are prose, so they belong in a skill (F-008). Routes stay advisory |
| `Door` kind | B, C | Deleted | Deployment config of the service (ADR-0003) |
| Overlays vs `extends` | A, B | `extends` only, one level, replace-whole | One merge rule. A's patch-kind blocker disappears with overlays |
| Body merge | A, B, C | Replace (B, A), not append (C) | Prompts are not a safety boundary; ceilings are |
| Envelope | A, B | Keep `metadata`/`spec`; drop labels, annotations, owner, `x-` | B overruled on the wrapper: Kubernetes-consistent and room to grow without a break |
| Guardrails self-edited in a PR | C | Read from the protected branch; built-in always-human paths | Safety hole; overrides thinness |
| Tighten-only undefined | A, C | One combine table; areas replace level teams per path | Correctness |
| Escalation through settings | A, C | `ceilings` in Policy; checked, not clamped | Safety hole |
| Pack trust | B, C | Git-only, SHA plus content hash, `packs.allow`; no signing yet | Allowlist closes dependency confusion; signing waits for a registry |
| Pack manifest and dependencies | A, B | Tiny `pack.yaml`; no dependencies or ranges | Name and API check are needed; a resolver is not |
| Pack executables | C | No per-file approval | Lock changes are always human-reviewed and scripts run sandboxed |
| MCP servers and secrets | A, B, C | Names only, bounded by `ceilings.tools`; no secret fields | Servers and tokens are service config; nothing to leak |
| Identity; org rule bundle, CEL | A, B, C | Host teams, unknown users get Propose; rule engine cut | Maps onto the host (F-005); `Policy` already is the org rule |
| Sandbox isolation | [runtime](../runtime/README.md) | `type` → `isolation`; `ceilings.isolation`, min in the order `vm` < `gvisor` < `container` | A floor without max; the adapter is deployment config |
| Security | [security](../security/README.md) | No field and no lock change: a built-in never-auto-merge list and four invariant lines; MCP pins stay service config | Fixed checks close memory, cache and exfiltration gaps without new surface |
| Credentials | [identity](../identity/README.md) | One gate, `Policy.apps.<name>.credentials`; names only | Fits the `triggers` and `readers` pattern; no vendor or value in manifests |
| Agents and runners | [agents](../agents/README.md) | No field: two `core` agents, one invariant line; `replay` is a door action; the model map (a file under `.factory/**`, [cost](../cost/README.md)) and harness digests stay deployment config | Promotion is a human-merged change to `runners`; nothing new to declare |
| Context | [context](../context/README.md) | No field: `ask` is a door action (`factory ask` on the CLI); one invariant line | Mount, quote check and cap cannot live in a skill |
| Pack floor | [values audit 1](../values/audit-1.md) | Built-in defaults are a floor for pack policies; only a local policy moves one | A pack could loosen isolation or egress where no local policy set them |
| `harness.type` names | values audit 1 | The spec lists no harness; `type` is a name registered in the deployment. The name and exact version stay in the manifest | Values 3 test passes: replacing a harness is a configuration edit. Kept in the manifest because a runner change must be a human-merged diff (agents) |
| Pack source | values audit 1 | Client mirror, one `packs.allow` line | The client can install with us gone (value 9) |
| CLI | A, B, C | Three verbs; `explain` kept | C's effective diff makes lock bumps reviewable |
| Lane trigger field | — | `triggers`, not `on` | YAML 1.1 parsers read `on` as `true` |
| Apply, versioning | A, B | No apply verb, A's semantics kept; full deprecation policy at beta | Merge is apply; nothing to migrate yet |
| `promotion`, `selfApprove`, `owner` | B, C | Removed | Service state, service invariant, `CODEOWNERS` |
