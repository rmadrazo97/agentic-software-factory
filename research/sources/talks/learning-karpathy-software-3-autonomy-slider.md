# Software Is Changing (Again) / "Software in the era of AI" (Andrej Karpathy, YC AI Startup School): the autonomy slider and the generation–verification loop

> **Source record**
> - **ID:** S-140
> - **Author / org:** Andrej Karpathy (talk); transcript compiled into the speaker notes of a public slide deck by Shawn "swyx" Wang (Latent Space), credited there to donnamagi.com
> - **Type:** talk
> - **Date:** June 2025 (the notes deck dates the talk June 16; the Latent Space write-up is dated June 17, 2025)
> - **URL:** talk video on YouTube (not fetched; YouTube is blocked from our environment). Used: transcript in the speaker notes of https://docs.google.com/presentation/d/1sZqMAoIJDxz79cbC5ap5v9jknYH4Aa9cFFaWL8Rids4/ (plain-text export) + write-up https://www.latent.space/p/s3
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: the talk itself was not watched; the transcript is a third-party transcription with obvious speech-to-text errors (e.g. "chat.gt" for ChatGPT), and slide images were not inspected. Wording in quotes below is as it appears in that transcript.
> - **Cited in:** —
> - **Agenda:** Q22
> - **Content policy:** notes only (copyrighted)

## Summary
Karpathy's keynote argues that LLM products should be **partial-autonomy** products ("Iron Man suits", not "Iron Man robots"), with an explicit **autonomy slider** that lets the user choose how much the AI does for a given task, and that builders should plan to **move the slider toward more autonomy over time**. The concrete criteria he gives are about the human–AI **generation–verification loop**: make verification fast (a purpose-built GUI showing diffs, accept/reject keys) and keep the AI "on a leash" by working in **small incremental chunks** that a human can actually verify, because a 1,000-line diff appearing instantly does not help when the human is still accountable for bugs and security. It is a talk about product design rather than about merge gating, so its criteria are qualitative, but it is the origin of the "autonomy slider" framing used in many practitioner discussions.

## Detailed notes
*(Section labels follow the deck's structure; no timestamps are available in the transcript.)*

**Partial-autonomy apps (Cursor as the example).** Instead of copy-pasting into a chat window, dedicated apps: (1) manage context, (2) orchestrate several LLM calls (embedding, chat, apply-diff models), (3) provide an **application-specific GUI** so the human can audit faster (red/green diffs, accept/reject keystrokes instead of reading text), and (4) offer an **autonomy slider**. In Cursor: tab completion (human mostly in charge) → Cmd+K (change a selected chunk) → Cmd+L (change a file) → Cmd+I (agent mode across the repo). Perplexity's equivalent: search → research → deep research. Slide also mentions Tesla Autopilot levels.

**Generation–verification loop.** The AI generates, the human verifies; the goal is to make this loop spin as fast as possible. Two levers:
- *Speed up verification:* GUIs and visual representations, because reading text is effortful and seeing is fast.
- *Keep the AI on a leash:* overactive agents produce changes too large to verify. He says getting a 1,000-line diff is not useful because he remains responsible for making sure it introduces no bugs or security issues, however fast it was generated. His own practice: small incremental chunks, verify each, iterate quickly. More precise prompts increase the probability that verification succeeds on the first pass; failed verification leads to spinning.

**Keeping agents on the leash via auditable intermediate artifacts.** Education example: separate an app that helps a teacher create a course from an app that serves the course to students, so there is an **intermediate artifact (the course) that can be audited** for quality and consistency, and the AI is constrained to a syllabus and progression instead of "getting lost in the woods".

**Demo vs. product gap.** He recalls a zero-intervention Waymo ride in 2014 and how long full autonomy still took; full autonomy remains hard and needs careful incremental changes and robust verification loops. (The write-up summarizes this as "Demo is works.any(), product is works.all()".)

**Iron Man suit.** The suit is both augmentation and agent. At this stage, build "suits" (partial autonomy, fast generation–verification) rather than flashy autonomous demos, but design products so the slider can be moved toward autonomy as capability improves. Closing: over the next decade "we're going to take the slider from left to right."

## Key quotes
1. "it's not useful to me to get the diff of 1,000 lines of code into my repo." (Verification / keeping AI on a leash)
2. "I always go with small incremental chunks." (same section)
3. "there should be an autonomy slider in your product, and you should be thinking about how you can slide that autonomy slider, and make your product sort of more autonomous over time." (Iron Man suit section)
4. "it's less Iron Man robots, and more Iron Man suits that you want to build." (Iron Man suit section)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: humans are the scarce resource; batch and size work to their capacity | Consistent: the human verifier is the bottleneck, so work should come in small, quickly verifiable chunks | ✅ consistent |

## Relevance to our framework
- **(a) Deciding human vs. auto:** model the factory's review levels as an explicit **autonomy slider per client and per change category** (e.g. suggest → open PR for full review → PR with light review → auto-merge after veto window → auto-merge), rather than a binary human/no-human switch.
- **(b) Learning criteria:** the slider should move right only as evidence accumulates; Karpathy gives the direction but no metrics, so pair this framing with the measured ramps in S-136 (per-source track record) and S-139 (agreement with a principal reviewer).
- **(c) Sustainable review:** cap change size so human verification stays fast (small incremental PRs), invest in a **review UI that shows the diff, risk and evidence at a glance**, and prefer **auditable intermediate artifacts** (specs, plans) that a human approves once so the code that follows needs less review.
