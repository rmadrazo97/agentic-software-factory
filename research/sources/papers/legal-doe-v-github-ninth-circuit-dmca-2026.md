# Doe v. GitHub, Inc., No. 24-7700 (9th Cir. Sept. 16, 2026) (opinion)

> **Source record**
> - **ID:** S-446
> - **Author / org:** U.S. Court of Appeals for the Ninth Circuit (Judges Sidney R. Thomas and Eric D. Miller, District Judge Stanley Blumenfeld Jr. sitting by designation; opinion by Judge Miller)
> - **Type:** paper (court opinion, published/precedential)
> - **Date:** argued 2026-02-11; filed 2026-09-16
> - **URL:** https://www.eff.org/files/2026/09/16/doe_v_github.pdf (mirror of the slip opinion, DktEntry 126.1; also https://www.courthousenews.com/wp-content/uploads/2026/09/doe-vs-github-ninth-circuit.pdf)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full 18-page opinion read (PDF text). 🟡 Later history is unknown: the Ninth Circuit docket (Justia) returned 403, and searches found no report of a rehearing petition or of district-court activity on the remaining contract claims after 2026-09-16.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes plus short quotes (US court opinion, a government work in the public domain in the US)

## Summary
This is the first US appellate ruling in the putative Copilot class action (N.D. Cal. No. 4:22-cv-06823-JST). By the time of the appeal, only three claims were left: one under DMCA §1202(b) (removing copyright management information, CMI, such as licence and author notices) and two for breach of contract (open-source licence terms), which the district court had let proceed. The Ninth Circuit unanimously affirmed dismissal of the DMCA claim. It found the plaintiffs had standing (a plausible "substantial risk" that Copilot emits their code without attribution), but held that a model which generates new code does not "remove or alter" CMI from an existing copy. The court rejected a strict "identicality" rule (near-identical copies with stripped notices can still support a §1202(b) claim), declined to reach the "input" (training) theory as forfeited, and expressly took no view on ordinary copyright infringement. The practical result for users of coding agents: the threat of DMCA statutory damages per output is much reduced, but **infringement and licence-breach exposure for substantially similar output remains open**, and the licence contract claims are still pending.

## Detailed notes
- **Background (§I):** open-source licences commonly require attribution (licence copy, author name, copyright notice). Plaintiffs alleged Copilot sometimes emits "essentially verbatim" copies of their code without that information. After two rounds of dismissal and amendment the complaint was "whittled down" to one DMCA claim and two contract claims. The district court dismissed the DMCA claim with prejudice on an "identicality" reasoning, denied dismissal of the contract claims ("which remain pending"), and certified the DMCA question for interlocutory appeal under 28 U.S.C. §1292(b).
- **Two theories (§II):** "input" (CMI stripped when code was used for training) and "output" (memorised code emitted without CMI). The input theory was forfeited: plaintiffs' counsel had said copying into training "Perhaps it doesn't" violate attribution terms, and the district court had found the complaint "is not about training".
- **Standing (§III):** plausible substantial risk of injury, supported by research that LLMs sometimes emit memorised training data, by examples of verbatim reproduction of the named plaintiffs' code, and by the fact that GitHub offers a duplicate-detection filter blocking suggestions matching public code of **150 characters or more**, which the court reads as "some evidence" Copilot can emit identical copies.
- **Merits (§IV):** "remove" and "alter" imply acting on CMI attached to an existing copy; creating a new work without CMI is not removal (citing Falkner; also the Fifth Circuit's Kipp Flores decision of Aug. 2026). CMI is information conveyed with *copies*, not with derivative works. "Identicality" is a gloss, not an element: near-identical copies minus CMI can support an inference of removal (Friedman v. Live Nation; minor cosmetic changes do not protect a copier). But the complaint describes a model that learns patterns and generates code, unlike a search engine that retrieves stored copies; had Copilot worked like a search engine returning identical code without CMI, plaintiffs "might have a stronger claim".
- **Policy point:** if mere similarity without attribution were a DMCA violation, DMCA statutory damages (up to $25,000 per violation) would overtake ordinary copyright statutory damages (capped at $30,000 per work). The court expresses "no view" on whether the similarity would support a copyright infringement claim.
- **Disposition:** affirmed. Amici included EFF and Public Knowledge, the Authors Guild and publishers, CCIA and Chamber of Progress, Authors Alliance, IP law professors, and ACT The App Association.

## Key quotes
- "One who creates a new work and fails to include CMI cannot be said to have 'removed' or 'altered' anything." (§IV)
- "We express no view on whether that similarity would allow plaintiffs to assert a claim for copyright infringement." (§IV)
- "We decline plaintiffs' invitation to transform run-of-the-mill copyright-infringement claims into DMCA claims." (§IV)
- The district court "denied a motion to dismiss the contract claims, which remain pending." (§I)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-357: code referencing / duplicate detection matches near-verbatim public code; it is "a backstop, not proof of clean provenance" | The court cites the 150-character duplicate-detection filter as evidence that verbatim emission happens; nothing in the ruling makes non-verbatim but similar output safe from infringement claims | ✅ consistent; the ruling narrows DMCA, not infringement |
| S-359 (b): copyright in agent output rests on human-authored parts | Not addressed; this case is about third-party code in output, not authorship of output | — (different question) |

## Relevance to our framework
- **(a) Pattern:** treat **verbatim or near-verbatim reproduction** as the residual legal risk of agent-written code: it is where both the surviving licence-breach theory and any infringement claim bite, and it is exactly what snippet scanners and duplicate filters detect. Generated, non-matching code is the lower-risk case after this ruling (US, Ninth Circuit only).
- **(b) Lightest adoption:** one CI check per delivered PR: a snippet/licence scan (S-447) that fails on a match with a copyleft licence and annotates any other match with its licence and attribution, plus keeping provider duplicate filters or code referencing on where available (S-357, S-358). Record the scan result in the PR so the client receives proof with the code. No new factory component: it is a scanner in the client's own CI.
- **(c) Values:** serves *safe by structure* (a fixed scan gate, not a model's promise not to copy) and *the client owns it* (scan results live in their repo). It also bounds what we should promise: process (scan clean, attribution kept), not "the code cannot infringe". The case is still live on the contract claims, so re-check status before relying on it. Research, not legal advice.
