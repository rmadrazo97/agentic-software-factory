# Review A (correctness) — Signals draft v0

The trace half is sound. The safety half claims more than the sources and the spec support.

## Blockers

1. **"Spec delta: none" is wrong.** §2 adds rules only the service can enforce (ADR-0003): redaction before any model call, a tool-less brief step, no run before a human accepts. A skill runs inside a model, so `core:signal` cannot redact "before any model call". `dataBoundaries.deny` is path-only and does not cover tracker text. **Fix:** list the delta: one or two service invariants (in the spec's invariant list) and service configuration for the redactor.

2. **The triage gate is bypassable.** The draft gates "signal items" on the `request` trigger. But §1 says humans or the client's AI link quotes onto existing tracker items, which `backlog` lanes pick up with no acceptance; auto-filed Sentry feedback [S-317] can arrive via `alert`. **Fix:** make the rule about text, not items: customer-request text never enters a run's context on any trigger; runs start from the human-approved brief (F-008, as in agent-requests).

3. **Auto-merge is not stated.** Agent-raised and external-agent items never auto-merge (agent-requests invariant 2; identity "Agent to agent"). Customer text is equally attacker-writable [S-330]. "Same rule as agent requests" covers only acceptance. **Fix:** say fixes from signal-derived items are capped at approve-merge, or justify the difference.

4. **"Released" does not trigger the support tools as written.** Plain and Pylon react to issue *completed or canceled*, not to a label or comment [S-328]; Canny reacts to mapped status [S-329]. Linear's default is Done on merge and closing keywords close on merge [S-322, S-320]. **Fix:** the deploy step moves the item to its completed status; onboarding sets merge to a started "Merged" status; never use closing keywords (`Refs:` is non-closing, keep it).

## Major

5. **Redaction is overstated and self-contradictory.** Presidio gives "no guarantee" [S-332]; OWASP: reduce, not eliminate [S-331]. "Keep the source link, not the text" contradicts the quote in §1 and "redacted text" in `core:signal`; S-332 and S-319 keep masked quotes. **Fix:** "best-effort masking of text the factory reads; keep masked quote plus link".

6. **Trailers may not reach the default branch.** The service stamps run-branch commits; a squash merge can drop them, and the §4 scan reads deployed commits. **Fix:** also resolve commit → PR → "Request:" field, as semantic-release does [S-327], or have the service write the squash message.

7. **"No automatic customer messages" conflicts with [S-329].** Canny emails voters on a synced status change. **Fix:** onboarding checks notify settings; drop "voters can be emailed" or mark it client-configured.

8. **Dedupe citation misread.** S-315 says linking runs directly and only creating needs approval; only S-316 supports "AI proposes, person verifies".

## Minor

9. Tool-less brief is cited to [S-318, S-314]; the sources are S-331 and S-330. S-318 supports sanitising (neutralise mentions and closing keywords), which the draft omits.
10. "No customer text in git" cites S-325; S-314 is the direct source. Linear linkbacks post the issue description on the PR [S-322]: turn them off.
11. "Agents cannot forge or forget" is our design (identity, Attribution), not S-321/S-324, which propose commit-msg hooks. `session` work has no service publish: say who stamps.
12. "Gong and Sentry link quote, link and customer": Gong intake is Linear Agent, Enterprise only [S-313]; Sentry carries no customer [S-317].
13. Triage "priority" is not an F-008 axis; F-005 lead time starts at the request, not first signal.
14. The CI step lives in `.github/**` (always-human; fine in the onboarding PR) and needs a tracker write credential in CI: state it.
