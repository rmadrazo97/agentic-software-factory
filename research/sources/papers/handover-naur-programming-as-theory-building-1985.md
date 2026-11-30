# Programming as Theory Building

> **Source record**
> - **ID:** S-422
> - **Author / org:** Peter Naur (Copenhagen University)
> - **Type:** paper (invited keynote at Euromicro 84, Copenhagen, 1984-08-28; published in *Microprocessing and Microprogramming* 15 (1985) 253–261, North-Holland; reprinted in Naur, *Computing: A Human Activity*, 1992)
> - **Date:** 1985
> - **URL:** https://doi.org/10.1016/0165-6074(85)90032-8 (not opened; read from the scanned journal copy at https://ingenieria-de-software-i.github.io/assets/bibliografia/programming-as-theory-building.pdf, cross-checked with the transcription at https://gist.github.com/onlurking/fc5c81d18cfce9ff81bc968a7f342fb1)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (scanned journal copy with a text layer; the DOI landing page was not opened)
> - **Cited in:** —
> - **Agenda:** Q6, Q20
> - **Content policy:** notes only (copyrighted)

## Summary
Naur argues that programming is primarily the programmers building a *theory* (in Gilbert Ryle's sense) of how the program maps onto a real-world activity, and that code and documentation are secondary products that cannot carry that theory. Two field cases show teams with full documentation and annotated source still misunderstanding or degrading a system, while the people who built it could spot the problems instantly. From this he derives the notions of program **life** (a team holding the theory controls all changes), **death** (that team is dissolved; the program may still run) and **revival** (a new team rebuilds the theory), and he claims that revival from documentation alone is impossible. The only reliable transfer is new programmers working closely with theory holders, doing real work under guidance. It is the foundational text behind Storey's cognitive debt (S-148) and Osmani's comprehension debt (S-014), and the sharpest statement of what a handover can and cannot achieve.

## Detailed notes
**1. Introduction.** Programming here means the whole activity of matching a real-world activity to symbol manipulation, *including* modifications as the world changes. Its main product is the programmers' knowledge; documentation is "auxiliary, secondary".

**2. Two cases.**
- *Case 1, compiler.* Group B extended group A's compiler and contracted for full documentation (annotated program text, much written design discussion) plus personal advice. In several major cases B's proposals ignored facilities that were in the structure *and* discussed at length in the documentation, and used patches that would have destroyed the design's simplicity. A spotted these instantly and proposed fixes inside the existing structure. After about 10 years of maintenance by others without A's guidance, the original structure was still visible but made ineffective by "amorphous additions".
- *Case 2, industrial monitoring system* (~200,000 lines per installation). The producer's installation and fault-finding programmers, who had worked on it full time for years since design, diagnosed faults almost entirely from their own knowledge plus the annotated text and could not imagine useful extra documentation. Operator teams at client sites, despite documentation and guidance, regularly hit problems that came from misunderstanding the documentation and that the producer's people cleared up easily.

**3. Ryle's notion of theory.** Having a theory means being able to do something intelligently *and* to explain, justify, answer queries and argue about it. Intelligent behaviour is not rule-following (rules about rules would regress infinitely).

**4. What the programmer's theory contains** (beyond any documentation): (1) how each part of the program text maps to the real world; (2) why each part is as it is, ultimately resting on the programmer's direct judgment; (3) how to respond constructively to a modification request by seeing its similarity to what the program already does.

**5. Modification.** Changes are expected and their cost matters. Built-in flexibility is costly and cannot anticipate every change. Whether a change fits depends on similarity judgments only a theory holder can make; changes made without the theory decay the structure, even if each works.

**6. Life, death, revival.** The program's state should be described by how far people holding its theory remain in charge. A dead program can keep running and produce useful results; death shows when modification requests can no longer be answered intelligently. For a newcomer, access to text and documents is insufficient; they need close work with theory holders, learning the program's place in the real world and how unusual reactions and modifications are handled. The main educational activity is doing the work under supervision, including discussing the program's relation to, and limits on, the real-world activity. Revival from documentation alone is "strictly impossible"; revival is costly and may yield a different theory that conflicts with the text. Naur even suggests that a fresh team re-solving the problem may be cheaper than revival. Continuous teams also suffer as members are replaced.

**7. Method.** Methods as rule sets cannot be the primary means of theory building; choice of technique should be left to the programmer. Documentation formats are at best aids.

**8. Programmers' status.** Programmers should be treated as responsible, permanent developers and managers of an activity, not interchangeable production workers; education should stress theory building.

## Key quotes
1. "the program text and its documentation has proved insufficient as a carrier of some of the most important design ideas." (§2, Case 1)
2. "The death of a program happens when the programmer team possessing its theory is dissolved." (§6)
3. "Revival of a program is the rebuilding of its theory by a new programmer team." (§6)
4. "program revival, that is reestablishing the theory of a program merely from the documentation, is strictly impossible." (§6)
5. "the new programmer has the opportunity to work in close contact with the programmers who already possess the theory" (§6)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Storey's cognitive debt draws on Naur's "programming as theory building" (S-148) | The theory, not the text, is the essential product, and it lives in people | ✅ confirmed |
| Vision §2 principle 6: "Comprehension artifacts are deliverables" (ADRs, architecture docs, runbooks) | Naur holds that such artefacts are necessary aids but cannot by themselves transfer the theory; transfer needs supervised work with theory holders | ⚠️ differs: artefacts alone do not meet value 9's "understand" test |
| Context design "If we leave": everything is Markdown in the client's repos | Naur would say the Markdown keeps the program *runnable and revivable*, not *alive*; liveness depends on a client team that holds the theory | ⚠️ partial |

## Relevance to our framework
- **(a) Pattern:** judge handover by *who can answer modification requests*, not by which documents exist. A system is "alive" only while a named client team holds its theory and controls its changes; transfer happens by the client doing real changes under the theory holders' guidance (here: the consultant and the record agents left in context and pull requests).
- **(b) Lightest adoption:** add one exit test to the handover checklist: before we leave, a named client owner has *led* (not just merged) a set of real modifications in each app, with us only advising, and can explain the decisions in `context/decisions/` for their area. It reuses the existing queue, lanes and `HANDOVER.md`; no new component. Agent-written changes do not count toward it.
- **(c) Values:** strongly serves **9 The client owns it** and sharpens its test ("would the client still hold *and understand*"): holding is git, understanding is people. Strains **8 Protect human attention**, since supervised practice costs client hours, and **6 Autonomy inside bounds** if autonomous lanes make every change and the client never builds a theory. Warns against "dark factory" framing: a factory running with no client theory holder is, in Naur's terms, a dead program that still produces output.
