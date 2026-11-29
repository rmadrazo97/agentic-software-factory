# Review B (thinness) — Context draft v0

> 2026-11-29 · Values 1, 2, 4.

## Verdict
The core is right: Markdown in git, certified by merge, no store. But most of it is **already closed** in onboarding §7 and security invariants 1 and 3; the draft should be a third of its length. Two items fail "thin": the `ask` action and the data-context pack.

**Smallest design:** files in git, one scheduled skill, one `session` skill for questions. No service change.

## Cut
1. **`ask` as a door action.** The draft itself says it is "a `session` run with no work item" with a skill. Then it is not a new action: any door that can start a `session` already does it. A named action adds API surface, and the draft skips the CLI, which fails the Doors test (same actions on every door). Replace with: `core:answer` skill + a read-only Agent in the core pack. Open question 1 disappears: `session` is always allowed (factory-as-code); to switch it off, remove the agent.
2. **Data-context pack in v1.** No client has named the need; onboarding §9 defers it. The pack, `personal` marks, validation lifecycle and Auto Ontology paragraph build for a client we have not met. Keep one line: "`context/data/<source>.md` is an ordinary context file; schema only, never rows." Move the rest to Deferred. Do not revise I-033.
3. **Shadow, Graduate rows (§3).** Already I-028, agent-requests and F-001 principle 6. Pointers.
4. **`covers` front matter and the 30-commit / 90-day threshold.** Onboarding already records the source commit. `covers` is a new field in every file; the file's location already says what it covers. Keep `source` only; leave thresholds to the skill.
5. **`Context-Used:` line and six-month prune.** A new convention in another design's brief, for a signal the draft calls weak. Prune only on dead paths and on lines a check replaced. Open questions 2 and 3 disappear.
6. **Two learning skills.** Both run on `schedule` and open context PRs. One skill, `core:context-review`.
7. **"Chat replies go to the asker only".** Gateway behaviour; belongs to the chat door.
8. **Defaults per size table.** After the cuts it only varies a schedule. One sentence.

## Keep
- The §1 file table and "facts in context, steps in skills".
- Decisions appended, never edited; `core:plan` drafts one.
- Observe → Propose → Certify → Prune, narrowest layer first.
- Answers only from certified files, cite `path@commit`, say "not found", optionally `raise`.
- The owner rule on what must not be shared.

## Pointers (replace prose with a link)
| Draft text | Points to |
|---|---|
| Four layers, `readers: ["*"]`, on-demand loading, 400 lines | Onboarding §7, §1 step 6 |
| Whole "service enforces" column | Security invariants 1, 3; identity; signals; agent-requests |
| "No memory store, vector index" | Security, "no shared memory store outside git" |
| Never-auto-merge, hidden text, digest label | Security invariant 3 |
| Access rules for questions | Identity, F-005; onboarding §3 |
| `raise` caps | Agent-requests |

## Invariants
- **New: none.** Say so once, instead of a table restating existing ones.
- **Restated:** protected-branch-only context (security 1); never-auto-merge and hidden text (security 3); no work item publishes nothing (signals); `readers` minus `deny` (identity, onboarding); raise caps.
- **Check, do not add:** "a draft is invisible to `ask`" holds only if the answer run mounts the protected branch. That follows from security 1.

## New surface after cuts
Zero service actions, zero fields, zero packs. Two skills (`core:answer`, `core:context-review`), one read-only agent, one front-matter line (`source`), four file names.
