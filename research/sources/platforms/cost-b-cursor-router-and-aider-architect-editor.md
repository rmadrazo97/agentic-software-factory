# Coding tools' built-in routing: Cursor Router ("Auto": Cost / Balance / Intelligence) + Aider architect/editor mode and weak model ("Separating code reasoning and editing")

> **Source record**
> - **ID:** S-421
> - **Author / org:** Cursor; Aider (the blog post has no byline)
> - **Type:** platform/repository (folder: `platforms/`)
> - **Date:** Cursor docs undated (living); Aider blog 2024-09-26; Aider docs undated
> - **URL:** https://cursor.com/docs/cursor-router (+ https://cursor.com/help/models-and-usage/cursor-router, https://cursor.com/docs/models-and-pricing) · https://aider.chat/2024/09/26/architect.html (+ https://aider.chat/docs/usage/modes.html, https://aider.chat/docs/config/options.html)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (Cursor pages as markdown; Aider pages via a summarising fetcher)
> - **Cited in:** —
> - **Agenda:** Q31
> - **Content policy:** notes only (copyrighted)

## Summary
Two opposite ways coding tools split work across models. **Cursor Router** is a managed per-request classifier behind "Auto": it routes each agent request by task type and complexity to "the cheapest model that still produces comparable results", the user only picks an optimisation mode, the pool changes as models ship, and the routed model is hidden by default. **Aider** splits a change by *role*: an architect model reasons about the solution and an editor model turns it into file edits, plus a "weak model" for commit messages and chat summaries. Aider published benchmark gains for the split (e.g. 79.7% → 85.0% with o1-preview as architect), including when the same model plays both roles.

## Detailed notes

### Cursor Router (Auto)
- **Mechanism.** An ML classifier runs on each agent request and routes by task type and complexity: simple requests to fast, cheap models, complex work to frontier models. Data-driven, managed by Cursor, not configurable per request; the model pool changes over time.
- **Modes.** Cost (the old Auto, optimises token spend), Balance (default for new users; intelligence, speed and cost), Intelligence (most capable models for harder tasks "at a lower cost than running a single frontier model"). The help page claims Intelligence delivers "about 20 to 30% higher quality" by choosing among first-party models; the baseline for that claim is not stated. Individual plans get Cost mode only; Router (Balance/Intelligence) is Teams and Enterprise.
- **Controls.** Admins enable the router (off by default on Enterprise), limit modes, can "impose Auto" (soft default or hard lock), and choose whether to show the routed model; **hidden is the default and recommended**, "so results are judged on their own merit". Blocked models are skipped; blocking too many disables the router; one specific cheap-but-strong Cursor model must stay enabled for savings.
- **Pricing.** Docs and help page disagree: the docs say Cost mode bills as a Cursor-model request from the weekly pool and Balance/Intelligence at the routed model's list price (+ a Cursor token rate for some third-party routes); the help page says all Auto modes bill at the routed model's list price.
- **SDK.** Model id `auto-smart` with `optimize_for` (`cost`, `balanced`, `intelligence`).

### Aider architect/editor and weak model
- **Why split.** Asking one model to solve the problem *and* emit edits in a strict format splits its attention; reasoning models (o1) solve well but often produce badly formatted edits. The architect describes the solution freely; the editor only formats edits.
- **Results (aider code editing benchmark, pass rate).** o1-preview architect + o1-mini or DeepSeek editor 85.0% (whole-file format) vs o1-preview alone 79.7%; o1-preview + Claude 3.5 Sonnet 82.7%; Sonnet + Sonnet 80.5% vs Sonnet alone 77.4%; GPT-4o + GPT-4o 75.2% vs 71.4%; GPT-4o-mini pair 60.2% vs 55.6%.
- **Trade-off.** Two requests per change: slower and more expensive; the top whole-file configurations are "probably not practical for interactive use". No cost figures given.
- **Config.** `--architect`, `--editor-model` (default chosen from the main model), `--editor-edit-format`; `--weak-model` "for commit messages and chat history summarization (default depends on –model)".

## Key quotes
1. Cursor docs: "You steer routing by choosing an optimization mode."
2. Cursor help: "The goal is to pick the cheapest model that still produces comparable results for that request."
3. Aider blog: "They are strong at reasoning, but often fail to output properly formatted code editing instructions."
4. Aider options: "Specify the model to use for commit messages and chat history summarization"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| A tier maps to one exact model ID; a model change is a reviewed diff ([agents](../../../docs/agents/README.md)) | Cursor Auto changes the model per request, hides which one by default, and changes its pool without notice | ⚠️ incompatible: Cursor Auto cannot be a runner tier; fine as a person's own door in lane C |

## Relevance to our framework
Execution plane, doors (lane C, human hours), Q31.
- **(a) Pattern:** (1) *role split* with fixed models per role (architect/editor, weak model for chores), which is static routing by task class; (2) *managed per-request routing* tuned for cost, opaque by design.
- **(b) Lightest adoption:** for the factory's own runs, use role splits only through existing parts: chores such as commit messages, summaries and the review brief can name a cheaper `tier/<name>` if a client asks, scored by `replay`. For people using Cursor in their own sessions (doors), allow Auto: the gates, not the model, decide what merges, so the factory need not know which model wrote a human-hours change.
- **(c) Values:** role split serves *seams, not vendors* and *borrow proven parts*. Cursor Auto serves *doors, not a harness* when used by a person, but would strain *safe by structure* and the exact-pin rule if a factory runner relied on it, and its hidden-by-default model weakens *protect human attention* evidence (the brief cannot say which model produced the change).
