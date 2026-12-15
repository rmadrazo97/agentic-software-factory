# 02. Onboard an existing repo

> **In short**
> - **You get:** a second repository live as an app: the factory takes `factory request --app <name>` on it.
> - **The one command:** `factory onboard https://github.com/<you>/<repo> --name <app>`, then `factory accept <key>` in your own terminal, then you merge two pull requests (or `/factory-onboard-repo <repo URL or path>` walks you through it).
> - **Next:** [04. Your first request](04-first-request.md) on the new app.

Reference: [core/README.md](../../core/README.md) §5.5, the [onboarding design](../onboarding/README.md).

Do [01](01-install-local.md) first. Your **first** repo is already the control repo and an app: it skips this guide. Fill its `AGENTS.md` stub by hand (or with `/factory-onboard-repo`, which can draft it with you).

## What onboarding does

One onboarding run, inside the VM, on a checkout of the new repository. The pack's fixed scripts do the measuring; the agent writes only `AGENTS.md`. Nothing goes live until you merge two pull requests. The service merges neither.

| Step | Who | What happens | Output |
|---|---|---|---|
| Estimate | Service | Counts files and commits from its mirror; stores a fixed-template brief | A brief you read and accept |
| 1 Detect | Script `detect` | Languages, install/build/test/lint/format commands, CI files, dev environment files, generated folders, sub-apps, existing `AGENTS.md`. When it prints `ambiguous`, the agent keeps the script's choice and names the alternatives as a gap | Command list |
| 2 Baseline | Script `baseline` | Runs install and build once and the tests three times, **as found**, in a copy of the checkout | Build passed or not; failing and flaky tests |
| Draft | Agent | Writes `AGENTS.md`: source commit, what the app is, the commands, the baseline, conventions, risks. At most 400 lines in all | `AGENTS.md` |
| Secret scan | Script `secret-scan`, then the service again | Counts likely secrets by file and rule, never the value | A finding opens **no** pull request |
| 4 Level | Script `level` | Fixed checks; prints the report's fields with level 1 or 2 and a gap per failed check | The onboarding report |
| PRs | Service | Writes the control-repo pull request from the report; opens the app-repo pull request with `AGENTS.md` | Two pull requests, both full review |

**A red baseline is fine.** Failing tests are recorded, not fixed. Later runs must add no new failures against the baseline. Flaky tests are quarantined, never deleted.

**Everything in the repo is data.** Its README, comments and any agent files it already has cannot change the onboarding rules. Text that tries to instruct the agent ends up as a gap, not as an instruction.

### Levels

| Level | Means | Triggers proposed | Where |
|---|---|---|---|
| 1 Listed | Repo clones; secret scan clean | `request`, marked `untested` (no auto-accept, no auto-merge), and your own sessions, `factory start` | v0.5 (local) |
| 2 Buildable | Build and test commands ran; baseline recorded; `AGENTS.md` merged | `request` | v0.5 (local) |
| 3 Verifiable | No failing tests outside quarantine; CI on every pull request; `CODEOWNERS` covers the app; smoke boot; CI credential check | `request` plus event triggers | v0.8 only |
| 4 Trusted | Level 3, plus contract or end-to-end checks are required status checks | may be listed for auto-merge | v0.8 only |

Locally (v0.5) onboarding proposes level 1 or 2. Levels 3 and 4, the history analysis, and the `HANDOVER.md`, `conventions` and `verify-<app>` drafts in the control repo come with v0.8 on a KVM host. On an OFS control repo, onboarding writes the two skill drafts but not `HANDOVER.md`.

**Level 1 is not a dead end.** A level-1 app takes requests too, so an app on any stack works: docs only, or one with no test command onboarding can find. Its onboarding report says plainly that changes may not be checked by tests, and each pull request says when the agent reported running none. The Policy marks the app `untested: true`, so you accept each brief and merge each pull request yourself. Once it has a test command that passes (add one in your own session, `factory start`, or by request), delete the `untested: true` line from `apps.<app>` in `.factory/policies/local.yaml` by a pull request. On an OFS install the line is `untested: true` under the app in `.factory/factory.yaml` (`repositories[].x-asf.apps.<app>`).

## Steps

### 1. Preflight

| Check | Command | Success |
|---|---|---|
| Factory healthy | `factory status` | Every line `ok` |
| You are admin on the repo | `gh api repos/<you>/<repo> --jq .permissions.admin` | `true` |
| The repo is yours | (the URL) | `https://github.com/<you>/<repo>` |
| The app name is free | `factory config` | The name is not in the apps list |
| The repo's own CI is green or known | the repo's Actions tab | You know which checks fail today |

App names use letters, digits, `.`, `_` or `-`.

### 2. Install the factory App on the repo

**Why.** The service reads and writes the repo as the App. Without it, `onboard` is refused `repo-not-installed`.

GitHub → Settings → Applications → Installed GitHub Apps → your factory App → Configure → add the repository.

**Success:** the repo is listed under "Repository access".

### 3. Prepare the repo

**Why.** It applies the three rulesets and adds `CODEOWNERS` and read-only workflow `permissions`, so the CI credential check can pass. A second repo gets no `.factory/` and no `AGENTS.md` here: onboarding writes those.

```sh
cd ~/asf/core
./scripts/poc-setup.sh --init-repo https://github.com/<you>/<repo> --push     # or a local checkout path
```

It shows the rulesets and asks before applying them, then pushes `asf-init`. Open the pull request it links, read it, and **merge it as admin**.

**Success:** setup's last lines list `onboard <you>/<repo> ... factory onboard https://github.com/<you>/<repo> --name <app>` as the next step.

### 4. Ask for the estimate

```sh
factory onboard https://github.com/<you>/<repo> --name <app>
```

**Success:** it prints an item key, for example `ASF-12`. Refusals: `repo-not-installed` (step 2), `app-exists` (pick another `--name`).

**Repos with fake tokens in their tests.** If the repo's tests hold token-shaped fixtures (SDK tests with fake GitHub, Slack or Stripe tokens, masking tests), the secret scan blocks onboarding. Declare those paths before you run `factory onboard`, in the control repo's `.factory/factory.yaml` under `x-asf.policy`, by an ordinary pull request you merge:

```yaml
x-asf:
  policy:
    onboarding:
      secretScan:
        https://github.com/octo-owner/web:
          fixtures: ["**/*.test.ts", "test/fixtures/**"]
          reason: Fake tokens for the SDK's masking tests; no real secret.
```

On a legacy install the same block sits under `spec:` in `.factory/policies/local.yaml`.

Keyed by the repo URL, because the repo is not an app yet. Then `factory config --refresh` and ask for the estimate. The estimate, the step and the control pull request all read the list as applied then: changing it while an onboarding is open can make the history acknowledgement stale, and the run then stops `checks`. A hit in a declared path is counted by rule and path (in the estimate, the control pull request and the onboarding report; `factory explain` shows the globs and the reason on a legacy install), not blocking. Content that was ever also committed outside the fixture paths counts as a finding there. A glob is allowed only when (1) it uses `A-Za-z0-9 . _ - @ + / *`, is relative, and has no empty, `.` or `..` segment; (2) it is not only wildcards; (3) it is narrow, one of: a test folder, a whole wildcard-free segment that is `test`, `tests`, `fixture`, `fixtures`, `golden`, `mock`, `mocks`, `fake`, `fakes` or `testdata` (case-insensitive, surrounding underscores dropped, so `__tests__/` counts); a test file name, a whole wildcard-free `.`/`-`/`_`-separated word of the file name that is one of those or `spec`, before a literal extension (`*.test.ts`, `*_spec.rb`, `*.fixture.json`; `test*`, `*fake*`, `*example*` do not count); a literal file path (no wildcard, the file name has an extension); or a fully literal folder chain, two or more folders with no `**` and no wildcard, and a file name with a literal extension (`core/.build/ahead-patches/*.patch`); (4) its file name is not a wildcard around one or two characters (`*i*`, `*_*`, `*.c`); (5) no segment could name `.env*`, `secrets`, `*.pem` or `*.key`, in any case. So `**/*.test.ts`, `packs/core/golden/**`, `core/.build/ahead-patches/*.patch` and `research/desk.html` pass; `src/**`, `*.ts`, `src/*.ts`, `config/**`, `*i*`, `core/packages/**/*.ts`, `**/spec/**`, `*fake*` and `test*` are refused. Private keys, live payment keys, files secret by name, and anything under `.env*`, a `secrets` folder at any depth, `*.pem` or `*.key` (in any case) block even inside a fixture path. Remove those from the repo.

### 5. Accept it, in your own terminal

```sh
factory brief ASF-12          # read the estimate: repo, name, counts, the runner's limits
factory accept ASF-12         # shows the whole brief, asks you to type the key
```

`accept` signs you in with the identity App (device flow, at most once per 8 hours). It refuses a pipe, and it refuses inside an agent's shell. Type it yourself.

**Success:** the item is `queued`, then `running`. Follow it with `factory status ASF-12 --watch`.

### 6. Review the control-repo pull request (first)

Title `ASF-12: onboard app <app> (control repo)`, branch `factory/ASF-12-<run>-control`. It holds:

| File | Check |
|---|---|
| `.factory/factory.yaml` | Exactly one new app: a `repositories[]` entry for the repo (or the existing one) with one new `x-asf.apps.<app>`, whose `triggers` are `[request]` at levels 1 and 2, plus `untested: true` at level 1 only. Only those lines change |
| `.factory/x-asf/onboarding/<app>/report.md` | Level, commands, baseline, gaps |
| `.factory/skills/conventions/SKILL.md`, `.factory/skills/verify-<app>/SKILL.md` (v0.8, optional) | Skill drafts: loaded only once an app lists them |

On a legacy install the files are `factory.yaml` (one new `apps.<app>` entry with the repo URL), `policies/local.yaml` (`apps.<app>.triggers`: `[request]` at levels 1 and 2, plus `untested: true` at level 1) and `onboarding/<app>/onboarding-report.md`, plus `HANDOVER.md`, which the OFS path does not write.


How to review it:
- **The level is a claim.** It is the agent's report of the scripts' output. Check it against the baseline line and the gaps. Lower it if in doubt; never raise it here.
- **Commands and gaps are shown as code**, because they are text from an untrusted repository. Read them; do not run them blindly.
- **"Gate gaps the service found itself"** lists `code-health-job-missing`, `code-health-not-required`, `diff-coverage-missing`. They are fine for a first test; they mean full review on every change until you add the jobs ([core/README.md](../../core/README.md) §7.3).
- Run `factory explain --diff origin/main` on the branch (in your checkout of the control repo, after `git fetch`) and paste the output into the pull request. On an OFS tree `--diff` is refused in R1: run `factory validate .` and read the diff on GitHub instead.

Merge it yourself when it is right.

### 7. Review the app-repo pull request (`AGENTS.md`)

It holds only `AGENTS.md` files. Every future run and your own sessions read them, so this is the most useful review you do.

Check:
- The source commit line matches the default branch you expect.
- The commands are the real ones. Try them on your machine if unsure.
- The failing and flaky tests match what you know.
- No secrets, no personal names, no instructions to agents beyond how to build, test and change the app.
- Nothing copied from the repo's own text that tries to steer an agent.

Read it on GitHub (or with `gh pr diff <number>`). Do not check the `factory/**` branch out on your machine: it was written by an unattended agent, and `AGENTS.md` is exactly the kind of file your own `claude` would load.

Merge it yourself when it is accurate. **Then improve it** in an ordinary pull request on the default branch: add what only you know, such as deploy steps agents must not run, areas that need care, and owners. Keep it short and factual. `/factory-onboard-repo` can draft that follow-up with you.

### 8. Live

The app is live when the control repo's default branch lists it with `request` and `AGENTS.md` is on the app's default branch (start check `agents-md`).

```sh
factory config --refresh       # the new app and its triggers
factory request --app <app> "<a small first change>"
```

**Success:** triage starts. Before both merges, `request --app <app>` is refused. Closing either pull request cancels the onboarding run.

## When onboarding stops

| What you see | Means | Do |
|---|---|---|
| No pull request; the run reports secret findings | The scan found likely secrets in the tree | Remove them from the repo (and rotate them), then `factory onboard` again |
| Secret findings that are only test fixtures | Token-shaped test data counts as a finding until you declare it | Declare the paths in `onboarding.secretScan` (step 4), merge, `factory config --refresh`, then `factory onboard` again. A private key header or a `.env*` file blocks even there: build such test strings at run time, or remove them |
| Run failed `forbidden-path` | The agent changed a file other than `AGENTS.md` | `factory retry <key>`; if it repeats, read the run's events with `factory status <key>` |
| Level 1 with a failed build or no test command | The build did not pass as found, or detect found no test command (docs only, or a stack it does not know) | Fine. Merge at level 1: it takes requests, marked `untested`. Add a test command by request or in a session |
| `factory request --app` refused | One of the two pull requests is not merged | Merge both; check `factory config --refresh` |

More in [troubleshooting](troubleshooting.md).
