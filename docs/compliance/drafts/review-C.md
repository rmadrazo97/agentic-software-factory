# Compliance v0 — Review C (real world and safety)

> 2026-11-30 · Lens: operator, client, red team. No fix below adds a service component, kind or field; all are kit text, one CI detail and one list entry.

## Blockers

**1. No incident path behind the 72-hour promise.** Common Paper §4.1 binds us to 72 hours from awareness [S-439]; the provider gives us 48 [S-356]. At Solo, detection is a weekly digest (security, Defaults), and on Line A one person watches. *Scenario:* the owner is ill for four days; a provider breach notice sits unread; an EU client misses its own 72-hour duty to the regulator.
*Fix:* a half-page incident note in the kit: provider and host notices go to a shared mailbox with the client's security contact (DPA cover page) copied; a named deputy; one notice template. Otherwise do not sell Line A to clients needing GDPR terms.

**2. "No personal data on purpose" is wrong, and there is no data-subject path.** Git author emails, issue text and briefs are personal data; S-438 says this makes us a processor. *Scenario:* a client's ex-employee asks for erasure; DPA §6 obliges our help; nobody knows where the data sits.
*Fix:* replace the sentence with categories (client staff; client's customers in issue text) and add a five-row "where it lives, who deletes" list: git (client; cannot forget, signals), run-log text (expires in 30 days), 12-month rows (drop the ID-to-person row, decision 27), traces (client deletes, decision 28), nightly dumps (state their retention), provider (30 days).

**3. Snippet promise overstated; rework invites evasion.** The warranty says "copyleft matches removed", but the scan is score-thresholded, false-positive heavy [S-447], and recall is unknown [S-448]. A failed scan is "reworked without a person": an agent that renames identifiers until the score drops has knowingly copied, voiding "no knowing copying". It fails value 5. *Scenario:* GPL code found a year after delivery.
*Fix:* (a) warranty reads "matches the scanner reported at the configured threshold"; (b) a copyleft snippet hit goes to a human, never auto-rework (use the existing never-auto-merge route); (c) one remedy clause: on notice we replace or remove within a set period, inside the IP cap; (d) put the snippet-decision file on the never-auto-merge list now, not "if review asks".

**4. Public snippet knowledge base as default.** What `api.osskb.org` receives is unverified [S-447], it has no contract, yet the sheet lists it as a sub-processor. Self-hosting the engine means hosting the knowledge base, which is not thin.
*Fix:* default to dependency licences and SBOM only; snippet scan on only with the client's written yes, after a spike confirms what is sent.

## Major

**5. Provider changes its data terms.** The sheet is a signature-day snapshot; our 10-business-day notice plus 30-day objection [S-439] exceeds the provider's 15 days [S-356]. *Fix:* the sheet records terms version and date read; contract says we notify on change and the client's remedy is pause (runs queue, invariant 6) or swap. Owner re-reads terms quarterly.

**6. Fixed answers can be false.** Answer 5 states allow-listed egress, but Policy allows `egress: open` and `gvisor`. Answer 1 omits the runner's feedback uploads (retained five years) [S-356]. *Fix:* generate answers 4 and 5 from deployment config; the runner config sets the two disable flags, and the sheet says so.

**7. "We sign the client's DPA."** Client paper may demand 24-hour notice or uncapped liability, beyond upstream terms. *Fix:* sign only inside a stated floor (notice ≥ 72 hours, capped), after counsel.

**8. Buyer's security team rejects the kit.** No report, one operator with access to the Line A VM. *Fix:* name the fallback: Line B in the client's accounts, client holds provider contracts; we are then not a processor.

**9. EU client.** Sub-processor rows need name, country and task [S-439]; add the country column, the Langfuse US parent (telemetry follow-up) and the transfer basis.

## Minor

**10.** The higher IP cap must not exceed the insured limit; no broker letter, no higher cap.
**11.** CI artifacts expire; post the scan summary as a pull-request comment and commit the SBOM.

## Defaults per size

| | Solo | Startup | SMB |
|---|---|---|---|
| Snippet scan | Off | On with written yes | Client's own scanner |
| DPA | Common Paper | Common Paper | Client paper, within the floor |
| Incident contact | Founder plus our deputy | Client security contact | Client SOC |
| Line for EU or regulated buyers | B | A or B | B |
