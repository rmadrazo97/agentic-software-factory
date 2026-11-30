# Observing employees in the US: New York Civil Rights Law §52-c, Connecticut §31-48d as replaced by Public Act 26-73, California's 2026 workplace-AI laws (SB 947, AB 1331, AB 1883, SB 951), and the NLRB's rescinded electronic-monitoring memo (GC 23-02 / GC 25-05)

> **Source record**
> - **ID:** S-557
> - **Author / org:** New York State Senate (statute text); Joseph J. Lazzarotti, Jackson Lewis (Workplace Privacy Report); Epstein Becker & Green; NLRB (memo index) via search
> - **Type:** articles (statute, law-firm analyses)
> - **Date:** NY §52-c (electronic monitoring) effective 2022 (date not read on the page); Workplace Privacy Report 2026-09; EBG 2026-10-07; GC 25-05 2025-02-14
> - **URL:** https://www.nysenate.gov/legislation/laws/CVR/52-C*2 (+ https://www.workplaceprivacyreport.com/2026/09/articles/monitoring-2/deadline-imminent-for-connecticuts-expanded-electronic-monitoring-law/, https://www.ebglaw.com/insights/publications/four-new-california-laws-reshape-the-rules-for-workplace-ai, https://www.nlrb.gov/news-outreach/news-story/gc-25-05-rescission-of-certain-general-counsel-memoranda)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: NY statute and the two law-firm articles read through a summarising fetcher; the NLRB rescission is from search snippets of the NLRB memo index and law-firm alerts, the memos themselves not read. Connecticut Public Act 26-73 text, the California bill texts, Delaware 19 Del. C. §705 and Maine's new law were **not read**. Not legal advice
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (statute text public, but only short quotes kept; articles copyrighted)

## Summary
US law is a patchwork that mostly asks for **notice**, not proportionality. Federal law (ECPA) generally lets an employer monitor its own systems; a few states require **written notice** before electronic monitoring: **New York** (notice at hiring, employee acknowledgment, posted notice; $500/$1,000/$3,000 penalties), **Connecticut** (rewritten by Public Act 26-73, in force since 1 October 2026: notice must name the types of monitoring and locations, plus a plain-language new-hire statement), and, per secondary sources not checked here, Delaware and Maine. **California** moved further in September 2026: from 1 January 2027 **AB 1883** bars using AI with workplace surveillance tools to **infer emotional states** or collect neural data (with a private right of action), and from 1 July 2027 **SB 947** bars relying **solely** on an automated decision system for discipline or termination, requires human corroboration, and gives employees a description of their data; CCPA automated-decision rules add pre-use notice for significant employment decisions from 1 January 2027. At federal level, the NLRB General Counsel's 2022 memo treating intrusive electronic monitoring as a potential labour-law violation (GC 23-02) was **rescinded** on 14 February 2025 (GC 25-05). For a shadowing feature, US exposure is mainly **notice** plus California's bans on emotion inference and sole-AI discipline.

## Detailed notes

### New York Civil Rights Law §52-c (the second §52-c, electronic monitoring)
- Employers that monitor must give **prior written notice upon hiring** to employees subject to monitoring, **acknowledged** in writing or electronically, and **post** the notice conspicuously.
- Covers monitoring of telephone conversations or transmissions, electronic mail or transmissions, and **internet access or usage**.
- Exception for processes that only manage the type or volume of mail, voicemail or internet usage (e.g. filtering).
- Civil penalties: max **$500** first offence, **$1,000** second, **$3,000** each later; enforced by the Attorney General.

### Connecticut §31-48d as replaced by Public Act 26-73 (Workplace Privacy Report)
- Signed 2026-06-04; effective **2026-10-01**. Definition unchanged: "collection of information on an employer's premises concerning employees' activities or communications" by means other than direct observation; the author notes **AI tools may fall within it** (AI note-takers, chatbots, performance platforms).
- Prior written notice naming the **types** of monitoring and the **specific locations**; posting also at monitored locations (exceptions for airports and security/safety grounds). New hires from 2026-10-01 get a plain-language statement of prohibited activities that may be monitored without notice. Penalties from $500 upward, enforced by the Labor Commissioner.

### California, four laws signed 2026-09-30 (EBG, 2026-10-07)
- **SB 947 "No Robo Bosses Act of 2026"** (effective 2027-07-01): no discipline or termination based **solely** on ADS output; human corroboration when relying primarily on an ADS; written post-use notice; on request "a meaningful, objective description" of the employee's own data; no ADS inference of protected status; $500 per violation. (Its 2025 predecessor SB 7 was vetoed.)
- **AB 1331**: workplace surveillance tools may not monitor bathrooms (and similar), covering video, audio, time-tracking, geolocation and devices with embedded AI.
- **AB 1883**: bars using AI with workplace surveillance tools to **infer employees' emotional states** or to collect **neural data**; non-AI and safety tools still allowed; private right of action.
- **SB 951**: Cal/WARN notices must disclose technology displacement when AI or automation causes a mass layoff.
- **CCPA ADMT rules:** pre-use notice before using automated decision-making technology for significant employment decisions, from 2027-01-01.

### NLRB
- GC 23-02 (2022) "Electronic Monitoring and Algorithmic Management of Employees Interfering with the Exercise of Section 7 Rights" argued that tracking, recording and computer-activity monitoring could chill protected concerted activity. Rescinded **2025-02-14** by Acting GC William Cowen in GC 25-05 (per the NLRB memo index as shown in search results). Law firms read this as lower enforcement risk where there is a legitimate business purpose.

## Key quotes
1. "shall give prior written notice upon hiring to all employees who are subject to electronic monitoring" (NY Civ. Rights Law §52-c)
2. "collection of information on an employer's premises concerning employees' activities or communications" (Conn. §31-48d definition, quoted in Workplace Privacy Report)
3. "shall not rely solely on an ADS when making a disciplinary or termination decision" (SB 947, quoted by EBG)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — (no prior US workplace-monitoring claim) | New for Q33 | — |

## Relevance to our framework
- **Planes:** governance and compliance, people.
- **What it adds:** for US clients the floor is **notice**, and the hard lines are California's: no AI emotion inference with surveillance tools, no sole-AI discipline, and data-description rights. A shadowing feature that only produces a workflow file the worker approved does not discipline anyone and infers nothing about emotions, but any roll-up that a manager could use to judge a person would bring SB 947 and CCPA ADMT notices into play.
- **(a) Pattern:** "notice + no evaluation": tell people plainly what is captured and where; never use captured work data to rate, discipline or infer feelings.
- **(b) Lightest adoption:** the client's existing monitoring notice (NY, CT, others) names the factory's agent sessions; our compliance sheet states that shadowing is opt-in, local to the worker's machine, produces only reviewed files, and feeds no performance, discipline or emotion inference. No new service feature.
- **(c) Values:** *safe by structure* (the evaluation data never exists), *the client owns it* (the employer gives notice in its own handbook), *thin by default* (one sheet line, not a consent system). Building per-person productivity views would strain all three and the onboarding "no named profiling" rule.
