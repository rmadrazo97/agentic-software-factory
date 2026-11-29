# Boris Cherny on self-verification loops (X post)

> **Source record**
> - **ID:** S-032
> - **Author / org:** Boris Cherny (@bcherny; Claude Code, Anthropic)
> - **Type:** social post (a quote-post of a @ClaudeDevs video post)
> - **Date:** 2026-06-09 (19:15 UTC). The quoted @ClaudeDevs post is from 2026-06-02.
> - **URL:** https://x.com/bcherny/status/2064426115255730578 (read through https://api.fxtwitter.com/bcherny/status/2064426115255730578). Quoted post: https://x.com/ClaudeDevs/status/2061900434722496604
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial. The full post text and the quoted post's text were read. The quoted ~6-minute video (credited in the post to @delba_oliveira) was **not** watched or transcribed.
> - **Cited in:** deep-dives/agent-design/agent-specs-and-constitution.md (org table: "Boris Cherny on Loops"); indirectly deep-dives/delivery-workflow/git-and-version-history.md (case-study row "Anthropic (Boris Cherny)")
> - **Content policy:** notes only (copyrighted; the post is short, so one sentence is quoted)

## Summary
A short post saying that **self-verification loops** matter, especially now that powerful models can run for long periods. Self-verification lets the model run longer and produce a result closer to what the user intended, so the user does not have to keep checking in on Claude. Cherny points readers to a breakdown by @delba_oliveira: the quoted @ClaudeDevs video, "How do you get Claude Code to check its own work before handing it back?", about encoding your manual checks so Claude closes its own feedback loop. The post contains no architecture, file names or metrics.

## Detailed notes
- **Main point.** Set up self-verification loops. They are a "key ingredient" for long autonomous runs:
  - they extend how long the model can usefully run;
  - they improve fidelity to the user's intent;
  - they reduce the need for human check-ins.
- **Pointer.** Credits @delba_oliveira for a breakdown of what this looks like and why it matters.
- **Quoted post (@ClaudeDevs, 2026-06-02).** Asks how to get Claude Code to check its own work before handing it back, and offers a video (about 357 s) showing how to "encode your manual checks so Claude closes its own feedback loop". The video's content was not reviewed for this record.
- **Engagement at retrieval** (context only): about 443K views and about 3K likes on Cherny's post.

## Key quotes
1. Post text: "self-verification is a key ingredient that enables the model to run for much longer, delivering a result that is closer to what you intended"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Cited as "Boris Cherny on Loops" alongside the long-running-harness article (agent-specs table) | About **self-verification loops** (agents checking their own work), not agent loop architecture in general | ⚠️ the topic is narrower than the label suggests |
| Uses repo-level `CLAUDE.md` and task-level `tests.json` / `prd.json` state machines (agent-specs table, attributed jointly with the Anthropic article) | None of these appear in the post | ❌ not in source |
| "Enforces strict role splitting (Initializer vs. Worker) to prevent premature victory declarations" (same row) | Not in the post. The initializer/coding-agent split comes from the separate Anthropic article (see `anthropic-effective-harnesses-long-running-agents.md`). | ❌ not in source |
| "Anthropic (Boris Cherny): long-running harness engineering; externalized JSON state; multi-turn Git checkpointing" (git-and-version-history table) | Not in the post. Those come from the Anthropic article by Justin Young. | ❌ misattributed |

## Relevance to our framework
- **Verification plane:** a short endorsement from the Claude Code lead that encoding the human's manual checks as agent-runnable verification is what allows longer unattended runs. This is consistent with Spotify's verifiers, Ramp's "closed loop" and Stripe's TEST.md.
- **Follow-up:** the substance is in the quoted @ClaudeDevs video. If we want to cite concrete techniques, the video needs its own transcript-based record.
- **Citation hygiene:** our docs should cite this post only for the general principle "self-verification enables longer autonomous runs", and stop attributing state-file or role-split designs to it.
