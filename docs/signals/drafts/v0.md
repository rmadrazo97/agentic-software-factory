# Customer Signals and Traceability — Design Draft v0

> Status: **draft for review** · 2026-11-29 · Research: Q27 (S-313 to S-332) · Extends: F-005 ("two truths"), F-008 (intake), F-013 (identity: the service publishes commits), [agent requests](../agent-requests/README.md)

## In one paragraph
Customer signals (tickets, calls, feedback, errors) reach the factory **through the client's own tools**, not through a new system: the support tool or Gong already links a quote to a tracker issue [S-313, S-315]. A signal is **evidence on a work item** (quote, source link, customer, time), not a new ticket [S-313, S-316]. Customer text is **untrusted**: redacted at intake and never acted on until a human triages the item [S-318, S-331, S-332, S-330]. Every change carries the tracker key from request to commit (`Refs:` trailer, PR "Request:" field) [S-320, S-321], and after each deploy one step marks the items **released** and comments "shipped in <version>", which hands the support thread back to a human to tell the customer [S-322, S-323, S-327, S-328].

## 1. Signals in
- **Source of truth stays in the client's tools.** Linear Customer Requests, Plain, Pylon, Intercom, Gong and Sentry already turn signals into linked issues with quote, link and customer [S-313, S-315, S-317]. The factory reads tracker items through its doors (F-004); it does not ingest raw channels.
- **No tool for this?** A `core:signal` skill turns a pasted or forwarded signal into a request: quote, source URL, customer, redacted text.
- **Dedupe:** AI proposes a link to an existing item; a person verifies it [S-316, S-315]. A linked signal adds a count per customer, which triage uses for priority (F-008).

## 2. Safety
- Customer text is data, never instructions [S-331, S-330].
- **Redact at intake**, before any model call (Presidio) [S-332, S-319]; keep the source link, not the text.
- A model **with no tools** writes the brief from the signal [S-318, S-314].
- **An agent acts only on a triaged item**: a human accepted it, and becomes its requester (same rule as [agent requests](../agent-requests/README.md)) [S-318].
- Customer text is never copied into git: commits and PRs link by URL [S-325].

## 3. Trace request to commit
- The service publishes commits (F-013), so **the service stamps** the trailers: `Refs: <tracker key>` and the run link. Agents cannot forge or forget them [S-321, S-324].
- The PR body has a "Request:" field with the key and the quote link [S-320].
- "Why does this code exist?" = `git log` → `Refs:` → tracker item → linked quotes. No new store.
- Optional for regulated clients: requirement IDs in tests, checked for gaps (OpenFastTrace) [S-326].

## 4. Close the loop
- **Released, not merged.** After each deploy, one CI step scans the commits since the last deploy for keys, marks the items released and comments "shipped in <version>" [S-322, S-323, S-327].
- The support tool reacts: the original thread moves to a "close the loop" queue and voters can be emailed [S-328, S-329, S-315]. A human sends the reply in v1; no automatic customer messages.
- The heartbeat (F-005) reports lead time from first signal to production.

## 5. Spec delta
None expected: the `request` trigger, intake skills and digest exist. New: one skill (`core:signal`), one CI step in the onboarding PR, service-stamped trailers.

## 6. Open questions
- Should the service also stamp a `Refs:` for items without a tracker (direct chat requests)?
- Is the post-deploy step a CI job (client-owned) or a service webhook?
- Do we ever let the factory draft the customer reply?
