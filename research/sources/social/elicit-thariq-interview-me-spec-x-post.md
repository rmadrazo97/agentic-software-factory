# Thariq on X: "my favorite way to use Claude Code to build large features is spec based" (interview-me prompt)

> **Source record**
> - **ID:** S-183
> - **Author / org:** Thariq Shihipar (@trq212). His X bio at retrieval reads "at your service @openai, formerly Claude Code @anthropicai"
> - **Type:** social post (X)
> - **Date:** 2025-12-28
> - **URL:** https://x.com/trq212/status/2005315275026260309 (read via https://api.fxtwitter.com/trq212/status/2005315275026260309; attached image https://pbs.twimg.com/media/G9ROmpcWgAIcamR.jpg inspected)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (post text and the attached prompt image; the 308 replies were not read)
> - **Cited in:** —
> - **Agenda:** Q1
> - **Content policy:** notes only (copyrighted); the short post and prompt are quoted within the 5-quote limit

## Summary
A short, very widely shared post (about 2.3 million views, 8.1k likes and 14.5k bookmarks at retrieval) describing a two-session spec workflow for **large** features in Claude Code: start from a minimal spec or prompt, have Claude **interview you** with its built-in AskUserQuestion tool, have it write the spec to a file, then **start a new session** to execute the spec. The attached image gives the exact interview prompt: read `SPEC.md`, interview "in detail" about anything (technical implementation, UI and UX, concerns, tradeoffs), avoid obvious questions, keep going until complete, then write the spec back to the file. Web search shows many derivative "interview me" commands and skills built on it (not read for this record); the VGV post in S-184 reuses the prompt almost verbatim.

## Detailed notes
- **Scope:** explicitly for "large features"; it does not say what to do for small ones.
- **Step 1:** a minimal spec or prompt (in the image, an `@SPEC.md` file).
- **Step 2 (the interview):** prompt in the image, paraphrased: read the spec file; interview me in detail with the AskUserQuestion tool about literally anything (technical implementation, UI & UX, concerns, tradeoffs, etc.); make sure the questions are not obvious; be very in-depth and keep interviewing until it's complete; then write the spec to the file.
- **Step 3:** open a **new session** and execute the spec, so execution starts with clean context that holds the resolved decisions rather than the interview transcript.
- AskUserQuestion is Claude Code's structured, multiple-choice question tool (the question format is described in S-184).

## Key quotes
1. "my favorite way to use Claude Code to build large features is spec based" (post text)
2. "start with a minimal spec or prompt and ask Claude to interview you using the AskUserQuestionTool" (post text)
3. "then make a new session to execute the spec" (post text)
4. "make sure the questions are not obvious" (attached prompt image)
5. "continue interviewing me continually until it's complete, then write the spec to the file" (attached prompt image)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| (none yet for Q1) | — | — |

## Relevance to our framework
- **(a) Classifying requests:** the trigger is size: "large features". It gives us the top class, not the boundaries.
- **(b) How much to ask:** for the large class the rule is "until it's complete", with a quality filter ("not obvious"). Our medium class would need an explicit cap, which this post does not give.
- **(c) Spec format and approval:** the spec file is both the input and the output of the interview (the agent rewrites `SPEC.md`), so the human's answers become a versioned artifact. The session split is a useful pattern: approval happens between the interview session and the execution session, and execution reads only the approved file.
- **(d) Skills and markdown:** the entire technique is a two-sentence prompt plus a built-in tool, trivially packaged as an `/interview` skill that reads and writes one markdown file. In our factory the "interview" step should use the harness's structured-question tool (or its chat equivalent for clients in Slack/Teams) so answers are multiple-choice and quick to give.
