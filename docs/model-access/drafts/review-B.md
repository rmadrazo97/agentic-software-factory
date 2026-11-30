# Model Access v0 — Review B (thinness)

**Verdict:** the decision is right and small; the document is about three times its size. Q14 closes with two rules (lanes on a client-owned non-human credential at the proxy; people on their own seat through the doors), one registry check and per-provider sheet rows. Spec delta: **none** (agreed; "provider and plan" already sit in the model map, cost).

## Issues
1. **Blocker (value 1) — surface is undercounted.** The draft counts three items, but also adds: a recorded values exception (our organisation per client, linked billing), a core "capability" definition (isolated sub-account), four onboarding checklist lines, two client-tool settings, and lines in four closed designs. *Fix:* count them, or cut per 2–8. After the cuts the count is honest: one check, one sheet row.
2. **Major — four modes are two.** Mode 4 has the same lanes, proxy, cap and payer class as mode 1; only the adapter differs. Mode 3 has no lane and the service does nothing. *Fix:* two rows (lane credential; person's seat). Mode 4's provider table becomes sheet rows.
3. **Major — mode 3 is consulting guidance, not design.** Five vendor routes with limits that will rot before the quarterly re-read. *Fix:* one sentence: "What a person automates on their own seat is theirs; it reaches the factory as their `session`." Move the table to the consulting kit. Owner 2 then gates kit wording, not this design.
4. **Major — plan API credits are in the wrong mode.** They are mode 1 funding (S-471, S-480). *Fix:* one bullet under the lane credential plus the size-table row; drop it from the summary's "legitimate maximum".
5. **Major — the attested value has one legal answer.** "Metered or organisation-billed" is refused if it is anything else, so it is the check, not a value; compliance's sheet row already states "who holds the contract … never a consumer seat". *Fix:* cut the attested value. Keep the fixed check as one line in identity next to the existing "key prefix" check; say "by prefix where known" only after the prefixes are verified.
6. **Major — exception for a client we have not met.** The our-organisation exception and the linked-billing paragraph (beta, S-472 partly read) duplicate operator-model's our-account exception and its owner question 3, and compliance owner question 1. *Fix:* "We do not resell or hold the client's model account; if ever needed, operator-model's exception applies, plus counsel." Cut linked billing; reopen on a named client.
7. **Major — three overlapping tables.** "What providers prohibit", "Per-provider rules" and the mode 4 table say the same thing three ways; the sheet is one page. *Fix:* one per-provider table (lanes, seats, never, source), kept in the kit template; the design points to it.
8. **Minor — restated closed designs; make them pointers.** Dedicated workspace and key (cost); key at the proxy only (identity 2); queue, no fallback (security 6); `session` uncounted (cost); commercial terms only (compliance); the "factory gives" table (ADR-0003, context). Mode 1's workspace bullets (spend limit, region, allow-list, tier) are onboarding checklist lines, not rules.
9. **Minor — leave to the client's tools.** `forceLoginMethod` / `forceLoginOrgUUID` are the client's admin settings: kit note or cut.

## Invariants: new vs restated
- **New (1):** the service refuses a person's subscription login as a model credential.
- **Not an invariant:** "never fires, schedules or stores a person's automation" — the service has no such action; say it once.
- **Restated (5):** proxy-only key; one provider and plan, queue on limit; dedicated workspace; `session` uncounted; no consumer terms.

## Target
About 700 words: summary, two-row mode table, the check, sheet pointer, size table, values check, owner questions.
