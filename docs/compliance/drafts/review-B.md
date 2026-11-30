# Compliance v0 — Review B (thinness)

> 2026-11-30 · Lens: the smallest design that closes the item.

**Verdict:** direction right, spec delta "none" right. Two blockers on value 1. Thinnest closing set: **one sheet, two cover pages, one CI job template, one broker letter.**

## Issues

1. **Blocker — the surface count is wrong (value 1 test).** "Five documents, one job, one letter" omits: a sheet generator, a SOW line, an allow-list, a score threshold, a snippet-decision file, a self-hosted snippet engine, an attendance record, a notice step. *Fix:* one table of every item with its named use; apply the cuts below first.

2. **Blocker — snippet scanning ships three modes (public KB, self-hosted, off) plus a threshold and a decision file.** Self-hosting an engine and knowledge base is for a client we have not met; triage load is unmeasured and no tool was run [S-447]. *Fix:* two states only. Default: dependency-licence check. Snippet scan: on with the client's recorded yes, else off with the promise struck. Cut self-hosting. Measure before promising it.

3. **Major — "facts table generated" is unbuilt surface.** Nothing in the spec generates a file from the model map, which is deployment config (security invariant 6), not necessarily in the client's git. This contradicts "nothing in the service". *Fix:* a hand-filled template, edited at signature and on provider change. Drop "generated" and "same pull request as the model map".

4. **Major — trust page duplicates the sheet.** *Fix:* the DPA's "security policy URL" is our published blank sheet plus a link to security's invariants. One document, not two.

5. **Major — questionnaire and SOC 2 are plans for unmet buyers.** VSA brings a licence doubt, a counsel question and the only value 9 exception,. *Fix:* "Buyer questionnaires are answered from the sheet when one arrives." SOC 2: keep the trigger and one scope line; budget and Type 1/2 sequencing stay in S-440.

6. **Major — SBOM on every delivery has no named use** except the SOW open-source line. *Fix:* the SOW line pre-authorises the allow-list itself. SBOM waits for a buyer who asks.

7. **Major — the kit job should yield to the client's tools (value 9).** A client already running a licence check (dependency review, FOSSA) registers that check name in `mergeTiers.*.require`. The template is for clients with none; list it in new-product's launch checklist beside Dependabot.

8. **Minor — avoid the "possible" spec delta.** Keep allow-list and snippet decisions inside the workflow directory the App cannot push (identity). No never-auto-merge addition. Verify the permission is path-based.

9. **Minor — restated numbers will drift.** The sheet hand-copies 30 days and 12 months (the 12 is owner-vetoable) into a signed schedule. *Fix:* the template cites the decision; the number is filled at signature.

10. **Minor — pointers, not prose.** "Disclosure and evidence" restates identity and telemetry: two lines. The first table duplicates the sheet table. Bonterms and the second IP cap are options: one default each. AI-literacy "who attended" is one hand-filled sheet line, not a record.

## New vs restated

| Rule | Status |
|---|---|
| Pinned provider and plan; App cannot push workflows; retention; merge tiers | Restated: pointer only |
| Licence check named in `require` | New, configuration |
| Scan decisions read from the protected branch | New; free with fix 8 |
| Commercial terms only, never a consumer seat | New; contract-enforced only, say so |
| Sub-processor notice step; broker letter before first paid install | New, process |

No new service invariant.

## Spec delta
None. Follow-ups: security's Compliance section becomes a pointer (it defines the sheet too); one checklist line in new-product.
