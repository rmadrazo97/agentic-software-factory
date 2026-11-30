# On the abandonment and survival of open source projects: An empirical investigation

> **Source record**
> - **ID:** S-426
> - **Author / org:** Guilherme Avelino (Federal University of Piauí), Eleni Constantinou (University of Mons), Marco Tulio Valente (UFMG), Alexander Serebrenik (TU Eindhoven)
> - **Type:** paper (ESEM 2019, 13th ACM/IEEE International Symposium on Empirical Software Engineering and Measurement; DOI 10.1109/ESEM.2019.8870181)
> - **Date:** 2019 (arXiv preprint 2019-06-19)
> - **URL:** https://arxiv.org/abs/1906.08058 (PDF read: https://arxiv.org/pdf/1906.08058)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (arXiv preprint). The truck-factor algorithm paper it builds on (Avelino et al., ICPC 2016, "A novel approach for estimating truck factors") was not read; its 65%-of-133-projects figure is taken from this paper's citation of it
> - **Cited in:** —
> - **Agenda:** Q20, Q6
> - **Content policy:** notes only (copyrighted, © IEEE)

## Summary
The paper measures what happens when the people who hold a codebase's knowledge leave. Using the **truck factor** (TF: the minimum number of developers who would have to leave before a project is in serious trouble), estimated from commit-based *degree of authorship*, it mines 1,932 popular GitHub projects. 57% have TF = 1 and 25% TF = 2. 315 projects (16%) lost all their TF developers (a "TF developers detachment", TFDD, defined as no commit for a year), and only 128 of those (41%) survived, in 86% of cases by attracting a *single* new TF developer. A survey of 33 such new maintainers found they mostly came because they *used* the project themselves (53%), were helped most by friendly, responsive existing maintainers, and were blocked mostly by lack of time and by difficulty getting push access. Even with public code, open licences and easy forking, most abandoned projects did not recover.

## Detailed notes
**Definitions (§II).**
- *Truck factor*, computed with the authors' 2016 algorithm: compute each developer's degree of authorship (DOA) per file (whether they created the file, and their number of changes vs others' changes); TF developers are assumed to be the main authors (highest DOA) of at least 50% of the files, and a file may have several main authors. Chosen for best precision and recall in a comparison of three algorithms, scale, validation by surveying developers of 67 projects, and a public implementation (`aserg-ufmg/truck-factor`).
- A developer has *abandoned* a project if their last commit is at least one year before the repo's latest commit (one year was the threshold least sensitive to error among five tested).
- *TFDD:* all TF developers abandoned. *Surviving* project: returns to Active by attracting at least one new TF developer.

**Quantitative results (RQ1–RQ3).**
- TF distribution: 57% TF = 1, 25% TF = 2, max 26. Consistent with the earlier finding that 65% of 133 popular projects have TF ≤ 2.
- 315 of 1,932 projects (16%) faced a TFDD.
- 128 of 315 (41%) survived their last TFDD; in 86% one new TF developer was responsible. In 52% of surviving projects the new TF developers were existing contributors, in 41% newcomers, in 7% both.

**Survey of 33 new TF developers (RQ4–RQ6).**
- *Awareness:* most knew of the abandonment risk when they started.
- *Motivation:* own usage of the project (53%), contributing back to open source (34%), avoiding discontinuation (16%).
- *Enablers* (Table V): friendly and active owners or members (12 answers, 41%); liking or knowing the project; technical factors such as language, well-known SE principles, pull-based development, continuous integration, clean design, code review; others such as main-repository access and job support. 51% of enablers were social.
- *Barriers* (Table VI): lack of time (most common, 26%), lack of experience, unfriendly maintainers, keeping backward compatibility; and difficulty obtaining push access. 44% of barriers were human or social.
- *Discussion:* TF is not merely theoretical even when code is public: only 41% fully recovered. Taking over requires time, technical and social skills and domain familiarity; peripheral contributions cannot carry maintenance. Projects should either increase the number of TF developers or have alternative backing such as company support; respondents saw TF as a real concern mainly where there is no financial backing. Users who depend on a project are its most likely rescuers.

**Threats noted by the authors:** results depend on TF accuracy (checked: new TF developers worked on a median 41% of files), on the one-year abandonment threshold, on developer aliases and on complete history; over 75% of respondents confirmed (partial) awareness that the project had been abandoned. The sample is popular GitHub projects; the survey suggests TFDDs in financially backed or closed-source software may look very different.

## Key quotes
1. "Truck Factor (TF), i.e., the minimal number of developers that the project depends on for its maintenance" (§I)
2. "We found that 315 projects (16%) were abandoned and 128 of these projects (41%) survived because of new core developers who assumed the project development." (Abstract)
3. "lack of time and the difficulty to obtain push access to the repositories are the main barriers faced by them." (Abstract)
4. "projects cannot rely only on peripheral contributions to survive" (§VI)
5. "Project abandonment is a reality even in large open source projects" (Abstract)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision: the client "can leave us or any vendor" because code and factory definition live in their git | Holding the code is not enough: with public code and open licences, 59% of projects that lost their key maintainers did not recover | ⚠️ ownership of artefacts is necessary, not sufficient |
| Q20 premise: an installed factory may die after the consultant leaves | Strong analogue: a factory whose only TF developer is the consultant has TF = 1 and faces a TFDD on exit | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** measure the truck factor of the *factory definition* (`.factory/`, packs, Policy, `context/`) and of each app, and require it to be at least 2 **client** people before exit. Survival is best predicted by people who *use* the thing and have push access, and by a responsive maintainer during the takeover.
- **(b) Lightest adoption:** a plain-git script in the core pack (like the context staleness script) that computes authorship per path over the last N months, counting the **human who merged or led** a change rather than the commit author, since agent commits would otherwise inflate or hide authorship. It reports TF for `.factory/**` and each app, and the handover checklist requires TF ≥ 2 client people and that they hold merge rights (the paper's "push access" barrier). It runs by hand or in the client's CI; no service component.
- **(c) Values:** serves **9 The client owns it** (ownership measured in people, not files) and **4 Borrow proven parts** (an established metric and open tool). Tension with **6 Autonomy inside bounds**: if agents make most changes, client authorship stays near zero; the measure must count human-led and human-reviewed work, and reviewing alone may overstate understanding (S-014). Caveat: DOA was designed for human commits; it has not been validated on agent-written repos.
