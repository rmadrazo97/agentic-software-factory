# Decision log

> 2026-11-29 · Closes [open-items.md](drafts/open-items.md), judged from two independent decisions: [decider 1](drafts/decider-1.md) (simplicity) and [decider 2](drafts/decider-2.md) (client reality). Rule: where they agree, adopt; where they differ, take the lighter option unless the other closes a real safety or sellability gap.

**Not decided here.** Business questions stay with the owner: launch order, team, IP, naming, discovery process, rates. The runtime items (D5 provider, DBOS, rent vs run) are closed in [docs/runtime/README.md](../runtime/README.md) by a separate review.

## Decisions

| # | Item | Decision | Why | Changed files |
|---|---|---|---|---|
| 1 | ADR-0004 factory as code | Accepted as written. MCP pins, signing and deeper `extends` stay deferred. Pack allowlist default: official packs only | Four kinds, one reuse rule, three verbs is the thinnest set (F-009) | ADR-0004, factory-as-code spec, STATUS |
| 2 | Readiness levels | Keep the four levels. Level 3 also needs the CI credential check; one root `CODEOWNERS` line is enough | Fixed checks, no scoring engine (F-010) | onboarding §4 |
| 3 | History analysis default | Keep `aggregates` | Privacy-safe, no model, already the built-in default | none |
| 4 | Agent-raised fixes | Never auto-merge | One invariant replaces taint tracking and loop counters (F-012) | none |
| 5 | Solo triage | The founder, from day one. No 30-day timer | Caps and a weekly digest bound the load; a handover clock is a contract term | agent-requests Defaults |
| 6 | Forge access | Only in the service | The sandbox holds nothing to steal (F-013) | identity |
| 7 | Production credentials | None for runs in v1. Reopen only on a named client need | Deploy is CI; worst case is test data | identity |
| 8 | Forges | GitHub only in v1 | One adapter; other forges' token lifetimes are unverified (F-013) | identity |
| 9 | Solo secrets | Plain Compose secrets, on an encrypted disk with owner-only files | Nothing extra to operate; runs hold test credentials only | identity Defaults |
| 10 | D1 autonomy ladder | Governed. The ladder already exists: people levels × app readiness × merge tier. Moving up is a human-merged Policy change | Three existing controls cover it (F-005, F-006, F-010) | STATUS §3 |
| 11 | D3 harness | Adopt runners, build no harness | Already decided by ADR-0003 | STATUS §3 |
| 12 | D5 sandbox | Closed in the runtime design | Separate review | STATUS §3 (pointer) |
| 13 | D6 observability | Emit OpenTelemetry; **Langfuse is the default backend** (owner's decision, 2026-11-29; design in [telemetry](../telemetry/README.md)). A client may point the export at its own backend | ADR-0002 needs OTel; Postgres is the only state (F-011) | STATUS §3 |
| 14 | D7 control repo | One per client, or `.factory/` in a single repo. Shared core ships as pinned packs. No overlays | Packs with a lock are the one reuse mechanism (ADR-0004) | STATUS §3 |
| 15 | Ideas I-001 to I-034 | See the verdicts below | Most were already used by findings | ideas README and cards |

## Disagreements resolved

| # | Decider 1 | Decider 2 | Ruling | Why |
|---|---|---|---|---|
| 1 | No change to the allowlist | Default: our org and the client's org | Keep the existing default (official packs only), now stated in the spec | Lighter; the client adds its org in one Policy line |
| 2 | Add the root `CODEOWNERS` sentence | Add the CI credential check to level 3 | Both | Identity already requires the check before any autonomous lane, so the table had a safety gap; the sentence keeps a solo founder moving |
| 5 | Founder from day one | Us for 30 days, then the founder | Founder from day one | Lighter: no timer or second state. Any help we give is a contract term, not design |
| 9 | Plain Compose secrets | The same, plus disk encryption and owner-only files | Add the two conditions | Closes plaintext-at-rest for two words of setup; no new component |
| 13 | Also edit F-001 | Add a paragraph to the runtime doc | STATUS row only | Findings and runtime are outside this pass |
| I-001 | Keep candidate | Adopt | Keep candidate | F-007 says it "fits", but no design uses it yet |
| I-004 | Reject | Adopt | Adopted (modified) | F-008's three skills do this job; no separate layer is added |
| I-006 | Reject as duplicate | Adopt, merge cards | Rejected, merged into I-020 | One card for one mechanism |
| I-016 | Adopt | Keep candidate | Adopted (modified) | The defaults-per-size tables already exist; offer packaging stays with the owner |
| I-027 | Back to candidate | Adopt | Stays adopted (modified) | Already adopted in F-001 principle 6; no reason to reopen |

## Idea verdicts

| ID | Verdict | Reason |
|---|---|---|
| I-001 | candidate | Revisit with the eval set (F-007) |
| I-002 | rejected | Covered by I-029 |
| I-003 | adopted | Service enforces, skills explain |
| I-004 | adopted (modified) | F-008's skills; no separate layer |
| I-005 | rejected | Covered by I-021 |
| I-006 | rejected | Duplicate of I-020 |
| I-007 | adopted | Lanes map in `factory.yaml` |
| I-008 | adopted | Agent requests, identity |
| I-009 | adopted | The only human queue |
| I-010 | adopted | `maxOpenPRs` |
| I-011 | adopted | Merge tiers (F-006) |
| I-013 | adopted | ADR-0003 service |
| I-014 | candidate | Wait for the chat door |
| I-015 | rejected | Superseded by F-013 |
| I-016 | adopted (modified) | Defaults-per-size tables only |
| I-017 | adopted | `SKILL.md` (ADR-0004) |
| I-019 | adopted | Fixed checks (F-006) |
| I-020 | adopted (modified) | Practice only; fields deferred |
| I-021 | adopted | Reviewer brief |
| I-022 | adopted | `verify-<app>` skill |
| I-023 | adopted | Answers Q3 (F-007) |
| I-024 | adopted | Verify method (F-007) |
| I-029 | adopted | Triage skill (F-008) |
| I-030 | adopted | Interview skill (F-008) |
| I-031 | adopted | `SPEC.md` deltas (F-008) |
| I-032 | adopted | Accepting human's level sets the lane |
| I-033 | candidate | Needs deferred MCP pins |
| I-034 | adopted (modified) | Draft = open PR, certified = merged |

I-012, I-018 and I-025 to I-028 were already adopted and are unchanged.

**Bookkeeping beyond item 15:** I-035 to I-038 are marked adopted because the final onboarding design already uses them. I-039 stays a candidate: code-intelligence packs are deferred.

**Net effect:** no new kind, field, component or ladder. Removed: the 30-day triage timer. Added: one level 3 check that identity already required, one `CODEOWNERS` sentence, two host conditions for Solo secrets.
