# 08. Work with your factory like a team

> **In short.** Ask for work in plain words on the app's GitHub issues: from your phone, from Claude Code (`/factory`), or with `factory request`. The factory replies on the issue like a developer would. Routine work ships by itself under rules you write once. Risky work stops for one approval. To turn it on, merge one policy change ([§2](#2-turn-it-on)). Everything else on this page is detail.

## 1. What a day looks like

```mermaid
flowchart LR
  A[You or a teammate<br/>open an issue] --> B[Factory: 'On it'<br/>plan + questions]
  B -->|rule matches| C[Build, CI, fix]
  B -->|risky| H{{You: /approve}}
  H --> C
  C --> D[Review agent]
  D -->|changes| C
  D -->|approved, low risk| E[Merged, 'Shipped' on the issue]
  D -->|high risk| M{{You: /approve merge}}
  M --> E
  E -->|you comment| F[Follow-up on the same work]
  F --> C
```

| Who | Does | Sees |
|---|---|---|
| Anyone (business, design, engineering) | Opens an issue with the `factory` label, in plain words | Plain-language replies, questions and "shipped" |
| Owner, `ship`/`build` members | Their requests start on their own within the rules | The same, plus `/accept` and `/approve` |
| Engineer | Reads the folded details: PR, checks, files, review findings | `factory status --detail`, the review brief |

## 2. Turn it on

All of these settings live in your control repo. That is an always-human path: you merge them, and no run can change them.

**`.factory/factory.yaml`**: each app gets its own issues, and optionally a skill or toolchain:

```yaml
spec:
  apps:
    getrusty:
      repo: rmadrazo97/getrusty
      tracker: issues            # ask on the app's own issues (AU-2)
      maxParallelRuns: 1         # one run at a time per app: no conflicting PRs (AU-12)
      # skills: [rust-errors]    # .factory/skills/rust-errors/SKILL.md, only for this app (AU-8)
      # toolchains: { rust: 1.91.1 }   # installed in the VM by `factory vm toolchain sync` (AU-7)
```

**`.factory/policies/local.yaml`**: who may start work, how much is fixed automatically, and what merges by itself:

```yaml
spec:
  autoAccept:                    # standing rules (AU-1): matching requests start with no accept
    - app: getrusty
      routes: [direct, brief]    # small changes; spec/program still wait for you
      requesters: [owner, owner-agent, follow-up, level:ship, level:build]
      expires: 2027-03-31
  acceptFromTracker: true        # '/accept' on the issue works (your GitHub login, verified)
  reviewAgent: {}                # independent review agent on every PR (AU-4)
  fixSteps: 3                    # red CI and change requests each get 3 fix steps (AU-3)
  followUpOnExhausted: true      # past that: a follow-up run, not a failed run
  learn: true                    # lessons and rule suggestions (AU-17)
  mergeTiers:
    autoMerge:
      mode: agent-reviewed       # merges itself when the review agent approves and nothing is flagged (AU-5)
```

**`~/.config/asf/service.yaml`**: replies on the issue:

```yaml
deploy:
  tracker:
    updates: brief               # or: detailed (also posts the plan's text)
```

Then run `factory validate .` in the control repo, open a PR, merge it, and run `factory config --refresh`.

## 3. Asking

- **Phone:** in the GitHub app, open an issue on the app's repo with the label `factory`. Write it the way you would to a developer.
- **Claude Code** (on your laptop or the Claude app): `/factory add dark mode to the clipboard popup`. It files the request and shows status. It never approves for you.
- **Terminal:** `factory request --app getrusty "Add dark mode to the clipboard popup"`.

The factory answers on the issue:

| When | It says |
|---|---|
| Picked up | "On it: *title*" (the route, and its questions if it has any) |
| Questions | The questions in plain words. Your reply on the issue re-plans the work |
| Accepted | By which rule, or by whom |
| PR | The link. Details (checks, files) are folded |
| Needs you | Why, in one line: approve, a conflict, or a question |
| Shipped | The PR, with what changed for users first |

**Changing your mind:** comment on the issue or the PR, for example "make the button blue". It becomes a follow-up on the same branch, and if a rule names `follow-up`, it starts by itself.

## 4. What stays human

- Changes to `.github/**`, `.factory/**`, `CODEOWNERS`, `AGENTS.md`, skills and dependency manifests never merge by themselves.
- Onboarding and `program` work never start without you.
- A PR that weakens a check (a toolchain pin, CI or lint config, a new `#[allow]`/`eslint-disable`/`.skip`, a deleted test) is flagged and never merges by itself.
- Only the owner's or a registered member's GitHub login can act. Anyone else's comments are ignored.
- `factory accept` in your terminal still works for anything outside the rules.

## 5. Details

- Every switch, with how to check it and switch it off: [07, optional modules](07-optional-modules.md).
- Security: [06](06-security.md). The plan behind this page: [plan-autonomy](../poc/plan-autonomy.md).
