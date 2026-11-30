# Recording how people work: UiPath Task Mining (privacy controls, assisted vs unassisted recording) and asciinema (terminal recording)

> **Source record**
> - **ID:** S-554
> - **Author / org:** UiPath (Task Mining documentation); asciinema project (Marcin Kulik and contributors)
> - **Type:** platform/repository docs + open-source repository
> - **Date:** UiPath pages undated, versions "automation-cloud/latest", "automation-suite/2024.10" and the unversioned assisted-recorder page, read 2026-11-30; asciinema repository read at HEAD on 2026-11-30
> - **URL:** https://docs.uipath.com/task-mining/automation-cloud/latest/user-guide/protection-of-personal-data-and-privacy-of-the-users (+ https://docs.uipath.com/task-mining/docs/capture-a-trace-with-the-recorder-atm, https://docs.uipath.com/task-mining/automation-suite/2024.10/user-guide/faq, https://github.com/asciinema/asciinema)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: UiPath pages read through a summarising fetcher; unassisted-mode admin controls come from search snippets of the UTM recorder pages, not read directly. asciinema README and `src/cli.rs` flag help read directly from a shallow clone
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (UiPath copyrighted; asciinema is GPL-3.0, only paraphrased here)

## Summary
"Task mining" is the established enterprise category for exactly the owner's concept: observe people's desktop work and derive automations from it. UiPath's version records **screenshots, keyboard actions and clicks** per user and clusters them into task maps for automation candidates. Its documentation shows where the industry landed on safeguards: the **customer is the controller** and must inform staff (UiPath "has no technical possibility" to get consent); recording can be **limited to chosen apps**, **paused** (up to an hour at a time); data first sits **on the user's desktop**; **PII is masked** in processing; card and health data are forbidden. The product also moved from **"unassisted"** mode (an administrator starts and stops recording for users, continuously) toward **"assisted"** mode, now simply "Task Mining", where the **worker launches the recorder, ticks a consent box and records one task**, narrating each step; Unassisted Task Mining on Automation Suite is **deprecated**. For terminals, asciinema records a session to a local `.cast` file the user starts; **keyboard input is off by default** and the help text warns that enabling it records passwords too.

## Detailed notes

### UiPath Task Mining: privacy and data protection page (automation-cloud/latest)
- **Roles:** the customer is the controller and handles the relationship with data subjects; UiPath says the data belongs to the customer or users, who decide what is processed and why. Informing data subjects is the customer's job.
- **Captured:** screenshots, keyboard actions, clicks and movements in applications, continuously for each user with the recording app installed, once an administrator enables it.
- **Controls:** admins and users can restrict capture to selected applications; users can pause at any time (each pause capped at **1 hour**) and see which applications and interactions are recorded; users can view and edit data stored locally; encryption in transit and at rest; automatic PII masking during processing; deletion via support; a DPA attached by default.
- **Forbidden data:** credit-card data; health data unless a BAA allows it.
- The admin console can identify one specific user's data (no pseudonymisation is described on this page).

### Assisted recording ("Task Mining", formerly Assisted Task Mining)
- The worker launches the recorder, picks or creates a project, closes irrelevant apps, **ticks a consent checkbox above Start**, records **one task** step by step (a screenshot per click or key event), and adds an **action description** per step by typing or voice. Pause and Stop are under the worker's control. After upload, steps are clustered into a task map and PII masking is applied; the trace is then reviewed in Task Mining.
- FAQ (Automation Suite 2024.10): "Task Mining on Automation Suite is deprecated"; Assisted Task Mining, "now called Task Mining", is the Automation Cloud offering. Captured data initially resides on the user's desktop until uploaded.
- Unassisted mode (from search snippets of UTM pages, not read directly): an Administrator starts, stops or pauses recording users from the Admin Console; users can only pause.

### asciinema (GPL-3.0)
- Records terminal sessions into lightweight `.cast` text files (asciicast v3; zstd-compressed files average 8% of original size), replays in a terminal or web player, can stream live, and can upload to an asciinema server.
- `rec` captures terminal output; **`--capture-input` is opt-in**, and the help text says sensitive input such as passwords will also be recorded when it is on. Environment capture defaults to `SHELL` only. Markers and pause/resume can be added mid-session by key binding. Idle time can be capped at playback without changing the captured timing.

## Key quotes
1. "Informing data subjects is the responsibility of the customer" (UiPath, privacy page)
2. "Ensure you give consent to record your actions by checking the checkbox above the Start button." (UiPath, assisted recorder page)
3. "Task Mining on Automation Suite is deprecated." (UiPath FAQ 2024.10)
4. "Note that sensitive input like passwords will also be recorded when this option is enabled." (asciinema `src/cli.rs`, `--capture-input` help)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — (no prior claim on task mining) | New category for Q33 | — |

## Relevance to our framework
- **Planes:** intake (where automations come from), people and compliance.
- **What it adds:** the closest commercial precedent for "shadowing to build production lines" is task mining, and its own evolution moved from **continuous, admin-started, whole-desktop capture** to **worker-started, single-task, narrated capture with consent and local data first**. Screen and keystroke capture is the heavy end and needs masking, app allow-lists, a DPA and (in the EU) a strong legal case (S-556).
- **(a) Pattern:** "assisted" recording: the expert chooses the task, starts and stops the recording, narrates each step, and the raw capture stays local until reviewed and masked.
- **(b) Lightest adoption:** we do not need screen or keystroke capture at all for software work: the coding agent's own session already holds the tools, steps and decisions (S-552). If a client wants a non-agent workflow captured (a release checklist done by hand in a terminal), the person can record an asciinema `.cast` **without input capture**, strip it themselves and paste the relevant part into a `request` (context: pasted, reviewed text only). No recorder in the factory.
- **(c) Values:** *thin by default* and *borrow proven parts* (reuse the agent transcript; asciinema if needed), *safe by structure* (no keystroke stream exists to leak), *everyone builds* (assisted capture works for non-engineers). A desktop recorder would strain *the client owns it* (vendor-hosted processing) and the employee-monitoring limits in S-556 and S-557.
