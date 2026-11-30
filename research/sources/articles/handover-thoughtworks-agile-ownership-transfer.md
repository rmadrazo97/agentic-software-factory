# Ownership Transfer of an Agile Program (+ "Introduction to Agile Knowledge Transfer")

> **Source record**
> - **ID:** S-424
> - **Author / org:** Vinod Sankaranarayanan (Thoughtworks blog)
> - **Type:** article (two blog posts; a case report from the consultancy's side)
> - **Date:** 2014-02-09 and 2014-05-12
> - **URL:** https://www.thoughtworks.com/insights/blog/knowledge-and-ownership-transfer-agile-program + https://www.thoughtworks.com/insights/blog/introduction-agile-knowledge-transfer
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (both posts). The author's book *Software Ownership Transfer*, which both posts point to for detail, was not read
> - **Cited in:** —
> - **Agenda:** Q6, Q20
> - **Content policy:** notes only (copyrighted)

## Summary
A Thoughtworks delivery lead describes handing a business-critical platform back to the client after five years of Thoughtworks running it: a UK online train-ticket retailer (12M+ registered users, over 80% of the client's online ticket sales). He argues the job should be called **ownership transfer**, not knowledge transfer, because it moves three things: working code, engineering (build, deploy, hardware, infrastructure) and process (delivery, QA, release management). The core tenet was "learn by doing": there was no separate handover phase; every enhancement story was delivered by a Thoughtworker *pairing* with a client engineer while regular production releases continued. Transfer work was itself written as estimated stories, scoped by an MVP of about 70% of the units, and ran over roughly 10 months to a year. It is a self-reported success story with no independent follow-up, but it is one of the few concrete consultancy exit accounts with numbers.

## Detailed notes
**Post 1, "Ownership transfer of an agile program" (Feb 2014).**
- *Trigger.* The client's board wanted lower capital expenditure and more in-house, co-located IT. Context and infrastructure had to move from a 95-person team in Bangalore to London, shrinking to two-fifths of the original size. The application was business-critical, so the transition had to be invisible to the business.
- *What moves.* Three components: working code; engineering (build and deployment systems, hardware, infrastructure); process (project delivery, QA, release management).
- *Approach.* Transfer was embedded in business-as-usual projects over time rather than run as a separate phase. Principle: learn by doing.
- *Practices.* (1) An MVP of about 70% of the units to transfer. (2) Transfer work written as separate stories with story points, which also made it budgetable. (3) Every enhancement story delivered by a Thoughtworker paired with a client team member, so the client learned the new functionality *and* the ecosystem around it. (4) Business projects not paused. (5) Regular production releases throughout.
- *Timeline and outcome.* Scheduled over 10 months. The client's IT team went from about 150 to about 60 and, per the author, kept serving the business with the same efficiency; commitments to users were kept.
- Presented at Agile India 2013; cites Jim Highsmith on companies re-insourcing critical systems.

**Post 2, "Introduction to agile knowledge transfer" (May 2014).**
- Transfers raise process, engineering and cultural challenges, plus infrastructure changes for large ones. "Knowledge transfer" understates the work; "ownership transfer" fits better.
- Scale: over 150 IT people took part, ramped down to about 60; about 5 billion USD in ticket sales; production on 70+ VMs, 300+ VMs for development and test; two organisations; about a year.
- Practices named: remote pairing, a program MVP and, above all, continuous delivery. Business continuity was the priority.
- The "context-agnostic methodology" is meant for dev-to-support handovers, vendor-to-vendor transfers and distributed teams.

**Caveats.** The posts give slightly different team figures (95 in Bangalore; 150+ overall) and durations (10 months; about a year). Neither states exit criteria, readiness measures or what happened after Thoughtworks left.

## Key quotes
1. "The core tenet for the exercise was "learn by doing"." (Post 1, Aspects of ownership transfer)
2. "We realised that this transfer needed to occur over time and across multiple business-as-usual activities." (Post 1)
3. "delivered by a Thoughtworker pairing with a client team member." (Post 1, Pairing)
4. "Knowledge transfer is but a subset of the scope of activities involved in this exercise." (Post 2)
5. "Throughout the exercise, we continued to make regular releases into production." (Post 1)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision: traditional outsourcing means "knowledge leaves with people" | Consistent: the consultancy needed about a year of paired live work to move ownership back | ✅ consistent |
| New-product design: handover is `HANDOVER.md`, "plus a walkthrough" for startup and SMB | The source treats documents and walkthroughs as insufficient; ownership moved through paired delivery of real stories over months | ⚠️ our handover is much lighter than this practice |

## Relevance to our framework
- **(a) Pattern:** *ownership transfer as ordinary work.* Handover items (code, engineering, process) are tracked as stories in the normal backlog, and each is closed by the client doing a real change with the consultant pairing, not by a session or document. This matches Naur's supervised practice (S-422).
- **(b) Lightest adoption:** in Line B, put a small set of "ownership" work items in the client's tracker before exit: per app, one change led by the client owner; for the factory, one Policy change, one pack update and one incident drill run by the client. Each is a normal item with an accountable human (F-003), so it needs no new component; the three-part split (code, engineering, process) becomes the `HANDOVER.md` sections. Scale it by client size: a founder gets a short paired session, an SMB gets weeks.
- **(c) Values:** serves **9 The client owns it** and **7 Everyone builds** (client people make real changes). Strains **8 Protect human attention** and our margin: pairing costs both sides time. **1 Thin** is kept because no new artefact is needed, only items in the existing queue.
