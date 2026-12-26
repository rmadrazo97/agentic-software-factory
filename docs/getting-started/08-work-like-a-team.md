# 08. Work with your factory like a team

> **In short.** Ask for work in plain words on the app's GitHub issues: from your phone, from Claude Code (`/factory`), or with `factory request`. The factory replies on the issue like a developer would. With `autopilot: true`, low-risk work is built, checked by the review agent and merged with nobody involved; medium risk needs one `/approve` before the merge; high risk needs `/accept` at the start and `/approve` before the merge. On an existing install, turning it on takes one pull request in your control repo, two CI jobs and one GitHub setting in the app repo, and a restart ([§2](#2-turn-it-on)). Then [§5](#5-check-it-works) proves it with one test issue.

## 1. What a day looks like

```mermaid
flowchart LR
  A[You or a teammate<br/>open an issue] --> B[Factory: 'We're looking at this'<br/>kind, risk, questions]
  B -->|low or medium risk| C[Build, CI, fix]
  B -->|high risk| H{{You: /accept}}
  H --> C
  C --> D[Review agent]
  D -->|changes| C
  D -->|approved, low risk| E[Merged, 'Merged' on the issue]
  D -->|approved, medium or high| M{{You: /approve}}
  M --> E
  D -->|comment starting /factory,<br/>parent PR still open| F[Follow-up: its own PR,<br/>stacked on the parent's branch]
  F --> FA{{You: /accept}}
  FA --> C
  E -->|comment starting /factory| G[Follow-up from main]
  G -->|a rule may take it| C
```

| Who | Does | Sees |
|---|---|---|
| Anyone (business, design, engineering) | Opens an issue with the `factory` label, in plain words | Plain-language replies, questions and "Merged" |
| You (Ship), the repo's writers (Build) | Their requests start on their own within the rules; `/accept` (you and Build) and `/approve` (you and Ship only) | The same, plus the two commands |
| Engineer | Reads the folded details: PR, checks, files, review findings | `factory status <key> --detail`, the review brief |

Only your GitHub login or a registered member's counts. Anyone else's comments are ignored.

## 2. Turn it on

This is for an install made with `core/scripts/poc-setup.sh` (guide 01): the app is your control repo (`repo: .`) or a repo you onboarded. Every change lands in files you merge yourself; no run can change them. Do the steps in this order: each one keeps the CI credential check green.

**New install instead?** `./scripts/poc-setup.sh --init-repo <repo> --autopilot` (or answer `y` when it asks) writes `autopilot: true` for you. It relaxes no review, so then do steps 3 and 5 below.

### Step 1. Update the factory and pick the core pack's new ref

A core pack pinned before the review agent has no `core:review` kit: every agent review is refused and nothing merges by itself. `factory status` says so in one line (`Review agent can't run: update the core pack …`).

```sh
cd ~/asf && git pull                     # your factory checkout; push your fork if it is ahead of GitHub
cd core && pnpm install --frozen-lockfile && pnpm build
git -C ~/asf rev-parse HEAD              # the new packs.core.ref (or a vX.Y.Z tag on HEAD)
```

The running service still runs the old code. Nothing else is needed here: the restart in step 4 applies the release's database migrations and updates the VM's runner before it starts the new code. Until then, `scripts/poc.sh status` lists the pending migrations.

### Step 2. One pull request in the control repo

On a branch of your control repo:

**`.factory/factory.yaml`** (setup already wrote the app, `x-asf.policy.mergeTiers.approveMerge`, `x-asf.policy.packs.allow` and the core pin; add or change the marked lines):

```yaml
repositories:
  - owner: octo-owner
    name: getrusty
    x-asf:
      apps:
        getrusty:
          triggers: [request]
          reviews: optional        # add
          tracker: issues          # add: ask on the app's own issues (the App needs Issues: read and write there)
          maxParallelRuns: 1       # add: one run at a time, no conflicting PRs
          # skills: [visual:explain]               # with the visual pin below
          # toolchains: { rust: 1.91.1 }           # then: factory vm toolchain sync
x-asf:
  packs:
    core: { git: https://github.com/<you>/<factory repo>, ref: <new ref from step 1>, path: packs/core }   # change the ref
    # visual: { git: https://github.com/<you>/<factory repo>, ref: <same ref>, path: packs/visual }      # the feature explainer
  policy:
    autopilot: true                                   # add
    mergeTiers: { approveMerge: { maxLines: 200, require: [factory/verify] } }
```

- `autopilot: true` turns on standing accept rules, `/accept` on the issue, the review agent, agent-reviewed auto-merge and `autoMergeMaxRisk: low`. With no `mergeTiers.autoMerge` of yours, it adds `autoMerge: { paths: ["**"], maxLines: 100, mode: agent-reviewed }` (capped by `approveMerge.maxLines`). That tier only ever narrows: protected paths, dependency manifests and your `areas` are full review before it is read.
- `reviews: optional` is your choice, per app. It tells the factory that you relax GitHub's required review on that repo's default branch (step 3). Without it, every pull request on the app still waits for your approval, which is a safe way to start. If the app is your control repo, relaxing reviews also lets anyone with write access merge a `.factory/**` change without a review (the factory itself never merges one). Keep write access to yourself, or move the app to its own repo.
- To choose the paths yourself, write the tier: `mergeTiers: { autoMerge: { paths: ["src/**", "docs/**"], maxLines: 100 } }`. Autopilot then only sets its `mode`.

On a legacy install the same keys are split: `autopilot`, `mergeTiers` and the app's `triggers` and `reviews` under `spec` in `.factory/policies/local.yaml`; `packs` and the app's `repo`, `tracker`, `maxParallelRuns`, `skills` and `toolchains` under `spec` in `.factory/factory.yaml`.

The `visual` pack comes from the same factory checkout as the core pack: its URL is already in `packs.allow` and the App is already installed there. No pack repo of yours.

Then, in the control repo:

```sh
factory install --update                 # rewrites the copied pack files and .factory/factory.lock for every pack listed
factory validate .
factory explain policy.autopilot         # legacy tree only in R1: "missing" must not list mergeTiers or apps.getrusty.reviews
git add .factory && git commit -m "Turn on autopilot" && git push    # open the PR, merge it yourself
```

`factory install --update` prints `note: core … has no review agent kit` if the ref is still too old.


### Step 3. The app repo: two CI jobs and the review rule

Only for apps marked `reviews: optional`. Nothing merges by itself without all three:

1. **Add the `code-health` and `diff-coverage` jobs** ([core/README.md](../../core/README.md) §7.3) by a pull request you merge. The App cannot write `.github/`. Without `diff-coverage`, every change reads `would auto-merge: no (coverage-unknown)`. The templates are set up for a JavaScript app; for a Rust app, use the variant below.

   <details><summary>A Rust app (like getrusty)</summary>

   The factory reads only two statuses on the PR's head: a check named `code-health` and the status `diff-coverage`, both `success`. It reads no coverage file itself; the `diff-coverage` job does.

   **`code-health`**: put this in `.github/workflows/code-health.yml` (onboarding looks for that path) instead of the template's Biome and jscpd job:

   ```yaml
   name: code-health
   on:
     pull_request:
   permissions:
     contents: read
   concurrency:
     group: code-health-${{ github.event.pull_request.number }}
     cancel-in-progress: true
   jobs:
     code-health:
       name: code-health          # the status name the factory reads
       runs-on: ubuntu-24.04
       timeout-minutes: 30
       steps:
         - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
           with:
             ref: ${{ github.event.pull_request.head.sha }}
             persist-credentials: false
         - name: Install the toolchain (or let rust-toolchain.toml pick it)
           run: rustup toolchain install 1.91.1 --profile minimal --component clippy,rustfmt && rustup default 1.91.1
         - run: cargo fmt --all --check
         - run: cargo clippy --all-targets --locked -- -D warnings
   ```

   **`diff-coverage`**: copy the template as §7.3 says (the `.rs` files are already in its `config.json`, and `coverage` stays `coverage/lcov.info`). Replace only the two app steps of its `tests` job:

   ```yaml
         - name: Install the app's dependencies
           run: |
             rustup component add llvm-tools-preview
             cargo install cargo-llvm-cov --locked --version 0.6.15
         - name: Run the tests with coverage
           run: |
             mkdir -p coverage
             cargo llvm-cov --workspace --locked --lcov --output-path coverage/lcov.info
   ```

   In `config.json`, add the crates' own test folders to `exclude`, by exact path (for example `crates/engine/tests/**`): the default list holds only a top-level `tests/`, because an entry such as `**/tests/**` would also hide product code in a folder of that name.

   Keep the template's other steps (its Node step reads the rule's config). The rule reads lcov or Cobertura XML from the path `config.json` names. A change to `.github/**` never merges by itself, so a PR cannot loosen these jobs on its own.

   **A crate that is not at the root.** The commands above assume one crate (or workspace) with its `Cargo.toml` at the repo root. Otherwise, give every `cargo` command `--manifest-path`. For several crates, for example in `rewrites/<slug>/`, loop over them. In `code-health`, replace the two `cargo` steps with:

   ```yaml
         - run: |
             set -euo pipefail
             manifests=(rewrites/*/Cargo.toml)
             [ -e "${manifests[0]}" ] || { echo "no Cargo.toml under rewrites/"; exit 1; }
             for m in "${manifests[@]}"; do
               cargo fmt --all --check --manifest-path "$m"
               cargo clippy --all-targets --locked --manifest-path "$m" -- -D warnings
             done
   ```

   It fails when no crate matches, so a wrong path never turns the required check green having checked nothing. If the repo may have no crate yet, say so in the step with its own explicit test, not a silent glob.

   `cargo` still runs from the repo root, so a `rust-toolchain.toml` inside a crate's folder is not read: keep the `rustup default` line.

   **A mixed repo** (Node tests plus Rust crates): both reports go into the one file `config.json` names. Node writes repo-relative `SF:` paths; `cargo llvm-cov` writes absolute ones, so strip the checkout path. Replace the two app steps of the `tests` job with:

   ```yaml
         - name: Install the app's dependencies
           run: |
             set -euo pipefail
             npm ci                     # if the Node tests import packages
             rustup toolchain install 1.91.1 --profile minimal --component llvm-tools-preview
             rustup default 1.91.1      # a rust-toolchain.toml in a crate's folder is not read here either
             cargo install cargo-llvm-cov --locked --version 0.6.15
         - name: Run the tests with coverage
           run: |
             set -euo pipefail
             shopt -s nullglob
             mkdir -p coverage
             node --test --experimental-test-coverage \
               --test-reporter=spec --test-reporter-destination=stdout \
               --test-reporter=lcov --test-reporter-destination=coverage/node.lcov tests/*.test.mjs
             cat coverage/node.lcov > coverage/lcov.info
             for m in rewrites/*/Cargo.toml; do
               slug="$(basename "$(dirname "$m")")"
               cargo llvm-cov --manifest-path "$m" --workspace --locked --lcov --output-path "coverage/$slug.lcov"
               sed "s#^SF:$GITHUB_WORKSPACE/#SF:#" "coverage/$slug.lcov" >> coverage/lcov.info
             done
   ```

   getrusty's [`code-health.yml`](https://github.com/rmadrazo97/getrusty/blob/main/.github/workflows/code-health.yml) and [`diff-coverage.yml`](https://github.com/rmadrazo97/getrusty/blob/main/.github/workflows/diff-coverage.yml) are a working setup, with the Linux libraries its desktop crates need ([getrusty#10](https://github.com/rmadrazo97/getrusty/pull/10)).

   **Known limitation.** A `lib.rs` that holds only `pub mod` and `pub use` lines has no lines `cargo llvm-cov` can measure, so it is left out of the lcov file. When a PR changes such a file, `diff-coverage` is red with `not-in-report`. Do not loosen the rule or its `config.json` to get past it: that PR waits for you ([#41](https://github.com/rmadrazo97/agentic-software-factory/issues/41)).
   </details>

   **The pull request that adds `diff-coverage` is red, by design.** Its own `diff-coverage-tests` fails with `fatal: path '.github/diff-coverage/config.json' exists on disk, but not in '<base>'`, and `diff-coverage` is skipped. The job reads its rule from the merge base, which does not hold it yet, so it fails closed. It is not a required check, so merge that PR anyway; the next PR runs it for real. Never weaken the job to make it green. (The template's `code-health` is red the same way until its files are on the default branch.)

2. **Edit the ruleset `asf-default-branch`** (GitHub → the repo → Settings → Rules), after step 2 is merged:
   - "Require status checks to pass": add `code-health` (at least one required check).
   - "Require a pull request": required approvals `0`, untick "Require review from Code Owners" and "Require approval of the most recent reviewable push". With that last one on, GitHub can still ask for one approval at count `0`.
   - Keep "Block force pushes" and "Restrict deletions". Keep the App off the bypass list.

### Step 4. Replies on the issue, then restart

In `.factory/factory.yaml`, inside the `x-asf.deployment.tracker` block guide 01 wrote, by a pull request you merge (it takes effect at the next start):

```yaml
x-asf:
  deployment:
    tracker:
      updates: brief             # or: detailed (also posts the plan's text)
```

On a legacy install it goes inside `deploy.tracker` in `~/.config/asf/service.yaml`.

```sh
cd ~/asf/core && scripts/poc.sh restart   # applies pending migrations, updates the VM's runner, runs the code from step 1
factory config --refresh                  # read the merged .factory now
```

If a migration or the runner update fails, the restart stops with one `error:` line and its log path, and the service stays stopped. Fix the cause, then run the restart again. When the user service starts the factory (at login, or after a crash) and a migration fails, it tries again every 30 seconds, and each try writes the same line to `~/.local/share/asf/logs/service.log`.

<details><summary>Fine-tuning instead of autopilot</summary>

Under `x-asf.policy` in `.factory/factory.yaml` (legacy: `spec` in `.factory/policies/local.yaml`):

```yaml
  autoAccept:                    # standing rules: matching requests start with no accept
    - app: getrusty
      routes: [direct, brief]
      requesters: [owner, owner-agent, follow-up, level:ship, level:build]
      maxRisk: low
      expires: 2027-03-31
  acceptFromTracker: true        # '/accept' on the issue (your GitHub login, verified)
  reviewAgent: {}                # independent review agent on every PR
  fixSteps: 3                    # red CI and change requests each get 3 fix steps
  conflictSteps: 1               # a PR that conflicts with its base: 1 merge-and-resolve step, then needs you (0: straight to you)
  followUpOnExhausted: true      # past that: a follow-up run, not a failed run
  learn: true                    # lessons and rule suggestions
  autoMergeMaxRisk: low          # above it, a merge waits for /approve
  mergeTiers:
    approveMerge: { maxLines: 200, require: [factory/verify] }
    autoMerge:
      paths: ["src/**", "docs/**"]
      maxLines: 100
      mode: agent-reviewed       # merges itself when the review agent approves and nothing is flagged
```
</details>

## 3. Asking

The factory picks up only issues with the `factory` label, on every app with `tracker: issues`. If the repo has no `factory` label yet, create it once:

```sh
gh label create factory -R <owner>/<app>
```

- **Phone:** in the GitHub app, open an issue on the app's repo with the label `factory`. Write it the way you would to a developer.
- **Claude Code** (on your laptop or the Claude app): `/factory add dark mode to the clipboard popup`. It files the request and shows status. It never approves for you.
- **Terminal:** `factory request --app getrusty "Add dark mode to the clipboard popup"`.

The factory answers on the issue:

| When | It says |
|---|---|
| Picked up | "We're looking at this: *title*", then either "This is low risk: the work starts on its own", its questions, or how to `/accept` |
| Questions | Your reply on the issue re-plans the work. `/accept` works only once they are answered; before that it is ignored, with no reply ([#42](https://github.com/rmadrazo97/agentic-software-factory/issues/42)) |
| Accepted | "Approved, the work is starting" (by a standing rule, by you, or by a member) |
| PR | "A change is ready for review", with the link. Details (checks, files) are folded |
| Needs you | Why, in one line: `/approve` to ship, a conflict, or a question |
| Shipped | The `Merged` label and "Merged in pull request …" |

**Changing your mind:** start your comment with `/factory`, on the issue or the PR, for example `/factory make the button blue`. It becomes a follow-up item with its own pull request. It does not take the parent's run slot. While the parent's PR is open, a follow-up builds on unmerged code (it is stacked on the parent's branch), so no rule accepts it and it never merges by itself: you comment `/accept` on its issue (or run `factory accept <key>`). Once the parent is merged, it starts from the default branch and rules may accept it like any request. Other comments are just conversation.

## 4. What stays human

- Changes to `.github/**`, `.factory/**`, `CODEOWNERS`, `AGENTS.md`, skills and dependency manifests never merge by themselves.
- Onboarding and `program` work never start without you.
- A PR that weakens a check (a toolchain pin, CI or lint config, a new `#[allow]`/`eslint-disable`/`.skip`, a deleted test) is flagged and never merges by itself.
- That flag is on even with no switch: a flagged PR is full review, and you can still merge it yourself. With no `autopilot`, `fixSteps` or `conflictSteps`, a PR that conflicts with its base waits for you; with autopilot it first gets one merge-and-resolve step.
- The service raises the risk for auth, payments, data, secrets and infra, and never lowers it.
- Nothing merges by itself on a repo you have not marked `reviews: optional`.
- Only the owner's or a registered member's GitHub login can act. Anyone else's comments are ignored.
- `factory accept` in your terminal still works for anything outside the rules.

## 5. Check it works

1. **Status.** `factory status` starts with `ok`, and has no `Review agent can't run` line. `factory status -v` shows `review agent ok` and `auto-merge agent-reviewed (…); review-optional repos: getrusty`.
2. **A test issue.** On the app's repo, open an issue labelled `factory`: "Fix the typo 'recieve' in the README" (any tiny, harmless change).
3. **Comments, in order** (each within a few minutes):
   1. "We're looking at this: … This is low risk: the work starts on its own."
   2. "Approved, the work is starting: …"
   3. "A change is ready for review: …" with the PR. The review agent then reviews the PR.
   4. The `Merged` label and "Merged in pull request …".
4. **Its status.** `factory status <key>` (the key is in the comments' Details) starts with `merged`. With `-v` it also shows `risk: bugfix, low` (or `maintenance, low`) and `accepted: accepted by standing rule 0 …`.

**If it stalls:**

| You see | Why | Do |
|---|---|---|
| No comment after 2 minutes | No `factory` label, the App lacks Issues on that repo, `updates` not set, or the service runs old code | `factory status` lists the item? Then check `updates` and restart. Not listed: the label (the repo has none yet? Create it as in [§3](#3-asking), then add it to the issue) and the App |
| "This needs one approval before the work starts" | Triage or the service judged it high risk (a sensitive path or word) | Comment `/accept`, or try a smaller change |
| "This is ready and needs one approval to ship" | Medium or high risk | Comment exactly `/approve` |
| "This starts on its own; the change waits for one `/approve` before it is merged" | Medium risk: a standing rule started the work, the merge waits for you | Nothing now. When the PR is ready, comment `/approve` |
| "This is ready and needs a person to approve and merge it" | Its "Why" line says: not the lowest-risk tier, protected files, the repo requires reviews, it builds on unmerged work, it conflicts with the main branch, … | Review and merge the PR on GitHub yourself. `/approve` cannot ship it |
| "This is stuck and needs you" | The review agent could not review this version (tried twice), or asked for changes after all fix attempts were used | Read the agent's review on the PR, then fix, merge or close it there |
| `would auto-merge: no (coverage-unknown)` on every PR | The `diff-coverage` job is missing, or its tests job wrote no coverage file (a Rust app on the JavaScript template, or crates not at the repo root) | Step 3: install the job; for Rust, the variant with `cargo llvm-cov` (and `--manifest-path` for a crate in a folder) |
| A PR, and nothing more | Something refused the auto-merge | `factory status <key> -v`: `would auto-merge: no (…)` and the `merge.auto` events name it (below) |
| `Review agent can't run` in `factory status` | The core pack is too old | Step 1 and step 2 again with the new ref |

| Code (`merge.auto`, `would auto-merge`) | Fix |
|---|---|
| `reviews-required` | `reviews: optional` missing from the policy, or the ruleset still asks for a review (step 3) |
| `branch-rules` | The ruleset has no required status check, or allows force-push or deletion (step 3) |
| `coverage-unknown`, `code-health-not-green` | The CI jobs are missing or red (step 3; for a Rust app, its variant) |
| `agent-review-missing` | The review agent has not approved this head: wait for it, or see `factory status` |
| `risk` | Comment `/approve` |
| `path-outside`, `too-many-lines`, `not-approve-merge`, `protected-path`, `check-weakening` | Working as meant: you merge this one |

`factory digest --detail` lists every `merge.auto` of the week.

## 6. Details

- Every switch, with how to check it and switch it off: [07, optional modules](07-optional-modules.md) (AU-16 autopilot, AU-2 trackers and comments, VIS and EXP visuals).
- Security: [06](06-security.md). The plan behind this page: [plan-autonomy](../poc/plan-autonomy.md).
