# Draft: self-hosted CI runners the owner declares (decision 94)

> 2026-12-11 · **Decided by the owner on 2026-12-11; the number is proposed.** 92 is [named instances](named-instances.md) and 93 is [parallel live steps](parallel-live-steps.md), so this one takes 94. Renumber it at merge.

## Decision row

| # | Item | Decision | Why | Code |
|---|---|---|---|---|
| 94 | CI on a self-hosted runner | **The owner may declare self-hosted runner labels per repo**, in the owner's own Policy: `ciRunners.<https://github.com/owner/name>.{labels, reason}`. Rule 4 of the CI credential check (plan §11, invariant 14) accepts a job's `runs-on` when **every label is GitHub-hosted** (`ubuntu-*`, `macos-*`, `windows-*`, literal) **or declared for that repo**. The literal `self-hosted` counts as declared only beside a declared label in the same list (`[self-hosted, asf-ci]`). **Any other literal label now fails** (a tightening). Runner groups and expressions still fail closed; the AU-9 matrix exception applies the same label test to each matrix value. Only for a runner that gives each job a fresh, throwaway VM. **A pack policy cannot declare runners** (refused, and the combine floor drops them), as decision 75's `reviews: optional`. | The owner runs this repo's own CI on a runner on their Mac (one disposable Lima VM per job, no mounts, no host loopback: [ci-local-runner.md](../../ci-local-runner.md)) and wants the factory to work on this repo. Before this, the check refused that runner only by accident of an expression in `runs-on`, while it **accepted** any literal custom label such as `runs-on: asf-ci`: a hole. | `api/src/ci-runners.ts`, `spec` (policy schema `ciRunners`, combine table, `subset.ts`, `subset-table.ts`, guardrails, explain), `service/src/gates/workflows.ts` (`checkWorkflow(file, text, declared)`), `gates/ci-check.ts`, `gates/gates.ts` (`ciCheckKey` holds the labels), `onboard/repo-facts.ts`, `onboard/control.ts`; `.github/workflows/core.yml` and `core-weekly.yml`. |

## What the owner writes

In the owner's local Policy in the control repo (`.factory/policies/local.yaml` by default), under `spec`:

```yaml
ciRunners:
  https://github.com/rmadrazo97/agentic-software-factory:
    labels: [asf-ci]
    reason: one disposable Lima VM per job on the owner's Mac (docs/ci-local-runner.md)
```

- **Keyed by repo URL, not app.** An onboarding run checks a repo that is not in `factory.yaml` yet and has no `apps` entry, so the key mirrors `onboarding.secretScan` (issue 24). GitHub names compare case-insensitively; a repo named twice, in one file or in two local policies, is refused.
- **Labels.** 1 to 10 literal labels: letters, digits, `.`, `_` and `-`. Refused: an expression, a GitHub-hosted name (it passes anyway), and the labels every self-hosted runner gets at registration (`self-hosted`, `linux`, `macos`, `windows`, `x64`, `x86`, `arm`, `arm64`). Declaring one of those would accept every self-hosted runner the repo can reach.
- **Reason.** Required, one line, at most 300 characters. `factory explain policy.ciRunners` shows it with the labels and their lines.
- **The cache.** The check's cache key holds the declared labels (lower-cased, sorted), so adding or removing a label re-checks at once. With none declared the key is unchanged.

## What this does not do, said plainly

- **The isolation is declared by the owner, not verified by the factory.** The factory reads a label in a YAML file. It cannot see whether the runner behind `asf-ci` really starts a fresh VM per job, has no host mounts and no route to the factory's own ports. A runner that reuses a machine between jobs would let one pull request's job leave something behind for the next, and the check would still pass. The `reason` is there so the owner writes down what they are vouching for.
- **Recommended only for private repos where only the owner and the factory's App open pull requests.** A self-hosted runner runs whatever a pull request's workflow says. On this repo that is the owner and the factory (forks do not run workflows here: `run_workflows_from_fork_pull_requests` is off). On a public repo, or one with other writers, a declared runner is code execution on the owner's machine for anyone who can open a pull request.
- **Hosted labels are matched by name, and by pattern, not by GitHub's live list.** A name in those families passes when it has a version, `latest` or `slim`, then any of the suffixes `-arm`, `-arm64`, `-intel`, `-large`, `-xlarge`, `-vs<year>` or `-<n>-cores` (`ubuntu-24.04-arm`, `macos-15-xlarge`, `windows-2025-vs2026`, `ubuntu-latest-8-cores`). Any other name, such as `ubuntu-gpu` or a larger runner with an organisation-chosen name, fails until GitHub's naming is added here or the label is declared. A self-hosted runner registered as `ubuntu-latest` would pass as hosted. Registering a runner needs repo or organisation admin, which the check's other rules already keep from the factory's App.
- **The simple list rule.** `[self-hosted, linux, asf-ci]` fails unless `linux` is declared too, and `linux` cannot be. Write `runs-on: asf-ci` or `[self-hosted, asf-ci]`.

## The tightening

Until now any literal label without `self-hosted` in it passed rule 4, so `runs-on: asf-ci` or `runs-on: my-box` was accepted as if GitHub hosted it. Now only the hosted families and declared labels pass. **getrusty and asf-gui use only hosted labels**, so they are unaffected. A client repo with a custom label (a larger runner with an organisation-chosen name, say) now fails with `workflow-self-hosted` and the fix text "run on GitHub-hosted runners (ubuntu-\*, macos-\*, windows-\*) or declare the self-hosted label in the owner's Policy (ciRunners, decision 94)".

## This repo's workflows

- `core.yml`: every job has `runs-on: asf-ci`, a literal. The old `${{ vars.ASF_CI_RUNNER || 'ubuntu-24.04' }}` was an expression, which rule 4 refuses whatever it resolves to. The repo variable is no longer read.
- The Sunday week-boundary run (#54) moves to **`core-weekly.yml`**, triggered only by `schedule` (the same cron) and `workflow_dispatch`, which is out of rule 4's scope. `core.yml` keeps `push` and `pull_request` only: mixing `schedule` into it failed `workflow-trigger`.
- Going back to GitHub-hosted runners: set `runs-on: ubuntu-24.04` on every job in both files, then remove the `ciRunners` entry.
- A test reads both files from the repo and checks them with `['asf-ci']` declared, and that `core.yml` fails without it.

## Rollout order (fail closed in every mix)

- **An older service with a Policy that sets `ciRunners`** fails validation on it (its schema has no such key). Update the service first, then add the Policy entry.
- **A new service with no `ciRunners`**: only hosted labels pass. This repo's `core.yml` fails the check until the owner adds the entry (it failed before too, on the expression and the `schedule` trigger); the owner's other repos are unaffected.
