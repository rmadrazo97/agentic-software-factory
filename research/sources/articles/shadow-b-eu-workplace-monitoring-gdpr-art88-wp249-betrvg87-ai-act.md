# Observing employees in the EU: GDPR Art. 88, WP29 Opinion 2/2017 on data processing at work (WP249) and DPIA guidelines (WP248), German works-council co-determination (BetrVG §87(1) no. 6, with BAG case law and the ArbG Hamburg ChatGPT order), and the EU AI Act (Art. 5(1)(f), Annex III point 4, Art. 26(7))

> **Source record**
> - **ID:** S-556
> - **Author / org:** EU legislature (GDPR, AI Act); Article 29 Working Party (WP249, WP248 rev.01); German legislature (BetrVG); commentary by GÖRG (Rolf-Alexander Markgraf) and Gleiss Lutz
> - **Type:** articles (statutes, regulator opinions, law-firm commentary)
> - **Date:** GDPR 2016; WP249 adopted 2017-06-08; WP248 adopted 2017-04-04, revised 2017-10-04; BetrVG §87 current text read 2026-11-30; AI Act 2024 (Art. 5 applies since 2025-02-02); GÖRG 2024-03-20; Gleiss Lutz 2024-03-27
> - **URL:** https://gdpr-info.eu/art-88-gdpr/ (+ https://ec.europa.eu/newsroom/article29/items/610169 [WP249 PDF], https://ec.europa.eu/newsroom/article29/items/611236 [WP248 PDF], https://www.gesetze-im-internet.de/betrvg/__87.html, https://www.goerg.de/en/insights/publications/20-03-2024/it-co-determination-updates, https://www.gleisslutz.com/en/node/18131, https://artificialintelligenceact.eu/article/5/, https://artificialintelligenceact.eu/annex/3/, https://artificialintelligenceact.eu/article/26/)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: WP249 and WP248 PDFs read directly (text extracted; executive summary, sections 3, 5.4 and 6 of WP249 and the criteria section of WP248 read closely); BetrVG §87 German text read directly; GDPR and AI Act articles and the two law-firm notes read through a summarising fetcher. BAG decisions themselves not read (commentary only); the ArbG Hamburg order's full text not read; AI Act Art. 3(39) definition of "emotion recognition system" not read here (see S-360). Not legal advice
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (statute texts are public, but only short quotes are kept; commentary copyrighted)

## Summary
In the EU, watching how an employee works is lawful only if it is **necessary, proportionate, transparent and limited to a purpose**, and **consent is almost never a valid basis** because employees cannot refuse freely. WP249 names keystroke and mouse logging and periodic screen capture as **disproportionate**, "very unlikely" to be justified by legitimate interest. WP248 lists "a company systematically monitoring its employees' activities" as a typical case **needing a DPIA** (systematic monitoring + vulnerable data subjects). GDPR Art. 88 lets member states and **collective agreements** set stricter rules, explicitly naming "monitoring systems at the work place". In Germany, the works council must agree before any technical device **objectively suitable** to monitor behaviour or performance is introduced (BetrVG §87(1) no. 6; the BAG needs no intent, and storing data is enough), which in practice covers nearly all software; an ArbG Hamburg order (2024) found no co-determination only because staff used ChatGPT in a browser on private accounts and the employer could see no data. The AI Act **bans emotion inference in the workplace** (since 2 February 2025) and classes AI that monitors or evaluates workers' **performance and behaviour** as **high-risk** (Annex III 4(b), applying from 2 December 2027 per S-360), with a duty to **inform workers and their representatives** before use. The safe space for "shadowing" is therefore narrow: worker-initiated, purpose-bound to producing a workflow artefact, no per-person evaluation, minimal data, and in Germany, a works agreement.

## Detailed notes

### GDPR Art. 88 (processing in the context of employment)
- 88(1): member states may, **by law or by collective agreements**, set more specific rules for employee data, for purposes including recruitment, performance of the contract, management, planning and organisation of work, health and safety, and termination.
- 88(2): those rules must include "suitable and specific measures to safeguard the data subject's human dignity, legitimate interests and fundamental rights", with particular regard to transparency, intra-group transfers and **"monitoring systems at the work place"**. (Recital 155 is the related recital; not read here.)

### WP29 Opinion 2/2017 on data processing at work (WP249)
- **Executive summary:** fundamental principles apply whatever the technology; consent is "highly unlikely" to be a legal basis unless employees can refuse without adverse consequence; contract or legitimate interest only if processing is **strictly necessary** for a legitimate purpose, **proportionate and subsidiary**; employees must get effective information about monitoring.
- **Before deploying any monitoring tool:** a proportionality test (are all data necessary, does it outweigh privacy, how to minimise intrusion), which can form part of a **DPIA**.
- **Data protection by design (Art. 25 GDPR):** choose the most privacy-friendly solution; data minimisation.
- **Monitoring home and remote working (5.4.1):** software logging keystrokes and mouse movements, periodic screenshots, application usage and duration, or webcams is described as **disproportionate**; the employer is very unlikely to have a legitimate-interest basis, "e.g. for recording an employee's keystrokes and mouse movements".
- **Conclusions:** prevention over detection; minimise what is recorded and what is shown to the employer; employees should be able to switch off tracking where justified; involve **a representative sample of employees** in creating and evaluating monitoring rules; give employees possibilities to prevent their data being captured.

### WP29 DPIA guidelines (WP248 rev.01)
- Nine criteria; meeting **two** usually means a DPIA is required. "Systematic monitoring" and "data concerning vulnerable data subjects" (which names **employees**, because of the power imbalance) both apply to workplace monitoring.
- Worked example: "A company systematically monitoring its employees' activities, including the monitoring of the employees' work station, internet activity, etc." → DPIA.

### Germany: BetrVG §87(1) no. 6 and case law
- §87(1): where no statute or collective agreement already rules, the works council **co-determines** inter alia no. 6, "the introduction and use of technical devices designed to monitor the behaviour or performance of employees" (our translation of *Einführung und Anwendung von technischen Einrichtungen, die dazu bestimmt sind, das Verhalten oder die Leistung der Arbeitnehmer zu überwachen*). §87(2): if no agreement, the **conciliation committee** (Einigungsstelle) decides. The list also covers no. 14, mobile work by ICT.
- **BAG standard (per GÖRG, 2024-03-20):** "objectively suitable" to monitor is enough; manual input and mere storage suffice; the employer's intent is irrelevant (BAG 1 ABR 43/12, 2013-12-10). Cited: 1 ABR 7/15 (2016-12-13, social media page), 1 ABN 36/18 (2018-10-23, Excel), 1 ABR 20/21 (2022-03-08, Office 365). Result: nearly any IT system that records user data is in scope. The BVerwG (2023-05-04, 5 P 61/21 and 5 P 2/22) took a narrower view for public-sector staff councils (actual "monitoring pressure" and a certain quantity and quality of data needed); whether labour courts follow is open. Advice: IT framework agreements and sufficient anonymisation.
- **ArbG Hamburg, 2024-01-16, 24 BVGa 1/24 (per Gleiss Lutz, 2024-03-27):** employer allowed and encouraged ChatGPT use via browser and private accounts, with guidelines; no co-determination under no. 1 (tools are work equipment, guidelines concern how work is done) or no. 6 (no access to provider data, no "monitoring pressure"; the browser was already under a group agreement). Commentators warn small factual changes (company accounts, employer access to logs) could flip the result.

### EU AI Act
- **Art. 5(1)(f):** prohibits AI systems "to infer emotions of a natural person in the areas of workplace and education institutions", except for medical or safety reasons; applies since 2025-02-02. (Scope depends on the Act's definition of an emotion recognition system, which this record did not re-read.)
- **Annex III point 4(b):** high-risk includes AI "to allocate tasks based on individual behaviour or personal traits or characteristics or to monitor and evaluate the performance and behaviour of persons in such relationships". Annex III obligations apply from 2027-12-02 after the Digital Omnibus (S-360).
- **Art. 26(7):** before putting a high-risk system into service at the workplace, deployers who are employers shall inform workers' representatives and the affected workers.

## Key quotes
1. "consent is highly unlikely to be a legal basis for data processing at work, unless employees can refuse without adverse consequence" (WP249, executive summary)
2. "the processing involved in such technologies are disproportionate and the employer is very unlikely to have a legal ground under legitimate interest" (WP249, 5.4.1, on keystroke/screen monitoring software)
3. "A company systematically monitoring its employees' activities, including the monitoring of the employees' work station, internet activity, etc." (WP248, DPIA examples)
4. "monitoring systems at the work place" (GDPR Art. 88(2))
5. "to infer emotions of a natural person in the areas of workplace and education institutions" (AI Act Art. 5(1)(f))

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Onboarding history: authors become pseudonyms; reports name teams, never people ("employee profiling") | WP249: minimise what is shown to the employer; WP248: systematic employee monitoring needs a DPIA; BAG: storing behaviour/performance data can trigger co-determination | ✅ supports the rule; pseudonyms reduce but may not remove §87 scope |
| Per-person performance scoring is the one feature that could move the factory into Annex III 4(b) (S-360) | Annex III 4(b) text confirms "monitor and evaluate the performance and behaviour" | ✅ confirmed |
| Compliance: we process client staff data as a processor (compliance design) | Shadowing would add employee activity data; the employer stays controller (cf. UiPath, S-554) | ⚠️ widens the categories the DPA and sheet must name if adopted |

## Relevance to our framework
- **Planes:** governance and compliance, people, telemetry.
- **What it adds:** the legal envelope for Q33. Continuous, employer-run observation of how a named developer works (keystrokes, screens, tool streams, timing) is the high-risk end: DPIA, works-council agreement in Germany, likely disproportionate in the EU, and high-risk under the AI Act if it evaluates people. A **worker-run, task-bound distillation whose only output is a reviewed workflow file** sits at the low end: no new monitoring data reaches the employer, nothing evaluates a person, and the artefact describes work, not the worker.
- **(a) Pattern:** purpose limitation + data minimisation + no evaluation: capture stays with the worker, the only thing shared is the artefact they approve, and nothing infers emotions or scores performance.
- **(b) Lightest adoption:** (1) the `shadow` step runs only in the person's own `factory start` session, started by them; (2) no transcript, timing or tool stream goes to the factory, telemetry or the curator (context invariant 4, telemetry "never read back"); (3) the proposal says what the workflow is, not how fast or well its author worked, and carries no author metric; (4) no sentiment or "frustration" detection anywhere in the factory; (5) the compliance sheet gains one line: "shadowing is opt-in, local and produces only reviewed files"; in Germany, offer a short works-agreement annex template rather than assume the opt-in suffices (the BAG's "objectively suitable" test may still reach the agent tool itself).
- **(c) Values:** *safe by structure* (the data that would make it monitoring never exists centrally), *the client owns it* (the client is controller and signs the works agreement), *thin by default* (no recorder, no store). A design that rolls up shadowing data per person would fail *safe by structure* and break the onboarding "no named profiling" rule.
