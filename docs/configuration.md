# Configuration as code

The factory's behaviour is a set of files in the control repo, and only a merged pull request changes it. This page shows what lives in `.factory/`, what stays on the host, and how a change takes effect.

```mermaid
flowchart LR
  subgraph repo["Control repo: .factory/ (behaviour)"]
    FY["factory.yaml and x-asf"]
    LK["factory.lock"]
    VN["vendored workers, stages, skills"]
    AU["automations, runners, webhooks"]
  end
  subgraph host["Host files (bindings, secrets)"]
    HY["host.yaml"]
    SY["service.yaml"]
    SF["0600 secret files"]
  end
  repo -->|"merged PR, read at the protected head"| AP{{"Service apply: ordered checks"}}
  host --> AP
  AP -->|"every check passes"| OK["Apply: new config in force"]
  AP -->|"a check fails"| KEEP["Refuse: keep the last valid config"]
```

## The rule

- **Behaviour is code.** It lives in the control repo's `.factory/`. A person merges every change. The service reads the folder at the protected head of the default branch.
- **The host holds only what belongs to this machine:** bindings, trust anchors (the owner, the control repo and other facts the repo must not set about itself) and secrets. The service refuses a behaviour key in `host.yaml` (`moved-to-code`), and the message names the key's home in code. One exception: until the control repo has applied once, the service starts from `service.yaml` alone, so a new install also writes its `deploy` block there.
- **Every [door](how-it-works.md#doors) edits the same files.** The CLI and the MCP door can open a settings pull request. The console shows each value with its file and a prompt to copy. None of them merges.

## The `.factory/` tree

| Path | You edit? | Written by | Checked by |
|---|---|---|---|
| `factory.yaml` | yes | `factory init`, then you. Lists the apps: the repos the factory changes | apply: schemas, guardrails |
| `factory.lock` | no | `factory install` | apply: lock and hashes |
| `stages/`, `workers/` | no | `factory install`, from the pinned [packs](architecture.md#packs) | apply: each file's hash |
| `skills/<name>/SKILL.md` | local skills only | you, or `factory install` for pack skills | apply: layout; hash for pack skills |
| `automations/<name>/automation.md` | yes | `factory init`, then you | apply: schemas |
| `runners/<name>.yaml` | yes (exactly one) | `factory init`, then you | apply: schemas |
| `webhooks/<name>.yaml` | yes | you | apply: schemas |
| `x-asf/kit/`, `x-asf/packs/` | no | `factory install` | apply: each file's hash |
| `x-asf/onboarding/<app>/report.md` | no | the onboarding pull request | apply: layout |
| `CODEOWNERS` (repo root) | no | `--init-repo` | apply: must read exactly `* @<owner>` |

Apply refuses a hand edit to a vendored file (`vendored-file-changed`). To change a pack, move its pin and run `factory install --update`.

## Host files

| File | Holds |
|---|---|
| `host.yaml` | Bindings: paths, ports, the VMs, the GitHub App IDs, Postgres. Trust anchors: `controlRepo`, `owner`, `organisation`, `oauth`, `trust.*`. Secret bindings: `{file, use, hosts}` |
| `service.yaml` | Read first, for the Postgres URL and the applied format. Holds the whole config for a control repo in the older format |
| Secret files | The App key and the door tokens. Each is 0600 and owned by you |

All three sit in `~/.config/asf`. Setup writes them.

## How a change lands

```mermaid
sequenceDiagram
  actor P as Person
  participant D as CLI or MCP door
  participant G as GitHub control repo
  participant S as Service
  alt a typed setting
    P->>D: factory settings propose dailyRunCap=500 --reason "..."
    D->>S: settingsPropose
    S->>G: open a pull request
  else any other change
    P->>G: open a pull request by hand
  end
  P->>G: review and merge
  S->>G: read .factory/ at the protected head
  S->>S: ordered checks
  alt passes, key applies at once
    S-->>P: in force (factory status)
  else passes, key needs a start
    S-->>P: config.restart_needed
  else a check fails
    S-->>P: refused, last valid config kept (factory config)
  end
```

The checks run in this order:

1. `host.yaml` is valid and names the same control repo.
2. The whole folder reads at the commit, with no links and no submodules.
3. `CODEOWNERS` says exactly `* @<owner>`.
4. The tree loads in the factory's [format](#format): schemas, layout, the lock, every vendored file's hash, the fixed blueprint (the stage order, which no one can change) and the guardrails (the `x-asf.policy` limits).
5. Each pinned pack, fetched again upstream, equals what is vendored.
6. `host.yaml` and the code make a valid service config, with one VM bound per live step.

On a new commit the service also checks that the control repo's live rulesets are not weaker than the committed ones.

**When it takes effect.** The pause, the daily run cap, apps, policy, models and skills take effect at apply. `x-asf.deployment`, `liveSteps`, automation switches, the runner and webhooks wait for the next start. Then [restart safely](using-it.md#stopping-things).

## Commands

| Command | What it does |
|---|---|
| `factory validate [path]` | Checks `.factory/` as apply does, without the host half. Exit 0 valid, 1 refused |
| `factory install --frozen` | Checks the lock and vendored files; writes nothing. Run it before you merge a lock change |
| `factory explain [target]` | Every effective value with its origin (`file:line` or `built-in`) |
| `factory settings propose <k=v> --reason <text>` | Opens a control-repo pull request for `dailyRunCap`, `liveSteps`, `sessionPollSeconds`, app triggers or an automation's `enabled`. It cannot pause |
| `factory github rulesets check <owner/name>` | Compares a repo's live rulesets with the committed ones |

Every other setting, including all switches below, takes a pull request you edit by hand.

## Switches people ask about

| Setting | Where | Default | Status |
|---|---|---|---|
| Deployment mode | `x-asf.deployment.mode` | Absent means cloud mode, which refuses to start without its cloud parts | `local`: works today. Cloud: built, not proven |
| Steps at once | `x-asf.operations.liveSteps` | 1. Up to 4 in local mode, with one extra VM per extra step | 1: works today. Above 1: off by default |
| Daily run cap | `x-asf.operations.dailyRunCap` | 1000 in local mode, 10 otherwise | works today |
| Decision doors | `x-asf.policy.decisionDoors` | `cli`, `console`. `cli` cannot be removed | works today |
| GitHub roles | `x-asf.policy.access.fromGitHub` | Off: the owner decides; people with write access to the control repo may accept, retry and stop runs ([who may do what](using-it.md#who-may-do-what)) | off by default |
| Context auto-merge | `x-asf.policy.context.autoMerge` | Off: a person merges context pull requests | off by default |
| Review agent | `x-asf.policy.reviewAgent` | Off | off by default |
| Auto-merge | `x-asf.policy.mergeTiers.autoMerge.mode` | `report-only`: reports, merges nothing. Other modes also need the app marked `reviews: optional` | off by default |

## Format

`.factory/` is an [Open Factory Spec](ofs/README.md) 0.1 tree, read through the ASF profile 1. Profile 1 accepts a subset of the spec and adds an `x-asf` block. The older format (`apiVersion: asf.dev/v1alpha1`) still loads. Once an Open Factory Spec commit has applied, the service refuses an older-format tree.

## Read next

- [Security model](security-model.md): why `.factory/` is always merged by a person.
- [Factory as code](factory-as-code/README.md): every field, path rule and diagnostic.
- [Quickstart](quickstart.md): a running factory and one shipped request.
