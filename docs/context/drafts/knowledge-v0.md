# Context amendment: Chase's knowledge factory — draft v0

> Draft for review, 2026-11-30. Amends [context](../README.md). Evidence: S-517 to S-522 (`research/sources/**/xchase-*.md`).

## Summary
Chase's model: three kinds of knowledge, agents that flag gaps, one background curator that fixes them. Our design has the parts. This amendment names them and changes one behaviour: **a working run no longer edits context in its own pull request; it raises the lesson, and only the curator skill writes.** New surface: two optional frontmatter keys read by skills. No service code, component, field, invariant or count.

## Changes to `docs/context/README.md`

**1. Header:** add S-517 to S-522. **Summary:** Replace "a corrected run adds the lesson to its own pull request, a run raises a gap, and one scheduled skill proposes…" with "runs only flag (`raise`); one **curator** skill, `core:context-review`, is the only writer besides people…".

**2. Shared context: add before the file table.**

> What Chase calls knowledge [S-517] we call context. Three kinds:
>
> | Kind | Answers | Files | Changes by |
> |---|---|---|---|
> | Skills | How we do the work | Skill folders | Factory-change proposal; a person opens the pull request |
> | Domain knowledge | How the business works | `AGENTS.md`, `system-map.md`, `glossary.md`, `decisions/` | Curator pull request |
> | Data-access guidance | Where current data lives and how to query it; never a copy | `context/data/<source>.md` | Curator pull request |

**3. Shared context: add after the bullets.**

> **Optional frontmatter**, names and meaning from OKF [S-520]: `stale_after` (a date: re-check, not "false"; owners set it, the curator never invents one; an unreadable date counts as overdue) and `sources` (links, for a file that came from outside git). Only skills read them. We do not add `owner` or `trust`: `CODEOWNERS` and "merged" already say both, and a second copy would drift.

**4. How context learns: replace the "In the pull request" row and edit the next two.**

> | **Flag** | A run or an `ask` that finds context missing or wrong, or a run a reviewer corrected, raises a gap with a suggested line. A working run never edits context; the one exception is the decision record for its own choice (a new file) | Agent-requests invariants and caps |
> | **Curator, on an accepted gap** | The fix run loads `core:context-review` and starts from the brief a person accepted | An ordinary run: approved brief only, never auto-merges |
> | **Curator, scheduled** | *(unchanged text)* | Invariant 4, unchanged |

Add bullets:

> - **One curator** [S-517]. Agents chasing their own goal leave context contradictory, so one skill edits: it reads the whole layer first and changes at most 20 lines. A full rewrite once shrank a context from 18,282 tokens to 122 [S-521].
> - **Curator inputs:** certified files (merged human corrections included), code, service counts, accepted gaps. **Not traces:** they hold no text, their key cannot read (telemetry), and another run's text would break security 1. **Not Slack or Notion:** raw customer text stops at triage (signals), and no run holds those credentials. Instead, a person exports the reviewed page as Markdown and opens a pull request with `sources` set; merging certifies it.

**5. Small edits.** Defaults, Solo, Learning: "Raised gaps only". Deferred: add "curator reading traces, chat or wikis; knowledge for non-engineering work". Decisions: add "Chase's curator | A skill on two triggers, not a job reading the tracker | No service routing rule; invariant 4 unchanged".

## One-line pointers elsewhere
- **Onboarding §7:** "Start with one recurring workflow in one app; let its raised gaps grow the context. Do not document everything first [S-517]."
- **Agents, role table:** "Curator | `core:context-review` skill: `schedule` lane and accepted context gaps".
- **Agent requests, `raise` skill:** "A context gap carries a suggested line; its fix run loads `core:context-review`."
- **Decision log:** one entry. Security, signals, factory-as-code: no change.

## Values check
| # | Result |
|---|---|
| 1 | Pass: two optional keys (staleness; origin of exported files); one path removed |
| 2, 7 | Pass: `raise` and `ask` unchanged at every door; people edit in the forge |
| 3, 4 | Pass: git and Markdown; key names from OKF |
| 5 | Pass for safety: protected branch, never auto-merge, invariant 4. "Only the curator writes" is a skill rule that review enforces: quality, not safety |
| 6 | Pass: flagging never blocks a run; every change is human-merged |
| 8 | Pass, with a cost: a lesson now needs an accept and its own small pull request. Bounded by raise caps and `maxOpenPRs` |
| 9 | Pass: plain files, readable without us |

## Owner questions
1. Strict "runs only flag" costs two human touches per lesson. Keep it, or keep the in-PR lesson as a second exception (the lighter option in S-517's notes)?
2. Telemetry says a later skill "may read traces as untrusted data". Reword it to match "never read back"?
