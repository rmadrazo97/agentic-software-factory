# Model Access v0 — Review C (real world and safety)

## Blockers

**1. The factory shares the client organisation's suspension and tier with the client's live product.**
Evidence: suspension covers "any portion or all" when *any User* breaches [S-464 I.3]; tier, spend cap and ramp limit are per organisation [S-465]. At the cap: 429, no `retry-after` until the 1st.
Scenario: an injected run trips the Usage Policy, or lanes burn the Start cap on day 9. The client's production app stops.
Fix: one onboarding question, "Does anything live call this provider organisation?" Yes → a separate organisation for the factory, or the cloud route. Always: workspace limit ≤ tier cap minus the product's share.

**2. The fixed check is an attestation, so value 5 fails.**
Evidence: refusal is "by name and by prefix", prefixes *(unverified)*. A cost-minded client registers a `setup-token` named `anthropic-key`, attested "metered".
Fix: structural. The model adapter injects only an API-key header or federated token (identity 3); the proxy never sends a subscription bearer. Spike per provider. Keep the attestation as the record.

**3. Mode 3 is an uncapped shadow factory.**
Evidence: `session` is uncounted, uncapped, outside sandbox and proxy (cost). 100 scheduled runs an hour per person [S-479]. Enforcement and suspension come without notice [S-478, S-480 §6]; "their own work" is our reading.
Scenario: ten engineers each schedule runs over the backlog. No caps, no egress control, the review queue floods (value 8), the Team organisation is at risk.
Fix: cut mode 3 to one sheet row, "permitted by the provider, not supported by us", until Owner 2 is answered in writing. Session pull requests count toward `maxOpenPRs`. No skill or template.

## Major

**4. A leaked `setup-token` lives one year** [S-479]; no storage or revocation rule exists. In an app repo's secrets it is readable by CI running agent-written code (identity). Fix, if mode 3 stays: never in app-repo or organisation secrets; the leaver checklist revokes it.

**5. Solo founder on Max.** Max is Consumer Terms [S-471]; security requires commercial terms. Fix: door work on client code uses Team (2 seats) or the API; Max only with training off, on the sheet.

**6. Plan credits are oversold.** "Cannot be used in Claude Code" [S-480] against "`claude -p` with a key" [S-471]; exhaustion behaviour unread. Fix: mark *(unverified)*, drop from the Summary, keep the provider limit.

**7. Day-one tiers.** New organisations "may start in the Evaluation tier", below $500 [S-465]. Fix: onboarding records the tier; `monthlyBudgetUsd` ≤ tier cap or no start; `enforced_spend_limit_reached` queues as `budget`.

**8. Mixed providers.** Two providers mean two caps, each "equal to `monthlyBudgetUsd`": the count-mode hard stop doubles. Fix: provider limits sum to the budget; one credential and sheet row per provider.

**9. Terms change overnight.** Quarterly re-read is too slow for beta, preview or no-notice rows. Fix: flag them; no lane depends on one. Value 3 passes only if a second sanctioned route (cloud route, same model) is on the sheet with terms accepted.

**10. Re-billing.** The our-account exception fails value 9 (no assignment [S-464 M.4]) and names no client. Fix: cut it; use the cloud marketplace route, else reopen. Add: our fees are never indexed to token spend.

## Defaults
| | Solo | Startup | SMB |
|---|---|---|---|
| Organisation | New, factory-only | Separate if product is live | Cloud route or separate |
| Budget | ≤ tier cap; ask increase week 1 | Prepay | Agreement |
| Mode 3 | Off | Off | Off |
| Seats | Team, or training off | Team, forced login | Enterprise |
