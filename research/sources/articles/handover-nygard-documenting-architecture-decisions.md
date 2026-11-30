# Documenting Architecture Decisions (+ Thoughtworks Technology Radar blip "Lightweight Architecture Decision Records")

> **Source record**
> - **ID:** S-423
> - **Author / org:** Michael Nygard (Cognitect blog); Thoughtworks Technology Radar
> - **Type:** article (blog post) + Radar blip
> - **Date:** 2011-11-15 (post); blip first published 2016-11-07, last updated 2018-05-15
> - **URL:** https://www.cognitect.com/blog/2011/11/15/documenting-architecture-decisions + https://www.thoughtworks.com/radar/techniques/lightweight-architecture-decision-records
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (both)
> - **Cited in:** —
> - **Agenda:** Q6, Q20
> - **Content policy:** notes only. The Nygard post carries a CC0 waiver from Cognitect ("has waived all copyright and related or neighboring rights"), so it could be quoted at length; the Radar blip is copyrighted

## Summary
Nygard proposes the architecture decision record (ADR): a short, numbered text file in the project repository that captures one architecturally significant decision with its context, the decision, its status and its consequences. The problem it solves is a handover problem: a newcomer who doesn't know *why* a decision was made can only accept it blindly (keeping it after its context changed) or reverse it blindly (breaking a requirement it quietly protected). Records are append-only: reversed decisions stay, marked superseded. In his consultancy's projects, six to ten developers rotated through in the first months and all valued the context; ADRs were especially useful for recording long-term intentions clients held. Thoughtworks moved the technique from Trial (2016) to Adopt (2017–2018), recommending source control over wikis so records stay in sync with code.

## Detailed notes
**Nygard post (itself written as an ADR).**
- *Context.* Agile teams make decisions over time, not upfront. "Agile methods are not opposed to documentation, only to valueless documentation." Large documents are never kept current or read; small modular ones are. The motivation behind decisions is the hardest thing to track.
- *The newcomer's dilemma.* Facing an unexplained decision, a new person can blindly accept it (risky if context changed) or blindly change it (risky if it protected, e.g., an untested non-functional requirement).
- *Decision.* Keep records for "architecturally significant" decisions: those affecting structure, non-functional characteristics, dependencies, interfaces or construction techniques. Loosely modelled on Alexandrian patterns; a force may appear in several ADRs.
- *Format.* **Title** (short noun phrase with number); **Context** (forces at play, technological, political, social, project-local, stated value-neutrally); **Decision** (active voice, "We will …"); **Status** (proposed, accepted, later deprecated or superseded with a reference); **Consequences** (all of them, positive, negative and neutral). One or two pages each, in full sentences, as a conversation with a future developer.
- *Storage.* In the project repo, `doc/arch/adr-NNN.md`, lightweight markup; sequential numbers never reused; reversed decisions kept and marked superseded.
- *Experience report.* Used since early August 2011 on a few projects; 6–10 developers rotated through, all appreciated the context. Especially useful for longer-term intentions (clients stabilising now ahead of a planned rearchitecture, so present changes don't make it harder). Objection: version control is less accessible to managers and client stakeholders; answer: private GitHub repos render Markdown like a wiki, and links to master can be shared.
- Credits Philippe Kruchten on the importance of architecture decisions.

**Thoughtworks Radar blip.** Ring history: Trial (Nov 2016, Mar 2017), Adopt (Nov 2017, May 2018); no longer on current editions. Code and tests can replace much documentation, but some design decisions in an evolutionary architecture still need recording with context and consequences. Prefer source control with simple markup over wikis, to keep records in sync with code. The records help future team members understand past decisions and support external oversight. In the Adopt entries the Radar says it sees no reason most projects should not use it.

## Key quotes
1. "Agile methods are not opposed to documentation, only to valueless documentation." (Nygard, Context)
2. "It's better to avoid either blind acceptance or blind reversal." (Nygard, Context)
3. "We will write each ADR as if it is a conversation with a future developer." (Nygard, Decision)
4. "If a decision is reversed, we will keep the old one around, but mark it as superseded." (Nygard, Decision)
5. "storing these details in source control" (Radar blip)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Context design: `context/decisions/NNNN-title.md`, "context, decision, consequences"; appended, never edited, a new one supersedes the old | Matches Nygard's format (plus Status) and his supersede rule | ✅ confirmed (our template drops the Status field; supersession is shown by a new record) |
| Vision: the client ends every engagement understanding their system via ADRs | Nygard reports newcomers valued the context; he does not claim ADRs alone give understanding | ⚠️ weaker claim in source |

## Relevance to our framework
- **(a) Pattern:** the decision record is the cheapest artefact that survives the consultant's exit, because it records the *why* that code and tests cannot show; it directly prevents blind acceptance or reversal by the client's next maintainer (Naur's "justify each part", S-422). Nygard's "longer-term intentions" use is a handover use: write down where the system is meant to go.
- **(b) Lightest adoption:** already adopted (`context/decisions/`, drafted by `core:plan` in the PR that makes the choice). Two light additions: (1) the handover checklist asks the client owner to read and accept the decisions for their area (a merge they make, not us), and (2) a "next intentions" decision before exit, recording planned directions so autonomous lanes don't make them harder. No new kind or field.
- **(c) Values:** serves **9 The client owns it** (plain Markdown in their git), **4 Borrow proven parts** (an established format, not ours) and **1 Thin** (one file per decision). Agent-drafted records risk becoming text nobody reads; the human-merge rule keeps **8 Protect human attention** honest only if records stay one to two pages.
