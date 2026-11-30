# Compliance v0 — Review B (thinness)

> 2026-11-30 · Lens: the smallest design that closes the item. Spec delta "none" is right; keep it. The draft is still about twice the needed surface.

**Verdict:** no blocker on direction. Two blockers on value 1 (surface miscounted, options shipped instead of defaults). Thinnest closing set: **one sheet, two cover pages, one CI job template, one broker letter.**

## Issues

1. **Blocker — the surface count is wrong (value 1 test).** "Five documents, one job, one letter" omits: a sheet generator, a trust page, a questionnaire, a SOW line, an allow-list, a score threshold, a snippet-decision file, a self-hosted snippet engine, an AI-literacy attendance record, a sub-processor notice step. *Fix:* one table of every item with its named use; apply the cuts below first.

2. **Blocker — snippet scanning ships three modes (public KB, self-hosted, off) plus a threshold and a decision file.** Value 1: defaults, not options. Self-hosting a GPL engine and its knowledge base is for a client we have not met; triage load is unmeasured (the draft's own owner question); S-447 notes no tool was run. *Fix:* two states only. Default: dependency-licence check. Snippet scan: on with the client's recorded yes, else off with the promise struck. Cut self-hosting. Measure on our own runs before promising it in the contract.

3. **Major — "facts table generated" is unbuilt surface.** Nothing in the spec generates a file from the model map, and the model map is deployment config (security invariant 6), not necessarily in the client's git. This contradicts "nothing in the service". *Fix:* a hand-filled template, edited at signature and on provider change. Drop "generated" and "same pull request as the model map".

4. **Major — trust page duplicates the sheet.** It repeats the AI data answers, invariants and DPA. *Fix:* the DPA's "security policy URL" is our published blank sheet plus a link to security's invariants. One document, not two.

5. **Major — questionnaire and SOC 2 are plans for unmet buyers.** VSA brings a licence doubt, a counsel question and the only value 9 exception, for a file nobody has requested. *Fix:* "Buyer questionnaires are answered from the sheet when one arrives." SOC 2: keep the trigger and one scope line; budget and Type 1/2 sequencing stay in S-440.

6. **Major — SBOM on every delivery has no named use** except the SOW open-source line. *Fix:* the SOW line pre-authorises the allow-list itself. SBOM waits for a buyer who asks.

7. **Major — the kit job should yield to the client's tools (value 9).** A client already running a licence check (dependency review, FOSSA) registers that check name in `mergeTiers.*.require`. The template is only for clients with none; list it in new-product's launch checklist beside Dependabot, not as a new mechanism.

8. **Minor — avoid the "possible" spec delta.** Keep allow-list and snippet decisions inside the workflow directory the App cannot push (identity). No never-auto-merge addition. Verify the forge's permission is path-based.

9. **Minor — restated numbers will drift.** The sheet hand-copies 30 days and 12 months (decisions 27, 28; the 12 is owner-vetoable) into a signed schedule. *Fix:* the template cites the decision; the number is filled at signature.

10. **Minor — pointers, not prose.** "Disclosure and evidence" restates identity and telemetry: two lines. The first table duplicates the sheet table: merge. Bonterms fallback and the second IP cap are options: one default each, alternatives stay counsel questions. AI-literacy "who attended" is one hand-filled sheet line, not a record.

## New vs restated

| Rule | Status |
|---|---|
| Provider and plan pinned per run; App cannot push workflows; nothing sent to customers; retention; merge tiers; sandbox destroyed | Restated: pointer only |
| Licence check named in `require` | New, configuration |
| Scan decisions read from the protected branch | New; free with fix 8 |
| Commercial terms only, never a consumer seat | New; contract-enforced only, say so |
| Sub-processor notice step; broker letter before first paid install | New, process |

No new service invariant. Good.

## Spec delta
None. Follow-ups: security's Compliance section becomes a pointer (it currently defines the sheet too); one checklist line in new-product; `HANDOVER.md` links the sheet. Note: `docs/compliance/README.md` already carries this v0 text.
