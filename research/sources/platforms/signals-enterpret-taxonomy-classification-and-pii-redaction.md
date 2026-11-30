# Enterpret: "How Enterpret Classifies Customer Feedback Under the Hood: The 6 Stages", "The 5 Steps to Redact PII From Customer Feedback" and help center "Enterpret Features Explained"

> **Source record**
> - **ID:** S-319
> - **Author / org:** Enterpret (customer-feedback analytics vendor): two vendor guides (no named author) and a help center article (updated by "Vaishnavi")
> - **Type:** platform/repository (vendor guides + product docs) (folder: `platforms/`)
> - **Date:** 2026-11-12 (classification guide); 2026-09-22 (PII guide); help center article updated 2026-11-17
> - **URL:** https://www.enterpret.com/guides/how-enterpret-classifies-customer-feedback-under-the-hood-the-6-stages ; https://www.enterpret.com/guides/the-5-steps-to-redact-pii-from-customer-feedback ; https://helpcenter.enterpret.com/en/articles/12665465-enterpret-features-explained
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full text of the three pages read (the research papers the classification guide cites, the Jira/Linear integration guides and the taxonomy-management guide were not read)
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (copyrighted)

## Summary
Enterpret's answer to "cluster and dedupe customer signals" is to **classify each record once, at ingestion, against a persistent, product-specific taxonomy**, rather than asking an LLM to group raw feedback at question time. Records from 50+ sources (tickets, calls, surveys, reviews, community, CRM) are normalized, enriched (sentiment etc.), placed on a five-level path (three product-area levels, then Theme and Sub-theme) with an intent category (Help, Improvement, Complaint, Praise), and linked to accounts, users and deals. Every dashboard, agent and MCP query reads the same stored predictions, so the same question gets the same count; the guide cites the vendor's own study in which raw-LLM theme sets changed by more than half between runs. Predictions can be corrected and are audited; taxonomy changes proposed by the agent are drafts until a human publishes them. The PII guide argues for **redaction at ingestion, not display**, keeping the account and the full product-relevant text but dropping names, emails, phone numbers and card numbers, with a reference back to the source system when someone must contact the person (e.g. to close the loop).

## Detailed notes

### Classification guide: why at ingestion
- Alternative rejected: sending raw feedback to an LLM per question and letting it group on the fly; fine for a one-off, breaks when people compare answers.
- Cited (vendor's own research, "Same Feedback, Different Answer", arXiv 2026): a raw model changed more than half of its theme set between two runs of the same question at 100 records; an agent grounded in a persistent taxonomy stayed far more stable. The guide notes the paper measures **stability, not accuracy**.

### The six stages
1. **Ingest and normalize** from 50+ sources; *Unified Fields* standardize attributes (rating, plan, country) so a segment filter means the same everywhere.
2. **Enrich** each record once (sentiment, sentiment shift, response time, country codes, timestamps, custom functions).
3. **Build the taxonomy before classifying**, from existing keywords, help center, changelog, docs, business context and historical feedback, with guided calibration. Levels: L1–L3 keywords (product area → feature → sub-feature/action), Theme (what the customer says), Sub-theme (detail); plus intent Category. Themes may map to several product paths; "Not Specified" and "Misc" nodes keep unfitted feedback visible rather than forcing it into the nearest label. (Vendor research cited: AI-generated taxonomies often restate parents and leak records across top-level areas without structural checks.)
4. **Classify every record**; anyone can open a record, see and correct its path, themes and category; edits go to an audit trail and inform future classification. The docs say predictions can be incomplete or wrong and are meant to be checked.
5. **Keep the taxonomy current:** new themes appear where configured; drift, duplicate nodes and emerging terms are flagged as proposed changes; editors create, move, merge and archive nodes; prepared changes do not touch the live taxonomy until published (help center: agent-prepared changes are saved as a draft and published as a set, with a choice of historical coverage).
6. **Link to the Customer Context Graph:** accounts, users, opportunities, products, custom objects, turning "500 complaints" into "which accounts, how much revenue, which deals". Help center: check a few account matches, as some records will not match.

### Querying and acting (guide + help center)
- Everything reads the same stored layer: charts by taxonomy over time, anomaly detection on above-baseline spikes, monitoring agents (Quality Monitor, Escalation Shield), cited Q&A, an **MCP server** for Claude, Claude Code, Cursor and others with tools that resolve taxonomy scope, answer with citation links and return **verbatim quotes**, and an export API.
- Help center: review counts, quotes and source links before sharing an agent's output; check an automation's settings and permissions before enabling background work; roles (Owner, Admin, Editor, Member, Viewer) control who edits taxonomy and who creates automations. Workflow integrations: Jira (mapped fields), **Linear: create issues from feedback**, Slack.
- Worked example in the guide: one invoice ticket is normalized, marked negative, classified as Billing › Invoices › Download invoice with a theme and "Complaint", linked to the account's open renewal; twelve more that week raise an anomaly alert, and an MCP query returns the same count as the dashboard, with quotes.
- Not published by Enterpret (the guide says so): which models classify, and per-label accuracy figures.

### PII guide: five steps
1. **Inventory** each channel by sampling about fifty records and counting what personal data appears (call transcripts and community posts are usually worst; customers read card details aloud).
2. **Decide what to keep and why:** account identity is usually needed; the individual's name, email and phone usually not. Write the reason down for legal.
3. **Redact at ingestion, not display:** display-time redaction still stores the original in backups, exports, logs and API responses.
4. **Keep a reversible mapping where identity is needed** (closing the loop, following up): store a reference that resolves to the source system, where the personal data is already governed, rather than copying the data into the feedback record.
5. **Control what leaves:** exports, pasted quotes and screenshots cause most real leakage; decide what redaction applies to exports and quoting.
- Keep: account, segment, plan, tenure, channel, product area, and the full text of what the customer said about the product. Remove: names, emails, phones, addresses, account and card numbers, third parties mentioned. Keep the **role** (admin vs end user), not the identity.
- Verify quarterly: re-sample fifty records per channel after redaction and count leaks; check channels added after the policy; inspect an actual export. Ask vendors whether redaction is at ingestion and what the **API** returns. The FAQ says to confirm Enterpret's own redaction and residency controls directly, as they depend on configuration (i.e. the guide is policy advice, not a product spec).

## Key quotes
- "Enterpret classifies customer feedback once, when it arrives, instead of every time someone asks a question." (classification guide, intro)
- "The paper measures stability, not accuracy: a system can repeat the same wrong answer." (classification guide, Why classify at ingestion)
- "Redaction applied when data is shown still stores the original" (PII guide, step 3)
- "Most leakage is not a breach, it is an export." (PII guide, step 5)
- "Role, not identity, is usually the right resolution." (PII guide, What a good policy keeps)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — (no existing claims on feedback classification or PII redaction of feedback) | — | — |

## Relevance to our framework
Vendor material; the stability numbers come from the vendor's own research and were not checked here.
- **(a) Signals entering as requests:** process each signal **once at the intake boundary**: normalize, redact, classify, link to the account, store. Agents and people then read the stored, redacted record, never the raw ticket. A "Not specified / Misc" bucket keeps unmatched signals visible as candidate new requests.
- **(b) Dedupe and evidence:** cluster against a **persistent, human-owned taxonomy** (product area → theme), not ad-hoc LLM grouping per query, so counts stay stable week to week. Agent-proposed taxonomy changes are drafts a human publishes (same "AI proposes, human verifies" shape as Productboard, S-316). Evidence = verbatim quote + citation link back to the record.
- **PII:** adopt the five-step policy as the factory's default for customer signals: redact at ingestion; keep account, segment and role; keep a **reference to the source system** (not the person's data) so the loop can be closed there; govern exports and quotes; re-sample quarterly and after each new channel.
- **(c) Trace and close the loop:** the reversible reference (request → source-system record) is what lets a human or the support tool notify the right person when the linked issue ships, without the factory ever storing the person's contact details.
