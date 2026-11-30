# Bonterms Professional Services Agreement (Version 1.2)

> **Source record**
> - **ID:** S-443
> - **Author / org:** Bonterms, Inc. (standard drafted by the Bonterms committee of lawyers)
> - **Type:** platform/repository (published standard contract)
> - **Date:** Version 1.2, © 2023 (download-center page dated 2026-11-20 at retrieval)
> - **URL:** https://bonterms.com/standard/professional-services-agreement-v1.2 (+ https://bonterms.com/download-center/professional-services-agreement)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full standard terms read from the web page text. The Cover Page, Playbook and SOW examples linked from the download centre were **not** read. Bonterms' separate "AI Standard Clauses" could not be found on bonterms.com (404); they are written for cloud services, not professional services.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes plus short quotes. The standard is licensed CC BY 4.0 ("Bonterms Professional Services Agreement (PSA) (Version 1.2) © 2023 Bonterms, Inc. Free to use under CC BY 4.0"), so quoting more would be allowed; we keep to notes for consistency.

## Summary
Bonterms publishes a free, committee-drafted standard contract for professional services. Parties sign a short Cover Page (Key Terms, SOWs) that incorporates the standard text by reference. Three parts matter for agent-written code. First, it is the only mainstream services standard we found with an explicit **open-source clause**: the provider must list every open-source item with full licence and copyright attribution, and by default must **not** include any copyleft-licensed code in a deliverable unless the SOW allows it. Second, the Cover Page chooses between **assigned** deliverables (customer owns them, work-made-for-hire where possible) and **licensed** deliverables, and the provider's pre-existing "Reserved Materials" are only licensed, never assigned. Third, the provider gives a **flat non-infringement warranty** and an uncapped IP indemnity for deliverables. Nothing in the text mentions AI, so a consultancy using coding agents carries the whole IP risk of agent output under its default terms.

## Detailed notes
**Structure**
- Cover Page + standard terms + SOWs + Change Orders form the agreement. Cover Page (Additional Terms, then Attachments) wins over the standard; a SOW can only override a section it names.
- Definitions cover "Open Source" (examples: Apache, BSD, Eclipse, GPL, LGPL, MIT, Mozilla) and "Copyleft License" (any licence that requires code, modifications or code combined/linked with it to be released in source form under the same licence; examples GPL, LGPL, Affero, CPL, Eclipse, Mozilla).

**Creation of deliverables (§5)**
- Provider creates deliverables itself, using only approved subcontractors and listed Third-Party Materials.
- Third-Party Materials are allowed only if identified "in reasonable detail" in the SOW and the provider has, at its own cost, the rights to license them to the customer.
- Open source (§5, "Open Source"): (a) **list** each item, including code embedded in it, with complete licence and copyright attribution; (b) **no copyleft** in any deliverable unless a SOW says otherwise; (c) the open-source licence, not the PSA licence, governs the customer's use of that code.
- Subcontractors need prior customer approval; provider stays liable and must flow down terms, including the IP assignment.

**Rights in deliverables (§6)**
- Key Term "Rights in Deliverables" chooses Licensed or Assigned per Cover Page, overridable per deliverable in a SOW.
- Licensed: broad, perpetual, irrevocable, transferable, sublicensable licence including the right to modify and create derivative works.
- Assigned: customer owns them; present assignment of all IP rights; work-made-for-hire "to the fullest extent permitted by law"; third-party and Reserved Materials inside an assigned deliverable are licensed, not assigned; Reserved Materials must be named in the SOW; moral rights waived; further assurances and power of attorney.

**Warranties (§7)**
- Performance warranty: timely, professional and workmanlike, at least industry standard, conforming to the Specifications. Remedy: fix within 30 days of a report, else terminate the SOW and refund; customer must report within 30 days of delivery. Exclusive remedy for that warranty.
- IP warranties: provider has all rights needed to assign and license; services and deliverables will not infringe third-party IP, will not include third-party confidential information and will carry no encumbrances; no third-party clearances or fees needed.
- No harmful code; general disclaimer of implied warranties otherwise.

**Customer materials and systems (§8)**
- Provider may use customer materials only to deliver the services; access to customer systems only as authorised in writing and per customer policies; provider must have adequate security and give audit reports on request.

**Liability (§12)**
- General Cap default: fees paid or payable in the 12 months before the first incident. Mutual waiver of consequential damages, lost profits and similar.
- Uncapped Claims by default: indemnity obligations, provider's breach of §8 (customer materials, systems, facilities), either party's confidentiality breach, injury or property damage from negligence, and anything that cannot be limited by law.

**Indemnity (§13)**
- Provider defends against third-party claims that the services or any deliverable infringe IP, and claims from a breach of §8. Customer defends against claims that customer materials infringe.
- Provider may procure rights, replace or modify, or terminate and refund. Exclusions: customer materials, customer modifications, and combinations with items the provider did not supply.

**Insurance (§17.9)**
- If the Cover Page sets no requirements, the provider must carry insurance "common practice for similar service providers", including liability for provision of services and cybersecurity.

## Key quotes
- §5, Open Source, "No Copyleft": "in no event will Provider incorporate into or include with any Deliverable any Open Source licensed under a Copyleft License."
- §5, Open Source, "List": "Provider will list each individual item of Open Source (including any other code incorporated in such code) and include complete related license and copyright attribution information."
- §7, Intellectual Property Rights, "Non-Infringement": "Neither the Services nor Deliverables, nor any element thereof, will (i) infringe the Intellectual Property Rights of any third party".
- §12, Liability Definitions: "General Cap" means amounts paid or payable "in the 12 months immediately preceding the first incident giving rise to liability."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/security Compliance: the contract should carry "no copyright warranty for AI-written parts" and a liability cap [S-359, S-362] | The Bonterms default has a 12-month-fees cap, but IP infringement indemnity is **uncapped** and the non-infringement warranty is flat. It says nothing about copyrightability or AI | ⚠️ the cap exists, but a standard PSA gives the opposite of our intended IP position; we need Additional Terms on the Cover Page |
| S-357 (c): "any match with a copyleft licence is removed or attributed" | §5 Open Source: list all open source with attribution; no copyleft unless the SOW allows it | ✅ consistent, and the standard makes it a contractual duty |
| S-362 (b): "Liability capped at fees paid, no consequential damages" | 12-month-fees cap and consequential-damages waiver, but with uncapped IP indemnity, confidentiality and customer-systems carve-outs | ⚠️ partly: the carve-outs are exactly where agent risk sits |

## Relevance to our framework
- **(a) Pattern:** a deliverable-level **open-source inventory plus a default "no copyleft" rule**, written into a widely used standard contract. It turns licence hygiene from good practice into a contractual promise that a scan can prove.
- **(b) Lightest adoption:** use a published standard (Bonterms or Common Paper, S-444) as the consulting contract instead of drafting our own, and add two Cover Page Additional Terms: (1) an AI-output carve-out narrowing the flat non-infringement warranty to "no knowing copying, licence scan run and clean on each delivered PR"; (2) the IP indemnity for agent-written code capped (e.g. a super-cap) rather than uncapped. The factory supplies the evidence the open-source clause needs: an SPDX/CycloneDX SBOM and a snippet/licence scan per release (S-447), attached to the deliverable. Choose "Assigned" deliverables so the client owns the code (value 9), and name our reusable factory skills and templates as Reserved Materials, licensed, not assigned.
- **(c) Values:** serves *the client owns it* (assignment, open-source list, SBOM in their repo) and *borrow proven parts* (a CC BY standard instead of a bespoke contract). It strains *thin by default* only if we hand-draft many Additional Terms; keep them to the two above, reviewed by counsel. This is research, not legal advice.
