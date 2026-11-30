# SOP-from-recording tools: Scribe (security page, Smart Blur), Tango (blur help articles), Loom AI workflows

> **Source record**
> - **ID:** S-550
> - **Author / org:** Scribe (Colony Labs, Inc. dba Scribe); Tango; Loom (Atlassian)
> - **Type:** platform documentation and help articles (three vendors, read together)
> - **Date:** Scribe Smart Blur article published 2023-11-22, modified 2026-09-04; Scribe security page undated; Tango help articles undated; Loom "Use AI workflows" undated (2026 page footer)
> - **URL:** https://scribe.com/security · https://scribe.com/library/smart-blur · https://help.tango.ai/en/articles/5971552-how-do-i-protect-pii-and-confidential-information · https://help.tango.ai/en/articles/7225709-how-to-use-secure-blur · https://help.tango.us/en/articles/5971736-how-does-tango-store-blurred-images-if-i-redact-information-in-a-screenshot-do-you-delete-the-original · https://support.atlassian.com/loom/docs/use-ai-workflows/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content of the listed pages read. Not read: Scribe Optimize (the product page found returned "not found"; only marketing snippets seen, not recorded here), Tango's capture-mechanics docs, Loom's privacy docs
> - **Cited in:** —
> - **Agenda:** Q33
> - **Content policy:** notes only (copyrighted)

## Summary
Scribe and Tango are the mass-market form of "watch me do it, write it down": a **browser extension or desktop app records each click and takes a screenshot**, and the tool assembles a step-by-step guide that the author edits and shares. Scribe states its core guide generation **does not use AI** (it is event capture); AI only adds titles, descriptions, full SOP drafts from a prompt, narration and voice transcription, and its AI providers never receive the images. Both tools put privacy **before the screenshot**: Scribe Smart Blur and admin-enforced redaction, Tango Live Blur and Secure Blur blur sensitive fields on the page before capture; later blurs are permanent and the original is deleted. Loom works the other way round: it turns a **narrated** screen recording into an SOP, step guide, PR description, QA steps or a Jira/Linear bug report **from the transcript**, and produces nothing if the video has no speech. It matters to us because these are the tools a client's staff already use, so they are the natural **door** for shadowing input, and their redaction model is the bar our lane should require.

## Detailed notes

### Scribe
- **Generation:** core functionality (automatic step-by-step guides from captured clicks and screenshots) does not use AI. Optional AI features from third-party providers: auto title, workflow description, full SOP built from a prompt (editable before publishing), text-to-speech narration for a "movie view", voice transcription into descriptions. Enterprise customers can opt out of AI features.
- **AI data handling:** providers may not train on customer data; they delete processed data within 30 days; **providers never receive the images** in Scribes; DPAs with each provider.
- **Redaction, three levels:** *admin-enforced* redaction of chosen data categories for every user, which users cannot override; *automatic* redaction a user configures for a sensitive process ("stays out of your guide and off our servers"); *manual* redaction after capture (cannot be unblurred without the right permissions).
- **Smart Blur** (Pro and Enterprise; browser extension only): seven data types can be toggled; the blur is applied **before Scribe takes a screenshot**, so the data never reaches Scribe's servers; "Choose Elements" adds blurs Smart Blur missed, persisting while the element is visible. Scribes made with the **desktop app** need manual redaction.
- **Telemetry:** when signed in, Scribe collects IP, browser, machine and OS type, city-level location and user ID and shares them with subprocessors.
- Hosting in SOC 2 Type II and ISO 27001 data centres; AES-256 at rest, TLS 1.2+ in transit.

### Tango
- **Blur / Batch Blur** after capture: blur an element in one screenshot and Tango detects it in other steps and offers to blur it everywhere.
- **Saving a blur is permanent**; Tango discards the original image and keeps no earlier version. To redo a step, recapture it.
- **Live Blur** (paid): during capture, click elements to blur them before screenshots are taken.
- **Secure Blur** (Enterprise): automatically detects and blurs selected PII types before capture; workspace admins can set it for the whole workspace and per domain, with custom redactions; it **does not apply retroactively** to Tangos created before the setting.
- Tango recommends Live Blur so sensitive data is "never" captured in the first place.

### Loom AI workflows (Atlassian)
- After recording, Loom AI turns the video into a text document **based on the transcript**, with templates: **SOP, step-by-step guide, PR description, QA steps, code docs**; editable in Loom's editor.
- Screenshots from the recording are inserted into the relevant steps automatically (not for trimmed or stitched videos).
- **Create a work item:** a bug report (short description, steps to reproduce, video link) submitted to **Jira or Linear**; Loom fills project, type and priority, all editable before creation.
- Also writes a summary message for Slack, Teams or email.
- **Does not generate** if the video has no speech, if recorded before the AI plan, or on mobile. Regenerated on demand after edits.
- Only on Loom's AI Suite plans.

## Key quotes
1. (Scribe, security page) "Although our core functionality of automatically creating step-by-step guides doesn't use AI, we do offer supporting features powered by third-party AI services."
2. (Scribe, Smart Blur) "Because Smart Blur applies the blur effect before Scribe takes any screenshots, the sensitive data never ends up on our servers"
3. (Tango, How do I protect PII) "Saving a blurred screenshot is permanent and cannot be undone."
4. (Tango, Secure Blur) "Note that Secure Blur does not work retroactively on Tangos that were created before settings were chosen"
5. (Loom, AI workflows) "Loom AI will automatically turn your video into a text document based on the content of your transcript."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Values 2 (doors, not a harness): people keep their own tools | Staff already capture procedures with Scribe, Tango and Loom; Loom already files Jira/Linear items from a recording | ✅ these are doors we can accept input from |
| Onboarding: secret scan and pseudonyms before any model call | Best practice in these tools is redaction before the screenshot is taken; Scribe never sends images to its AI providers | ✅ consistent; recordings need the same "before" rule |

## Relevance to our framework
- **Planes:** intake (a recording becomes a work item), control (draft skill), governance (redaction).
- **What it adds to shadowing (Q33):** (1) the most reliable capture is **deterministic event capture** (click + screenshot per step), not a model watching video; (2) **narration supplies intent**, which screenshots lack (Loom needs speech; UiPath also records audio), so ask the person to talk through the why; (3) **redaction before capture, enforced by an admin, not overridable** is the shipped standard; after-the-fact blur is permanent and must not leave an original behind.
- **What fails:** desktop-app capture lacks pre-capture blur (Scribe); settings are not retroactive (Tango); transcript-only documents miss steps not spoken aloud; guides are a single person's single run, with no merging of variants.
- **(a) Pattern:** step-per-click capture with pre-capture, admin-enforced redaction, plus narration for intent, exported as an editable guide.
- **(b) Lightest adoption:** `core:shadow` accepts a Scribe/Tango guide export or a Loom transcript plus screenshots as its input (no recorder of our own), requires the client to have admin-enforced redaction on in that tool (a check in the lane's onboarding, not a prompt), and turns one or more guides into a draft skill pull request. A Loom bug report already in Jira enters as an ordinary work item.
- **(c) Values:** serves *doors, not a harness*, *everyone builds* (no local setup; the tool is already installed), *seams, not vendors* if the input is "a guide with steps and images" rather than one vendor's format. Strains *safe by structure* if we accept recordings from tools without pre-capture redaction; the lane should refuse those.
