# Settings API: the contract for asf-gui

The console shows and changes factory settings. Since the move to the Open Factory Spec (OFS), every
setting that changes behaviour is a file in the control repo's `.factory/` tree. So the console
never writes a setting. It **proposes** a change, and the service opens a control-repo pull request.
The owner reviews and merges it on GitHub. The service applies it from the protected head.

This page is the contract between asf-gui and the service. The design is
[plan-ofs §7.4–§7.6 and §8.4](../poc/plan-ofs.md). The file format is
[Factory as code](../factory-as-code/README.md).

| Part | Status |
|---|---|
| `settingsPropose` action | Built (#206, WP7c) |
| Emergency stop and its stop and resume PRs | Built (#208, WP7a) |
| `operations` read action | Built (#213, WP7b). Doors: CLI, MCP and, since the console door of 2026-12-16, the console ([console-door.md](console-door.md)) |
| Explain rows with OFS origins | CLI only (#210, WP8b). No served action |
| `factory install --frozen` required check | Not built yet (#210, owner question 4) |

## Who may change what

- **Only OFS installs serve these actions.** An install whose applied tree is OFS serves them. A
  legacy install answers `not-found` ("no such action"), and the console's token is refused with
  rule `door`, exactly as before.
- **The service never merges, approves or reviews a settings pull request.** `.factory/**` is
  always human. CODEOWNERS and the committed ruleset require the owner's review.
- **The console only proposes.** It never approves its own pull requests (owner question 4,
  default "no").
- **Pause, kill and resume stay instant.** They are the existing actions with unchanged schemas.
  On an OFS install the service also carries the stop into code by a pull request (see below). The
  console holds them too, with the signed-in person's token ([console-door.md](console-door.md)).

## `settingsPropose`


| | |
|---|---|
| Kind | Optional action (`OPTIONAL_ACTIONS.settingsPropose`), outside `ACTIONS`, so the X-1 surface is unchanged |
| Route | `POST /v1/settings/proposals` |
| Doors | `cli` (`factory settings propose`), `mcp` (tool `settings_propose`, owner door `/mcp` only), `console` |
| Level | Ship (the level `replay` needs) |
| Served | Only while the applied tree is OFS and the handler is bound. The handler is bound only when the service starts on an OFS tree with a `host.yaml`. After the first OFS apply of a legacy start, it needs a restart (the service logs `config.restart_needed`) |

### The console client

```ts
createConsoleApiClient(options).settingsPropose(input, userToken)
```

- `userToken` is the signed-in person's GitHub token. The service checks their level and names them
  in the pull request.
- Without a user token the call is refused (`refused`, rule `sign-in-again`).

### Input

```json
{
  "edits": [
    { "kind": "setOperation", "key": "dailyRunCap", "value": 300 },
    { "kind": "setAppTriggers", "app": "web", "triggers": ["request", "ci-failure"] }
  ],
  "reason": "Fewer runs while the team is away"
}
```

- `edits`: 1 to 16 edits (`SETTINGS_EDITS_MAX`).
- `reason`: one line, 1 to 300 characters, no control characters. It is shown in the pull request
  body as code, masked.

The served edits are the closed R1 union of §7.6, without `addApp` (only onboarding calls it):

| `kind` | Fields | What it changes |
|---|---|---|
| `setOperation` | `key: dailyRunCap`, `value` 0–1000 | `x-asf.operations.dailyRunCap` |
| `setOperation` | `key: liveSteps`, `value` 1–4 | `x-asf.operations.liveSteps` |
| `setOperation` | `key: sessionPollSeconds`, `value` 30–3600 | `x-asf.operations.sessionPollSeconds` |
| `setOperation` | `key: pauseReason`, `value` one line, ≤300 characters | Refused: `operations-owned` (see below) |
| `setPaused` | `paused`, optional `reason` | Refused: `operations-owned` (see below) |
| `setAppPaused` | `app`, `paused` | Refused: `operations-owned` (see below) |
| `setAutomationEnabled` | `name`, `enabled` | `enabled` in `automations/<name>/automation.md` |
| `setAppTriggers` | `app`, `triggers` (each once) | `repositories[].x-asf.apps.<app>.triggers` |

**Pausing is not a settings proposal.** The schema still accepts `setPaused`, `setAppPaused` and
`setOperation` with `key: pauseReason`, but the service refuses any proposal that holds one
(`invalid-input`, rule `operations-owned`) and proposes nothing. Pause, kill and resume own those
keys: they stop at once and open their own pull request (see "The emergency stop"). The CLI never
sends such an edit: `factory settings propose paused=true` fails locally with "pausing is not a
settings proposal".

`triggers` values: `backlog`, `schedule`, `request`, `alert`, `ci-failure`, `dependency-update`,
`security-update`.

Never an edit (hand edits by pull request only): protected settings, attestations, `secrets`,
`workerDefaults`, `webhooks/**`, `runners/**`, `integrations`, `x-asf.deployment`, `x-asf.models`,
`x-asf.packs`, `x-asf.policy`, `App.credentials`, `App.readers` and `networkPolicy`.

### Output

```json
{
  "pr": { "number": 42, "url": "https://github.com/acme/factory-control/pull/42" },
  "branch": "factory/settings/daily-run-cap-1a2b3c",
  "files": ["factory.yaml"]
}
```

- `branch` is always under `factory/settings/`.
- `files` lists the `.factory/` files the pull request changes, sorted.

### What the service checks before it opens the pull request

- The writer changes only the lines each edit needs. Comments, key order and line endings are kept.
- The whole resulting tree is validated as apply validates it, with `host.yaml`'s secrets and trust.
  The start merge is run on the result too. A proposal the next apply or start would refuse is
  refused up front.
- A pause reason with hidden characters, or one that looks like a secret, is refused before anything
  is read or pushed.

### When a merged setting takes effect

| Setting | Takes effect |
|---|---|
| `dailyRunCap`, app triggers | At apply (the next protected-head apply) |
| `liveSteps`, `sessionPollSeconds`, automation switches | At the next service start. After the apply, `restartNeeded` in the `operations` action lists the keys, `factory status` shows a line `restart      needed: <keys>`, and the service logs `config.restart_needed` |

### Errors

| Code | Rule | When |
|---|---|---|
| `not-found` | — | Not served: a legacy tree, or no handler bound |
| `forbidden` | `door` | The door does not hold the action (for example Slack), or the console token on a legacy install |
| `forbidden` | `agent-session` | An agent session: the MCP `/session` door, or a CLI in an agent shell |
| `refused` | `level-too-low` | The person is below Ship |
| `refused` | `sign-in-again` | A console call with no user token |
| `invalid-input` | `settings-invalid` | The resulting tree, or the start merge, would be refused |
| `invalid-input` | `operations-owned` | An edit of `paused`, `pauseReason` or an app's pause |
| `invalid-input` | `hidden-text`, `secret-shaped` | Hidden text in the reason or a pause reason; a pause reason that looks like a secret. Checked before `operations-owned` |
| `conflict` | `no-change` | Every edit leaves the tree as it is |
| `conflict` | `branch-moved` | The settings branch holds other changes. Nothing is forced |
| `unavailable` | — | The forge, the control repo or `host.yaml` could not be read. Nothing was proposed |

## The emergency stop


The stop actions are unchanged: `pause`, `kill` (`--all`, `--app`) and `resume`, with their schemas
and levels. On an OFS install:

- **Stopping is instant.** The flag is set at once, as today.
- **The service carries the stop into code.** It opens a **stop pull request** on
  `factory/operations-stop-<scope>-<head12>`. It sets `paused: true` with the reason, or adds the
  app to `pausedApps`. A forge failure is retried. The stop holds meanwhile.
- **Reconcile.** Once the applied code says paused, the flag is dropped.
- **Resume.** A `resume` while the code holds the stop opens a **resume pull request**. Runs restart
  only once it is merged and applied. `resume` never clears a code pause by itself.
- The `resume` answer is `{paused: true}` while the code still holds the stop. `pauseReason: 'code'`
  appears when only the code holds it.

## `operations`

| | |
|---|---|
| Kind | Optional action (`OPTIONAL_ACTIONS.operations`), read only |
| Route | `POST /v1/operations`, input `{}` |
| Doors | `cli` (`factory operations [--json]`), `mcp` (tool `operations`) and `console` (with its token alone) |
| Level | The level `status` needs |
| Served | Only while the applied tree is OFS. A legacy install answers as an unbound route |

The answer (`OperationsViewSchema`):

| Field | Meaning |
|---|---|
| `appliedCommit` | The applied control-repo commit, or null |
| `operations` | What is in force: `paused`, `pauseReason`, `pausedApps`, `dailyRunCap` (the emergency flags OR the applied code), and the `liveSteps` and `sessionPollSeconds` this process started with |
| `code` | The applied `x-asf.operations` as written. An absent key means the default |
| `scopes[]` | The factory, then each app with a flag, a code pause or a stop or resume record: `scope`, `paused`, `emergency`, `codePaused`, `stopPr`, `resumePr` (a PR, `pending`, or null), `stopPrPending`, `notInCode` ("emergency stop not in code") |
| `restartNeeded` | The applied keys that take effect only at the next start |
| `drift` | `checkedAt` and `items[]` of `{check, level: blocks\|notice, app?, reason}`. `blocks`: the last apply was refused for it |

A PR here is `{number, url, state: open|merged|closed}`. `status`, the digest and `config` keep
their schemas. On an OFS install, `factory status` adds lines from this answer: `restart      needed: <keys>`,
`stop PR pending`, `emergency stop not in code` and the resume PR.

For asf-gui: the console door holds `operations` (owner decision 2026-12-16). The client method is
`createConsoleApiClient(options).operations({}, userToken?)`. What else the console holds, and why,
is in [console-door.md](console-door.md).

## Explain rows with OFS origins


`factory explain [target] --json` on an OFS tree prints rows. It reads only `.factory/`, never the
service. Targets: `blueprint`, `operations`, `automations` and `deviations`, or a row path under one
(for example `operations.dailyRunCap`).

```json
{
  "rows": [
    {
      "path": "operations.dailyRunCap",
      "value": 300,
      "origin": { "file": "factory.yaml", "line": 58 },
      "note": "takes effect at apply"
    }
  ]
}
```

- `origin` is `{file, line}`, or the string `built-in` for a default.
- `note` says what the value means or when it takes effect.
- No action serves these rows yet. A settings pull request's body lists each edit's before and after
  values instead.

## The `factory install --frozen` check (not built yet)

Plan §8.4 asks for `factory install --frozen` as a required status check on control-repo pull
requests that touch the lock or the vendored files. The command exists: it writes nothing and exits
non-zero on any difference. The required check does not exist yet. #210 left it as a follow-up
(owner question 4): a control-repo-only ruleset and a workflow template that always reports. Until
then, the service's apply checks still refuse a changed vendored file (`vendored-file-changed`) and a
blueprint that differs from the packs (`blueprint-differs`).
