# Decision-doors setting, status and the amended accept record

Adds the owner's decision-doors setting to the control repo, shows the effective doors in status, and amends the decision record that made accept CLI-only. This is the first of five changes. No new door accepts anything yet.

## Goal

The owner wants to accept, adjust, cancel and answer from more doors than the CLI: always the web console, and MCP and chat when they turn those on. This change adds the switch for that. It is a setting kept as code in the control repo, with allowed values `cli`, `console`, `mcp` and `chat`. It defaults to `cli` and `console`, and `cli` can never be removed. Status shows which doors are on. The decision record changes from "accept is CLI-only" to "accept is a human owner decision with proof, made on the doors the owner turned on in config". Later changes (console door, adjust/cancel/answer, MCP, chat) read this setting, so it has to ship first. Order: this is change 1 and depends on none; change 2 comes after 1, change 3 after 1 and 2, change 4 after 1 and 3, change 5 after 1 and 3. Implement as specified in `specs/GH-115/1-decision-doors-setting.md`: read that file first and follow its Change, Decisions and Tests.

## Today

- Accept is CLI-only in code. `ACTIONS.accept.doors` is `['cli']` and `CLI_ONLY_ACTIONS` lists `accept` and `takeover` (`core/packages/api/src/actions.ts`). `acceptDoorCheck` in `core/packages/service/src/intake/accept.ts` refuses every other door with rule `door`. MCP and Slack get the `AcceptHandover` instead (`ACCEPT_HANDOVER_DOORS`).
- Door kinds are `cli`, `slack` and `mcp` (`core/packages/api/src/door.ts`). ADR-0003 and plan-v1.x ACC (`docs/poc/plan-v1.x.md:76`, "No new door kind: `DOOR_KINDS` stays three") say so.
- The owner's standing accept policy already lives in the control repo's local policy, an always-human path that no run can widen: `spec.autoAccept` and `spec.acceptFromTracker`. It is parsed by `@asf/spec` (`schemas/asf.dev/v1alpha1/policy.schema.json`, `src/generated/policy.ts`, `src/subset-table.ts`, `src/effective.ts`, `src/combine.ts`, `src/guardrails.ts`, `src/explain/policy-rows.ts`). The effective config is in `core/packages/api/src/config.ts`.
- `status` with no key returns `kind: 'factory'` (health and open items). It says nothing about doors.
- The decision record: `docs/decisions/README.md` decision 24 ("Accept at the chat door"), the Tensions row "Security 5: chat cannot complete accept" and decision 57. The security invariant is `docs/security/README.md` invariant 5. The code comments that cite them are in `actions.ts` and `intake/accept.ts`.

## Change

- **Setting.** A new optional field `spec.decisionDoors` in the control repo's local policy (`.factory/policies/local.yaml`), next to `autoAccept`. Its value is a list of distinct door names from `cli`, `console`, `mcp` and `chat`.
  - Absent: the effective doors are `cli` and `console`.
  - The list must include `cli`. A list without `cli`, with an unknown name, with a duplicate or that is empty is a config problem with a clear message, for example "decisionDoors must include cli" or "decisionDoors: unknown door 'web'". It is reported like any other refused policy leaf: in `factory config`, in `factory explain` and in the config check on the pull request.
  - The rejected value never applies. The service keeps the decision doors from the last applied config, or the default when there is none. `cli` is in the effective set in every case.
- **Shared names in `@asf/api`.** `DECISION_DOORS = ['cli','console','mcp','chat']`, `DEFAULT_DECISION_DOORS = ['cli','console']`, and the effective field `EffectiveConfig.policy.decisionDoors` (always set, always includes `cli`). A pure helper `decisionDoorOn(config, door)` maps the service's door kinds to setting names (`slack` → `chat`; `console` is added as a door kind in change 2). Later changes call it before they offer or run any decision.
- **Status.** The factory `status` output gains `decisionDoors: DecisionDoor[]`, the effective list in the order of `DECISION_DOORS`. It is optional in the schema so an older service's answer still parses. The CLI's `factory status` prints one line, `Decision doors: cli, console`. `factory config` shows the same value with its origin (default or policy).
- **Record.** Amend decision 24 and the Tensions row in `docs/decisions/README.md` with a new dated entry: accept is a human owner decision with proof, made on the doors the owner turned on in `decisionDoors`. The CLI is always one of them. The console needs a GitHub sign-in no older than 8 hours. MCP needs the owner's OAuth session. Chat needs the owner's linked chat account. Over MCP and chat only items a person requested can be decided: with mcp on, an agent in the owner's MCP client can decide items a person requested; agent-raised items still need the CLI or console. The same holds for chat. kill, close, pause and resume stay on MCP and chat as today; the new rule covers accept, adjust and cancel only. Every decision is audited with its door. Reword `docs/security/README.md` invariant 5 to match. Add a dated note to ADR-0003 that the console is a fourth thin door, and amend `docs/poc/plan-v1.x.md:76` ("`DOOR_KINDS` stays three") the same way: change 2 adds `console`. Update the comments on `ACTIONS.accept`, `CLI_ONLY_ACTIONS` and `acceptDoorCheck` so they cite the amended record. Behaviour does not change in this step.
- Likely files: `core/packages/spec/**` (schema, generated types, subset table, effective, explain rows), `core/packages/api/src/config.ts`, a new `core/packages/api/src/decision-doors.ts`, `core/packages/api/src/actions.ts` (status output), the service's status handler, `core/packages/cli/src/render.ts` or the status command, and the docs above.

## Decisions

- **The setting lives in the local policy, not in `factory.yaml`.** It widens who and what can decide, like `autoAccept`. The local policy is the always-human path the brief means by "a normal config PR", and no run can widen it.
- **Note for the owner: where the setting lives.** It is `spec.decisionDoors` in `.factory/policies/local.yaml` in the control repo (the always-human path), not `.factory/factory.yaml`.
- **The setting uses `chat`, the service keeps door kind `slack`.** The setting names what the owner sees. Renaming the door kind would touch stored actors and the run log for no gain.
- **An invalid value never removes `cli`.** The brief says `cli` can never be removed. The service keeps the last good value instead of failing the whole config apply, so a bad PR cannot lock the owner out.
- **The status field is optional.** That keeps doors and an older service compatible, as other fields added after the fact already are.
- **No behaviour change here.** The setting is read and shown only. Each later change wires its own door, so each one ships and can be reverted on its own.

## Out of scope

- Any new door behaviour: the console door, adjust, cancel, MCP or chat decisions (changes 2 to 5).
- Changing who may accept on the CLI (v0.8 levels stay as they are).
- Per-app or per-person door settings.

## Acceptance criteria

- With no doors setting, the effective doors are cli and console, and status lists exactly those.
- A config that leaves out cli, or names an unknown door, is rejected with a clear error, and cli stays enabled.
- A valid decisionDoors list in the local policy (for example cli, console, mcp) is the effective list, and status and factory config show it.
- The decision record, security invariant 5, ADR-0003 and plan-v1.x.md:76 are amended: accept is an owner decision with proof on the configured doors, and over MCP and chat only items a person requested; agent-raised items still need the CLI or console.

## Tests

- `@asf/spec` unit tests: absent → default; `[cli, mcp]` → effective; missing `cli`, unknown name, duplicate and empty → one problem each, with the message text asserted.
- `@asf/api` `decision-doors.test.ts`: `decisionDoorOn` for every door kind, `slack` → `chat`.
- Service status test: the default config, a config with mcp, and an invalid policy after a valid one all list `decisionDoors` as expected, with `cli` present each time.
- CLI status render test: the `Decision doors:` line.
- Docs: a reviewer reads the amended decision row and invariant 5. The existing docs lint passes.

## Risks

- The policy schema is generated (`src/generated/policy.ts`) and gated by the subset table. A missed table row silently refuses the leaf. Check `subset-table.ts` and its test.
- Keeping the last good value on a refused leaf may differ from how other refused leaves behave. A reviewer should check this against `combine.ts`.
- The record amendment changes a security invariant. The owner should read the wording.
