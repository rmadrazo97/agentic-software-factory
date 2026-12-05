# 04. Your first request

> **In short**
> - **You get:** one change merged through the factory after your approval, and one change of your own made in the attended lane.
> - **The one command:** `factory request --app <app> "<what you want>"`, then `factory accept <key>` in your own terminal (or `/factory <what you want>` in Claude Code, which hands you the accept command).
> - **Next:** [05. Daily use](05-daily-use.md).

Reference: [core/README.md](../../core/README.md) §3, §4 and §5.1 to §5.2; the [attended lane](../attended-lane/README.md).

Pick something small and safe for the first one: a doc fix, a `--help` text, a missing test.

## The life of a request

| Stage | Item state | Run state | What happens | What you do |
|---|---|---|---|---|
| Request | `created` | | You describe the change in your words | `factory request` |
| Triage | `triaged` | | An agent drafts a brief: route, title, intent, acceptance criteria, questions. No code is read | Read the brief |
| Accept | `queued` | `queued` | Only you, in your terminal | `factory accept <key>` |
| Build | `running` | `running` | One agent step in the VM writes the change on `factory/<key>-<run>` and opens a pull request | Wait |
| CI | `running` | `waiting (ci)` | Your repo's checks run. Red: one `fix` step (two at most in all) | Wait |
| Verify | `in_review` | `waiting (review)` | A read-only step writes a **review brief** comment and sets `factory/verify`; the tier is chosen | Read the brief and the diff |
| Review | `in_review` | `waiting (review)` | Approve the head, or request changes (one `fix` step, then CI and verify again) | Approve on GitHub |
| Merge | `merged` | `done` | The service squash-merges after **your** approval on the head, checks green | Nothing |

Routes: **direct** and **brief** go straight to build. **spec** and **program** first write a spec as the pull request's first commit (`specs/<key>/SPEC.md`), and may park the run with up to five questions.

Nothing merges without your approval on the head. A draft brief not accepted, and a run waiting on review, expire after 14 days.

## 1. Request

**Why.** A request is your text. Triage turns it into a brief you can check before anything runs.

```sh
cd ~/src/my-app                     # a checkout of an app repo: its origin picks the app
factory request --wait "Add a --json flag to the export command"
```

Outside an app's checkout, name the app: `factory request --app my-app "<text>"`. `--timeout <minutes>` sets how long `--wait` waits for triage.

**Success:** an item key (for example `ASF-1`), then the brief: route, title, intent, acceptance criteria.

## 2. Accept, in your own terminal

**Why.** Accept is the gate: the brief, its version and its hash become what the run must do. It happens in one place only.

With `--wait`, the CLI goes straight on to accept. Otherwise:

```sh
factory accept ASF-1
```

It signs you in with the identity App (a GitHub device code, at most once per 8 hours), shows the whole brief, and asks you to type the key. It refuses when stdin or stdout is not a terminal, and inside an agent's shell: an agent never accepts for you. Slack and the MCP door return only the command to run.

**Success:** `queued`.

## 3. Watch

```sh
factory status ASF-1 --watch       # state, step, elapsed time, events
```

**Success:** a `build` step, then a pull request link, then `waiting (ci)`, then `waiting (review)` with a tier.

If a Spec run parks with questions, `factory needs-you` shows `question` rows:

```sh
factory answer ASF-1                                   # shows each question; Enter takes the recommended answer
factory answer ASF-1 1 "<text>" 2 --recommended        # or all at once on one line
```

Answer every question at once; only the requester can. If the spec changes the acceptance criteria, the run waits for a new `factory accept ASF-1`.

## 4. Review and merge

**Why.** You are the reviewer. The review brief helps; it does not decide.

On the pull request:
- Read the review brief comment: commit, checks, size, tier, and any never-auto-merge hits.
- Read the diff. Check it against the acceptance criteria (`factory brief ASF-1`).
- **Approve** to merge, or **Request changes** with a comment: one fix step runs, then CI and verify again.

The tier is `approve-merge` (small, required checks green, no sensitive path) or `full review`. Either way, the merge waits for your approval.

**Success:** the pull request is merged with the key in its title; `factory status ASF-1` shows `merged`.

## 5. Your own session: the attended lane

**Why.** Some work you want to do yourself, with your own `claude`, on the same line: same item, same gates. The factory never works on your session branch; it only reads it.

`factory start` needs an item with an accepted brief. Make one first: `factory request "<text>"`, then `factory accept <key>`. An accept always starts a run, so stop it if you want to do the work yourself: `factory kill <key>`.

```sh
cd ~/src/my-app
factory start ASF-2 --agent claude
```

It opens a worktree `../my-app-ASF-2` on branch `session/ASF-2` and starts your `claude` there, connected to the factory's read-only MCP endpoint. Sign in once in the session's `/mcp` menu (server `factory`); then ask the agent to read the brief with `get_step_input` and the key `start` printed.

Work as the session kit asks:
- Plan first.
- One item per branch and worktree.
- Keep the pull request a **draft** while you iterate.

Mark it ready when done. Within your lane number (set at `--init-repo`, default 2), it gets a review brief comment and a `factory/verify` status. **You merge your own session pull request.**

**Success:** `factory needs-you` shows your session row; after you merge, it is gone.

### Hand-over and takeover, in one line each

- **To a run:** push to `session/<key>`, keep the pull request open, write what is done and left in its description, then `factory retry <key>` (after a kill). The run starts from your session head.
- **From a run:** after a failed or cancelled run, `factory start <key> --agent claude` checks the run's files first. If it exits 3 with `path  class` lines, read each file on GitHub at the printed commit, then `factory start <key> --agent claude --reviewed <full SHA>`.

Never merge, check out or cherry-pick a `factory/**` branch by hand: that skips the takeover check.

Next: [05. Daily use](05-daily-use.md).
