# F-029: The attended lane — a person's parallel sessions join the production line through the work item, the branch and one "needs you" list

> **Finding** · **ID:** F-029 · **Status:** draft · **Date:** 2026-11-30
> **Question:** Q34 · **Sources:** S-562 to S-576, S-582 to S-601 · **Extends:** [F-003](F-003-three-lanes-one-factory.md) lane C · **Feeds:** [attended lane design](../../docs/attended-lane/drafts/v0.md)

## Conclusion
- **People run about three sessions at once, not thirty.** Three is the most common setup; practitioners put their own ceiling at three to four [S-571, S-565]. Past four to ten, ad-hoc tabs turn chaotic [S-569].
- **The limit is the person's review and understanding, not the tool** [S-562, S-565, S-566]. Supervision scales; understanding does not.
- **Everyone pays a tracking tax:** missed questions, stalled sessions, lost track of which session did what [S-571, S-572].
- **A plan is what lets a person stop watching.** Allowed files, non-goals and a one-line definition of done move them from monitoring to waiting [S-573, S-567].
- **Worktrees prevent overwrites, not conflicts.** Conflicts still surface at merge; git can check earlier, read-only [S-584, S-600].
- **Vendors already ship the cockpit:** session lists by state, worktrees, local-to-cloud handoff, fix-up of red pull requests [S-589, S-591, S-593, S-594, S-595, S-582]. None, in what we read, ties sessions across tools to one work item, one set of gates and a cap sized to review. That is the gap (our reading).

So F-003's lane C becomes the **attended lane**: the person drives; lanes A and B are unattended. The factory builds no cockpit. It adds only what crosses sessions and tools: the item key on every branch and pull request, one "needs you" list per person, an advisory cap on unreviewed pull requests, two brief fields, a read-only conflict check, handoff through the branch, and a capped fix-up that never merges.

## Evidence
**How many, and what limits it.**
- 14 experienced users: most ran two to four sessions; all 14 reported a tracking tax [S-571].
- 11 developers shadowed: 33.4% of time went to writing prompts and checking answers, 4.6% to arranging windows [S-572].
- Willison keeps one significant change at a time, with cheap secondaries around it: research, scouts, small chores [S-562, S-599].
- Osmani sizes each thread for a 30-minute review [S-565].
- Ronacher: when work outruns review, apply backpressure [S-566].
- Over half of Anthropic's engineers can fully delegate only 0 to 20% of their work (self-reported) [S-570].
- Claude Code's creator runs 5 local and 5 to 10 web sessions, and says verification must come first [S-564].

**Plan first.**
- Review the plan, not a 2,000-line diff [S-567]. Every's key step is "plan-first, PR-only review" [S-568].
- A committed plan file is the state a fresh session resumes from [S-576, S-567].

**One list, fixed states, fixed ask.**
- One status vocabulary: progressing, blocked, awaiting approval, needs a human [S-572]. "Agent says done" is not "human accepted" [S-571].
- Vendor state sets agree closely: working, needs input, ready for review, failed [S-589, S-598, S-585].
- An ask is an action, context and fixed allowed answers: accept, edit, respond, ignore [S-588]. One endpoint can list open asks across all agents [S-586].
- State should come from hooks or session JSON, not a scraped terminal [S-589, S-590, S-584].
- Interruptions cost stress and shallower work more than time [S-575].

**Collisions.**
- `git merge-tree --write-tree` runs a real merge without touching the working tree; exit 1 means conflict. Clash wraps it per worktree pair [S-600].
- Declaring scope before writing raised integration success from 65.6% to 96.7% [S-574].

**Handoff and babysitting.**
- Claude Code, Codex and Cursor each move one piece of work between a local session and a background or cloud one; git carries the code [S-591, S-593, S-594].
- Sculptor's CI Babysitter fixes red CI and merge conflicts, default three retries, and never merges or closes [S-582]. Claude Code's auto-fix handles CI failures and review comments, but cannot see base conflicts [S-591].

**Caps and telemetry.**
- Jules, Terragon and Gas Town all cap concurrent work [S-596, S-585, S-587].
- Claude Code exports OpenTelemetry and reads `TRACEPARENT` in `-p` and SDK runs [S-592]. The GenAI conventions' conversation ID is still marked Development [S-601].

## Where the evidence disagrees
- **Parallel or serial.** Hashimoto and Huntley run one agent at a time on purpose [S-563, S-576]; Cherny runs ten or more [S-564]. Every calls compute the bottleneck, yet spends 80% of human time on plan and review [S-568].
- **Throughput is not control.** A status dashboard raised throughput 63% but not perceived control or trust [S-571].
- **Push or pull.** Cherny uses system notifications [S-564]; Hashimoto turns them off [S-563].
- **Hard scope locks** make runs reliable by making them serial: 93.3% of clean pairs were serialised too [S-574].
- **Isolation.** Willison uses fresh checkouts, not worktrees [S-599]; Imbue dropped a container per agent [S-582]; worktrees share `.git` and approvals [S-590].
- **Landing.** Amp's default pushes to trunk after the agent's own tests [S-597]; our gates forbid it.
- **Churn.** Terragon shut down; Omnara pivoted; Cursor's docs moved to another brand [S-585, S-586, S-594]. Depending on any session tool is a risk.
- **Weak records.** S-569, S-572 to S-574, S-587, S-589 to S-592, S-595 to S-597 and S-599 to S-601 are partial reads (🟡). S-570 is self-reported; S-575 is a 2008 lab study. None of these numbers go in a client document.

## Implications
1. **Rename lane C the attended lane** in F-003 and the operating model.
2. **Build no cockpit, board, multiplexer or worktree manager** (ADR-0003). The person keeps their tool.
3. **Extend "Needs you"** to the person's own sessions: fixed states, one ask format, pull by default.
4. **Extend review backpressure to the person:** count their own open, unreviewed `session` pull requests. Warn; never lock their tool.
5. **Add two brief fields,** "allowed paths" and "done when". A plan is a skill default, not a gate.
6. **Check conflicts in the service** with `git merge-tree`. A warning, not a lock.
7. **The branch is the handoff unit.** No conversation transfer.
8. **Fix-up for red CI or a base conflict:** capped, skipped while the person is active, never merging.
9. **Telemetry joins on the item key.** The person's own harness telemetry is theirs to switch on.

## Open questions
- Does `TRACEPARENT` reach an interactive session? S-592 documents it only for `-p` and SDK runs.
- Which harnesses besides Claude Code expose session state in a structured form [S-589, S-590]?
- Is three the right default cap for a solo founder who is also the only reviewer?

## Changelog
- 2026-11-30: created from the Q34 research.
- 2026-11-30: final design in [docs/attended-lane/README.md](../../docs/attended-lane/README.md). Kept: the name, one "needs you" view, the `session` lane's `maxOpenPRs` as a binding review budget, branch handoff. Added: a takeover check. Cut: fix-up, state hook, brief fields, service `merge-tree`, `TRACEPARENT` (implications 5, 6, 8 not adopted).
