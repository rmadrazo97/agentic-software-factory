# F-006: Autonomous shipping — strict rules set how far a change can go, trust is earned in shadow mode, humans get a brief

> **Finding** · **ID:** F-006 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q22 (and closes the open part of Q19) · **Sources:** S-125 to S-148 · **Ideas:** I-019 to I-021 · **Feeds:** Phase 3, 4, 6

## Conclusion
The factory can ship most work without people if three rules hold. **(1) Fail-closed lanes:** fixed checks (paths, size, reach, CI, tests) decide the highest lane a change may reach: auto-merge, one-click approve, or full review. A model can only push a change *up* to more review, never down. **(2) Earned trust:** every rule, classifier and agent starts in **shadow mode**, is scored against what managers actually decide, and gains authority only when it agrees. **(3) Humans get a brief, not a diff,** only when needed, ranked in the digest.

## The routing ladder
| Lane | What qualifies | Human effort |
|---|---|---|
| **Auto-merge** | Classes you'd merge anyway: dependency updates after a waiting period, docs/tests/format-only, tiny diffs in allowed paths, low risk score, green CI | None (a veto window) |
| **Approve-and-merge** | Low-to-medium risk, AI review passed | One click from the digest |
| **Full review** | Sensitive paths, large changes, failed checks, missing risk score | Human review with a brief |

## Evidence
- **Meta auto-lands diffs:** hard exclusions → risk percentile → an LLM check that every change is safe → auto-land after a veto window; reverts were a third and incidents a fiftieth of other diffs. Each source of changes earns a wider threshold over 60 days [S-136].
- **Fail closed:** a missing risk rating never counts as low risk [S-130]; no matching rule means no auto-merge [S-127]; checks set the ceiling and the model can only veto, with approval tied to the exact commit and withdrawn on every push [S-145]; always-human paths are never decided by a model, because a PR's text can steer it [S-125].
- **Most mature precedent:** Renovate and Dependabot auto-merge whole classes of updates after a waiting period and add reviewers only when tests fail [S-126]. GitHub counts Copilot approvals only when every changed file is in allowed paths [S-129].
- **Shadow, then promote:** Claude Approvals runs new classifiers as advisory first [S-125]; Devin's auto-approver has a shadow mode and a policy file [S-143]; Graphite scores each AI rule's acceptance rate and teams prune weak rules [S-128].
- **Learning from cheap signals:** Greptile found LLM self-judging "nearly random", but filtering comments like ones reviewers downvoted raised the acted-on rate from 19% to 55%+ [S-134]; CodeRabbit turns reviewer replies into scoped rules [S-133]; Uber sets confidence thresholds per category [S-135]. A judge must agree with a named expert on held-out data [S-139].
- **Brief, not diff:** grouped walkthroughs, severity-ranked findings and a PR inbox [S-143]; an estimated-review-minutes label [S-147]; demo video, screenshots and logs on every agent PR [S-146]; stacked PRs with one concern per layer [S-144]. Agent PRs wait 5.3× longer for a first review [S-147]; each failed CI check cuts merge odds about 15% [S-137].
- **Keep the codebase sustainable:** duplication rises and refactoring falls with AI code [S-141]; Google's deletion agent removes dead code in 1,000+ changes a week [S-142]; keep one human who understands each AI change and record the "why" [S-148].

## Implications
1. The approval policy is a **per-client config file in the repo** (like `approvals.yml` or `APPROVAL_POLICY.md`), versioned and reviewed like code.
2. **Review budget (Q19) is solved by routing:** most work never reaches a human; the rest arrives ranked in the digest, within the budget. Scope item turns green.
3. **Learning loop:** record every human decision (approved unchanged, edited, rejected, reverted) per change class and agent; promote a class to a lower-effort lane only after it agrees in shadow mode.
4. **Cleanup agents** (dead code, duplication) are part of maintenance, with code-health tripwires.
5. **Shadow agreement for every factory change** (I-028): skills, rules and routing changes are scored in shadow mode on new live decisions (small clients have too few past cases for a held-out set) and approved by a human.
6. **Waste metrics:** track code necessity (I-025) and spend on work that never merged, next to cost per change and in the weekly heartbeat.
7. **The reviewer brief gets an advisory "necessity" line** (I-025).

## Changelog
- 2026-11-29: created from the Q22 research batch.
