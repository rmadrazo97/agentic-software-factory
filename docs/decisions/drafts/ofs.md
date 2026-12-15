# Draft: the Open Factory Spec as the only factory-definition format (decision 95)

> 2026-12-11 · **Decided by the owner on 2026-12-11; the number is proposed.** 92 is [named instances](named-instances.md), 93 is [parallel live steps](parallel-live-steps.md) and 94 is [declared CI runners](declared-ci-runners.md), so this one takes 95. Renumber it at merge. The design and work packages are in [plan-ofs.md](../../poc/plan-ofs.md) (spec v3). The row moves into the decision table in WP9.

## Decision row

| # | Item | Decision | Why | Code |
|---|---|---|---|---|
| 95 | Factory definition format | **The Open Factory Spec v0.1 is the only factory-definition format**, read as the restricting **ASF profile 1**: the control repo's `.factory/` is the OFS root, and ASF-only meaning sits under `x-asf`. **The OFS core fields bound what a run gets**; a deviation register lists where ASF replaces OFS runtime semantics (deterministic service foreman, `asf:` predicates instead of prose `when`, attachment-only skills, and others). **Everything that changes behaviour is code**: the host keeps only bindings, typed secret bindings (use + allowed hosts) and a short list of trust anchors (owner, organisation, door auth mode, destination allowlists); every `.factory` change is owner-reviewed (CODEOWNERS and the committed ruleset, checked at apply); pause and app kills are code with an instant emergency stop that is always reconciled by PR; CLI, MCP and console changes become control-repo PRs. **Packs are vendored OFS fragments**, pinned by lock v2 and **re-verified upstream at apply**; packs cannot govern (stronger than inv-25). inv-92 keeps two keys for inbound modules (a code switch + a host secret binding) and is redefined for schedules and Ask, which become one code file each. The fixed kit is listed per stage in `x-asf.compose`; runtime prompt additions stay in service code. Refused for now: scorers, benchmarks, per-worker models, MCP servers, GitHub/Slack/Linear/Jira triggers. Warp's runtime cannot load ASF trees (it reads `v1alpha1` and rejects `x-` keys); that is accepted | One open, documented format; every prompt and setting readable and reviewable in one place; the owner's rule that everything is code | `core/packages/{ofs,factory}`, `api/src/{config,deploy,actions}.ts`, `seams` Forge, `service/src/{apply,config,main,wiring}.ts`, CLI `install/init/migrate/settings`, `packs/*/ofs`, `core/scripts/*` |

## As built for R1 (WP8c)

The row stands as decided. Building it showed these differences in detail. Each is an owner question
in its pull request, with a fail-closed default.

- **Decision 95 code paths.** Add `service/src/{apply-ofs,drift}.ts`, `service/src/settings/`
  and `service/src/run/{operations,stop-pr}.ts`, `core/scripts/ci-local/runners.yaml`, and CLI
  `validate`, `explain`, `operations` and `github rulesets` (#204, #206, #207, #208, #210, #213).
- **When settings take effect.** Automation switches take effect at the next service start, not at
  apply, because modules are wired at start (#206).
- **`settingsPropose` is narrower than §7.6.** It excludes `addApp` (only onboarding calls it), and a
  pause reason is one line of at most 300 characters (#206).
- **The `legacy-format` notice of §11.2 is not built.** A legacy tree applies as before; a legacy
  tree after an OFS apply is refused (`legacy-format-downgrade`).
- **Pausing is not a settings proposal.** `settingsPropose` refuses pause edits (`operations-owned`);
  `pause`, `kill` and `resume` own those keys and open their own pull request (#206, #208).
- **`operations`** (#213) is served to the CLI and MCP, not the console door.
- **Not built in R1:** the `factory install --frozen` required
  check (#210, owner question 4), served explain rows with OFS origins (the CLI prints them), and the
  `operations.reconciled` run-log event (#208, owner question 1: it would change the X-1 snapshot).
- **The docs examples** (`docs/factory-as-code/examples`) are lock-less trees, because a lock would pin
  a commit of a tag that does not exist yet. The legacy examples are frozen in `@asf/spec`'s test
  fixtures until WP9 deletes it.

## The pin

OFS upstream `warpdotdev/open-factory-spec` at `a2e08ab586c0c962b19a74cec89781c8bd6f88fa` (2026-12-10, MIT), vendored verbatim with checksums. See [docs/ofs](../../ofs/README.md).

## Releases

- **R1** (after WP8c): one dual-read release. The service applies legacy and OFS trees, and `factory migrate` converts a legacy tree.
- **R2** (WP9, only with the owner's go-ahead): the legacy format, lock v1 and the legacy loader are removed.

## Follow-ups (out of scope for R1 and R2)

- **Running on Warp.** It needs Warp to ship OFS 0.1, with an importer and exporter.
- **Scorers and benchmarks.** Their schemas are validated; their invariants (OFS §6.8) are deferred.
- **Client kit workflow variables** (`FACTORY_MIRROR_IMAGE`, `FACTORY_APP`, … in client repos) rendered as literals.
- **An apply-time owner-approval check per commit**, for control repos with more than one admin (plan §16 Q10, §17 item 14).
- **A configurable pipeline.** The blueprint is fixed in profile 1.
- **Profile-1 refusals that could be lifted later:**
  - per-worker `model`, `harness` and `runner`;
  - worker `secrets`, `mcpServers`, `requiredRepos` and `networkPolicy`;
  - factory `mcpServers`;
  - GitHub, Slack, Linear and Jira triggers, and the `factory` provider.

## Base drift since the spec was written

The spec names base `93a8c1e`. Main has since merged:
- #86: declared CI runners. This is the "#86 merged first" order of §11.4, and `ciRunners` is already in the Policy.
- #87: the setup-script test canary.
- #88: onboarding render with the control repo's lock.
- #96: the pnpm 11 sandbox variables.

None of these changes the design.

## Open items for the owner (plan §16)

The spec's defaults apply unless the owner answers. One addition, raised in WP0:

- **Q12. Test scope for factory runs.** §0 asks each WP to run `pnpm test` across all projects. The factory's own `verify-factory` skill forbids factory agents from running the full vitest workspace and `setup-script.test.ts` on the owner's Mac (the 2026-12-09 browser-tab incident). Default: factory runs execute the touched packages' tests and the named acceptance tests; the full suite runs in CI (`core.yml`, the local runner), which gates every merge.
