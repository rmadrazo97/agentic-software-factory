# Task mining recorders: UiPath Task Mining and Microsoft Power Automate task mining (process mining capability)

> **Source record**
> - **ID:** S-548
> - **Author / org:** UiPath (Task Mining user guide, Automation Cloud, latest); Microsoft (Power Automate documentation, MicrosoftDocs/power-automate-docs)
> - **Type:** platform documentation (two vendors, read together)
> - **Date:** UiPath pages undated (latest version as of retrieval); Microsoft: task mining overview 2025-12-04, "Protect your data" and "Security and privacy" 2023-07-18, others undated in front matter
> - **URL:** UiPath: https://docs.uipath.com/task-mining/automation-cloud/latest/user-guide/about-task-mining · …/merge-traces · …/standard-operating-procedure-docx · …/recorder-settings · …/protection-of-personal-data-and-privacy-of-the-users · …/information-about-the-collected-data. Microsoft: https://learn.microsoft.com/power-automate/task-mining-overview · …/process-advisor-processes · …/process-advisor-analyze · …/process-advisor-automation · …/process-advisor-protect · …/process-advisor-security · …/task-mining-tutorial (read from the MicrosoftDocs GitHub repository)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content of the listed pages read. Not read: UiPath "Capturing with the recorder", "Build trace" and "Best practices" (the URLs returned the introduction page), and UiPath's Unassisted Task Mining docs
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only for UiPath (copyrighted); Microsoft docs are CC BY 4.0, notes only here

## Summary
The two biggest automation vendors both ship a **desktop recorder** that captures a person's clicks, keystrokes and screenshots while they do a task, then **groups actions into steps**, **merges several recordings** into one map with variants and decision points, and exports **documents and automation skeletons** (UiPath: a process definition document, an SOP in Word, and a Studio XAML skeleton; Microsoft: a process map, per-app time analytics and draft flows with connector suggestions). The most telling detail is UiPath's current positioning: Task Mining is built around a **known task** chosen by an analyst, it does **not** discover unknown tasks across the organisation, and it does **not** replace the review of an analyst or subject-matter expert. Privacy is handled by app allowlists, pause, server-side PII masking (UiPath) or manual deletion of screenshots and steps (Microsoft), and consent is pushed to the customer. It matters to us because this is the mature, shipped form of shadowing, and its boundaries (known task, human review, AI only for clustering) are evidence of what works in production.

## Detailed notes

### UiPath Task Mining (Automation Cloud, latest)
- **Scope (Introduction):** formerly "Assisted Task Mining". It records variations of a known task, uses AI to cluster and merge traces, and surfaces task graphs, variants, step statistics and time per action. Analysts and SMEs use the evidence to pick automation candidates.
- **Does not:** discover unknown tasks across the organisation; produce root-cause findings or a ranked list of automation recommendations; replace the review of a business analyst or SME; analyse system event logs (that is Process Mining).
- **How the AI is used:** clusters screenshots of the same application and screen across traces, merges matching steps, and creates decision points where actions differ. It does not rank findings; choosing a candidate and submitting it to Automation Hub is manual.
- **Expected workflow:** define the known task → collect comparable traces from one or more users → merge or compare → SME reviews the merged trace → quantify (time saved, frequency, complexity) → submit to Automation Hub.
- **Merge traces:** *Auto merge* up to 10 traces at once (screenshots grouped into clusters to build the task map); a trace with manually added steps or decisions can no longer be auto-merged. *Guided merge* walks two traces step by step (append, merge actions, skip). *Compare* shows traces side by side. Merging a trace that has audio capture drops the decoded step summaries and the audio.
- **Recorder:** audio capture on by default (the user narrates while recording); hotkeys to pause/resume (F10), stop (F9), and focus the panel (F8, which also pauses).
- **Exports:** process definition document (.docx), standard operating procedure (.docx) from tenant or project templates with placeholders for title, author, action counts, execution time, application count, diagram and a per-action table (number, title, description, image); UiPath Studio XAML skeleton; Automation Hub; raw data export.
- **Privacy page:** the recorder captures screenshots, keyboard actions, clicks and movements for applications, when enabled by a platform administrator. The same page still says Task Mining needs **continuous** recording to learn temporal relations (wording from the older unassisted product; it conflicts with the known-task framing). Users can pause at any time (each pause at most 1 hour, unlimited pauses) and see the list of recorded applications. Admins and users can limit capture to chosen applications. Data is encrypted in transit and at rest. A DPA is attached by default because screens will contain personal data; card data is forbidden; health data only with a BAA. **The customer is the controller** and must notify employees; UiPath has no technical way to identify or take consent from them. Customers can request deletion or extraction. UiPath uses the data to produce results and to check its ML is working.
- **Collected data page:** a recording is cached locally, archived and uploaded to encrypted Azure blob storage, then the local cache is deleted. **PII masking uses Azure AI PII detection and runs on the server, not the desktop client** (names, emails, phones, addresses, URLs, IPs, dates, bank and card numbers, national IDs and more).

### Microsoft Power Automate: task mining in the process mining capability (formerly Process Advisor)
- **Overview:** capture steps of tasks performed on users' desktops, alone or with colleagues; analyse to find mistakes, inefficiencies and automatable tasks.
- **Recording:** a process is created in the portal; the Power Automate desktop recorder records actions with live descriptions. While recording a user can delete an action, pause, resume or reset. Tips: be methodical; wait for the red focus box; delete mistaken steps.
- **Preparation:** actions are "very detailed and specific" and must be **grouped into activities** to make a process map; the product now auto-groups similar actions; the user edits activity boundaries and names, ideally reusing shared activity names so maps from different people line up. At least two activities are needed. "Remove sensitive information before analysis."
- **Analysis:** recordings move through statuses (in progress, failed, not analysed, ready to analyse, analysed); only "ready" recordings enter the process map. Outputs: process map with variants by frequency, activity time, throughput time, and an **application report** showing which apps are used and which **connectors** could automate them (desktop flows where none exists). The tutorial's report also shows **average time per recording author by name**.
- **Automate activities:** detects actions in apps that have Power Automate actions (e.g. Outlook, Excel) and generates a **draft flow** with connector recommendations for the user to modify.
- **Privacy:** access via Dataverse roles (environment makers create and share; admins see all processes; contributors upload their own recordings; co-owners edit others'). Users can delete sensitive steps, edit input data, pause recording, rename steps, and **delete screenshots** after import. No automatic masking is described on these pages.

## Key quotes
1. (UiPath, Introduction) "Task Mining is built around a known task: one that a Business Analyst or Process Subject Matter Expert (SME) has already identified as worth investigating."
2. (UiPath, Introduction, "does not" list) "Replacing the review of a Business Analyst or SME"
3. (UiPath, Protection of personal data) "Informing data subjects is the responsibility of the customer as UiPath has no technical possibility of identifying or taking consent from data subjects."
4. (UiPath, Information about the collected data) "PII masking is done on server side and not by the desktop client."
5. (Microsoft, Prepare processes and recordings) "Ensure that any sensitive information is removed from the recording before analysis."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Onboarding: authors become pseudonyms before any model call; no named mode | Microsoft's sample analytics show time per recording author by name; UiPath lets admins identify data from one user | ⚠️ incumbents allow per-person views; our pseudonym rule is stricter |
| Onboarding: a fixed secret scan runs before any model call | UiPath masks PII on the server after upload, not on the device | ⚠️ weaker than ours; our rule should be "before it leaves the device" for recordings |
| Context design: agents draft by pull request, owners certify by merging | UiPath: SME reviews the merged trace before anything is submitted | ✅ same shape |

## Relevance to our framework
- **Planes:** intake (recordings as a work-item source), control (skills from merged traces), governance (consent, redaction, access).
- **What it adds to shadowing (Q33):** production evidence that the workable unit is a **named, known task recorded on purpose** (start/stop, several takes, several people), not passive all-day capture; that the AI does **clustering, merging and drafting**, while an expert decides; and that the output is a **document plus an automation skeleton**, which maps to our skill plus lane.
- **What fails or is weak:** auto-merge breaks once people edit traces; actions are too fine-grained until grouped; privacy is mostly manual (Microsoft) or server-side (UiPath); consent is left to the customer; per-person timing invites surveillance use.
- **(a) Pattern:** known task → several recorded traces → merge into one map with decision points → SME review → export SOP and skeleton.
- **(b) Lightest adoption:** do not build a recorder. Accept a trace export from a tool the client already has (UiPath, Power Automate, Scribe, Tango) or a plain screen recording plus action log as the **input of a work item**; `core:shadow` merges the takes into a draft skill and opens a pull request that the task owner certifies. Requester and recorded people appear as pseudonyms, as in onboarding.
- **(c) Values:** serves *doors, not a harness* (use the client's recorder), *borrow proven parts*, *the client owns it* (traces and skills in their repo). Strains *safe by structure* if redaction happens only after upload; our rule should require redaction before any model call.
