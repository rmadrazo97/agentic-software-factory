# Decider 2: client and safe-operator lens (2026-11-29)

Rule used: the lightest option that is still safe to run and easy to sell.

## Items 1 to 14

| # | Decision | Why | File change |
|---|---|---|---|
| 1 | **Accept ADR-0004 as written.** Default `packs.allow` lists only our org and the client's org. | Allowlist plus commit and content hash closes dependency confusion without signing (F-009, ADR-0004 §5); MCP pins can wait because Policy ceilings already cap tools. | ADR-0004 status → Accepted; add the default allowlist line to the spec. |
| 2 | **Accept the four levels, with one addition:** level 3 also requires the CI credential check from the identity design. | Levels are fixed checks and a human merge is the gate (F-010, I-035); identity already demands that check before any autonomous lane (F-013), so it belongs in the table. | Onboarding §4: add "CI secrets tied to protected branch; App has no `workflows` permission" to level 3. |
| 3 | **Keep `aggregates`.** | Reports name teams, never people; this is what a client with employees can sign (F-010). Named identities stay deferred. | None. |
| 4 | **Accept: agent-raised fixes never auto-merge.** | The human gate replaces loop counters and taint tracking, so it is the thin option as well as the safe one (F-012). | Agent-requests: mark as decided. |
| 5 | **Accept: us for 30 days, then the founder.** The triage owner is a Policy value, so handover is one PR. | Caps and 14-day expiry keep the founder's load bounded (F-012, I-010); we cannot triage forever at solo prices. | Agent-requests: mark as decided; note handover is a Policy change. |
| 6 | **Accept: forge access only in the service.** | A sandbox with no credentials is the reason runs need no human stops (F-013); CI results reach the agent through a service tool. | Identity: move question 1 to decisions. |
| 7 | **Accept: no production credentials for runs in v1.** Alert and operations lanes work from data passed in and open PRs. | Deploy is CI (F-013); this limits the worst case to test data, which is the first thing a client asks. Reopen only on a named client need. | Identity: move question 2 to decisions. |
| 8 | **Accept: GitHub only in v1.** | Token lifetimes on GitLab and Bitbucket are not verified (F-013); one forge keeps the service thin (ADR-0003). ADR-0002 holds because the design is unchanged. | Identity: move question 3 to decisions; note "GitHub required" as a qualification rule. |
| 9 | **Accept plain Compose secrets for solo**, with host disk encryption and owner-only file permissions. Startup and above use a secret manager. | Runs hold test credentials only (item 7), so the exposure is small; a cloud secret manager is a burden a solo founder will not operate (F-013). | Identity: move question 4 to decisions; add the two host conditions. |
| 10 | **Close D1: governed, and the ladder already exists.** No new ladder. | Three controls cover it: readiness level per app (F-010, I-035), Ship / Build / Propose per person (F-005, I-012), fail-closed merge tiers per change (F-006, I-019). Promotion is a human Policy PR after shadow agreement (I-020). | STATUS §3: D1 → closed, pointing to F-005, F-006, F-010. |
| 11 | **Close D3: adopt, do not build.** | ADR-0003 already decides it: doors and adapters over existing harnesses (I-018, ADR-0002). | STATUS §3: D3 → closed by ADR-0003. |
| 12 | **Close D5 as a principle; leave the provider to the runtime review.** Principle: disposable sandbox behind an adapter, microVM or Sysbox, all traffic forced through the proxy. | F-011 gives the shape; F-013 adds the proxy requirement. Picking a vendor here would duplicate the runtime review. | STATUS §3: D5 → "principle closed; provider by runtime review". |
| 13 | **Close D6: emit OpenTelemetry only; bundle no backend.** Solo reads the run log in Postgres; larger clients point the export at their own backend. | ADR-0002 requires OTel-native; F-011 keeps Postgres as the only state; F-001 raised data sovereignty, which "your backend" answers. Not checked against the runtime doc's final text. | STATUS §3: D6 → closed; one paragraph in the runtime doc. |
| 14 | **Close D7: one control repo per client; the shared core arrives as pinned packs. No overlays.** | ADR-0004 dropped overlays for one merge rule (F-009). The client owns its repo, so there is no lock-in and no cross-client leak. | STATUS §3: D7 → closed by ADR-0004; remove the "overlays" lean. |

## Item 15: idea verdicts

| Idea | Verdict | Reason |
|---|---|---|
| I-001 | adopt | Paired cases fit the validation contract (F-007) |
| I-002 | reject | Replaced by two-axis triage (I-029) |
| I-003 | adopt | Policy enforces, skills explain (ADR-0004) |
| I-004 | adopt | Realised by triage, interview, spec (F-008) |
| I-005 | reject | Replaced by the reviewer brief (I-021) |
| I-006 | adopt | Same mechanism as I-020; merge the two cards |
| I-007 | adopt | F-003 |
| I-008 | adopt | F-003, agent requests |
| I-009 | adopt | F-003; the solo founder's main view |
| I-010 | adopt | F-003, agent requests |
| I-011 | adopt | Merge tiers (F-003, F-006) |
| I-012 | adopt | Already adopted (F-005) |
| I-013 | adopt | F-004, ADR-0003 |
| I-014 | keep candidate | Decide when the chat door is built |
| I-015 | reject | F-013: runs act for the requester, not as them |
| I-016 | keep candidate | Offer packaging; owner's call |
| I-017 | adopt | Skills are `SKILL.md` (ADR-0004) |
| I-018 | adopt | ADR-0003 |
| I-019 | adopt | F-006 |
| I-020 | adopt | F-006; promotion fields stay deferred |
| I-021 | adopt | F-006, F-007 |
| I-022 | adopt | F-007 |
| I-023 | adopt | Spec scenarios are the contract (F-007, F-008) |
| I-024 | adopt | F-007 |
| I-025 | adopt | Advisory only (F-006, F-007) |
| I-026 | adopt | F-001 |
| I-027 | adopt | F-001 |
| I-028 | adopt | F-006, agent requests |
| I-029 | adopt | F-008 |
| I-030 | adopt | Five-question cap (F-008) |
| I-031 | adopt | Delta specs (F-008) |
| I-032 | adopt | F-008 |
| I-033 | keep candidate | Optional pack; needs MCP pins, which are deferred |
| I-034 | adopt | Draft by PR, certify by merge (onboarding §context) |

I-035 to I-039 are outside the item's range. I-035 to I-038 are used by the onboarding design and should be marked adopted; I-039 was not reviewed.

File change for item 15: update the status column in `research/ideas/README.md` and the verdict line in each card.
