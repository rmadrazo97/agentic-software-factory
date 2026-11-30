# Productboard help center: "Link feedback to feature ideas via insights", "Link insights automatically with Productboard AI" and "Customer feedback management in Spark"

> **Source record**
> - **ID:** S-316
> - **Author / org:** Productboard (help center articles, author shown as Jake Sawyer)
> - **Type:** platform/repository (product docs) (folder: `platforms/`)
> - **Date:** updated 2026-10-21, 2026-07-28 and 2026-10-13 respectively (as shown on the pages)
> - **URL:** https://support.productboard.com/hc/en-us/articles/360056354514 ; https://support.productboard.com/hc/en-us/articles/26949590820627 ; https://support.productboard.com/hc/en-us/articles/48274747340947
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ article text of all three read (videos not watched; the linked "Link feedback to your product hierarchy with Spark" article was not read)
> - **Cited in:** —
> - **Agenda:** Q27
> - **Content policy:** notes only (copyrighted)

## Summary
Productboard keeps all customer feedback (emails, support tickets, calls, research notes, Slack, G2 reviews, Gong) as **notes** and connects them to work through **insights**: an insight is a link from a highlighted snippet of feedback to an item in the product hierarchy (product, component, feature, subfeature), with an importance score. Insights roll up into a **Customer Importance Score** per feature. AI helps at two points: it extracts **key quotes** ("AI Insights") from each note for a human to link or dismiss, and (in the older Productboard AI add-on, now moving into Spark) it **auto-links** feedback to existing features every three hours. Auto-links are labelled and stay **"AI to verify"** until a maker verifies them; the AI never creates new features, because unmatched feedback is a new signal a human should place.

## Detailed notes

### Insights (manual)
- Feedback lands in Productboard "ready to read" from any source. A maker highlights the relevant text or image, clicks *Link to*, picks a hierarchy item (or creates one), and sets importance: nice-to-have (+1) to dealbreaker (+3). One note can link to several features.
- **Processed** flag: once a note's insights are linked, the owner marks it processed; bulk processing, tagging and archiving are supported.
- **Customer Importance Score** = sum of linked insights weighted by importance (+1 unknown, +1 nice-to-have, +2 important, +3 critical).

### AI Insights and summaries (Spark)
- On arrival, Spark generates a summary and pulls out **key quotes** shown with distinct styling in the note (not for Salesforce imports or very short notes; for manually created notes after 3–6 hours, so the author can finish writing).
- A human links a quote or the whole summary to an item; a linked quote changes styling to a real insight. Irrelevant quotes can be **dismissed**, and stay dismissed on re-analysis.
- The docs warn that an "AI Insight" (a suggestion) is not an "insight" (a link).
- Spark can analyze saved insights boards of about 300–500 notes, accepts natural-language filters ("feedback from Acme"), routes retrieval queries ("find the latest Teladoc call transcript") to search with links to the matching notes, and can link all feedback behind a finding to a feature on request.

### Auto-linking with Productboard AI (beta; add-on no longer sold, moving into Spark)
- Admin setup chooses: which **feedback sources** to include (exclude any that always need manual review), new only or historical too, default **importance** for AI links, whether AI links also mark notes **processed** (off by default "to get comfortable"), and which parts of the hierarchy are in scope. All AI-generated insights can be reverted by disabling the feature.
- **Three link types:** manual; **AI to verify** (pending maker review); **AI verified**. Insights boards can be filtered by link type and feature owner, e.g. a saved board "My insights to review"; links can be verified in bulk. A weekly in-app notification tells each maker how many unverified auto-links await them.
- Features need a **title and a description** to be eligible; specific language improves accuracy.
- **No new features are created**; unmatched feedback stays unlinked, and the docs recommend that a human decides whether and where to create a new item.
- Runs every three hours; initial backfill up to three hours. Excluded: Salesforce feedback, portal votes, notes under 100 characters. Limitation: grids cannot yet prioritize on verified links only.

## Key quotes
- "Newly-created auto-links are considered unverified until you manually verify them." (Auto-linking › Verifying auto-links)
- "Auto-linking will not create new features." (Auto-linking › Tips)
- "we recommend a human be in charge of deciding whether and where to create a new hierarchy item." (Auto-linking › Tips)
- "Dismissed AI Insights stay dismissed." (Insights › Dismissing AI Insights)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — (no existing claims on feedback clustering) | — | — |

## Relevance to our framework
- **(a) Signals entering as requests:** keep the raw signal (the note) separate from the work item, and let one note feed several items. "Processed" is a simple, explicit state for "this signal has been triaged", which our intake (F-008) can reuse.
- **(b) Dedupe and evidence:** the strongest pattern here is the **link state machine: manual / AI-to-verify / AI-verified**. The agent may *propose* that a new signal belongs to an existing request, with the exact quote as evidence, but the link counts toward priority only after a human (the item's owner) verifies it, in a weekly batch. The AI may only attach to **existing** items; a signal that matches nothing is a *new* request for a human to place. Quote-level evidence (highlighted snippet, not the whole ticket) also limits how much PII travels with the link.
- **(c) Trace and close the loop:** not covered here (Productboard stops at the feature); pair with S-322 (Linear GitHub linking and Releases) and S-321 (commit trailers) for request → commit.
- Lightest adoption: in whatever tracker the client uses, add a label or field `link: ai-proposed | verified` on request links and count only verified links in priority views; review proposals in the weekly "Needs you" batch (F-003, I-009).
