# New era of slop security reports for open source

> **Source record**
> - **ID:** S-288
> - **Author / org:** Seth Larson (on the security report triage teams for CPython, pip, urllib3, Requests and other open source projects), sethmlarson.dev
> - **Type:** article (blog post)
> - **Date:** 2024-12-03
> - **URL:** https://sethmlarson.dev/slop-security-reports
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (copyrighted)

## Summary
A short, widely cited post by a security triager for core Python projects, written when LLM-generated vulnerability reports started hitting open source. Slop reports look plausible at first, so they cost real time to refute, and that cost lands on volunteers and drives burnout. Larson gives concrete rules for three parties: platforms that accept reports (rate limits, CAPTCHAs, remove credit incentives, restrict new accounts), reporters (a human reviews every report, never mass-submit, start small and wait for feedback, send patches), and maintainers (treat low-quality reports as if malicious, answer with near-zero effort, close without a substantive reply). For Q25, these rules translate almost one-to-one into controls on factory agents that raise work.

## Detailed notes
**Observation.** An uptick in extremely low-quality, spammy, LLM-hallucinated security reports across the projects he triages. Example: a scanner-derived report against urllib3 flagged its SSLv2 usage, when the code explicitly disables SSLv2. curl has seen the same. He suspects thousands of projects are affected, but maintainers rarely share because security reports are sensitive. Each refutation costs volunteer time and adds to stress and isolation.

**For platforms accepting vulnerability reports.**
- Prevent automated or abusive report creation (CAPTCHAs, strict rate limits).
- Let maintainers make a report public without creating a vulnerability record, to name bad actors.
- Remove public credit from abusers, including past credit; remove credit-count incentives.
- Restrict what newly registered accounts can submit.

**For reporters.**
- Do not use AI/LLM systems to "detect" vulnerabilities: in his view these systems cannot understand code or human-level concepts such as intent and common usage.
- Do not experiment on volunteers.
- Do not submit anything a human has not reviewed, and that review time should be paid for by the reporter, not by volunteers.
- Do not spam: open a handful of reports, then wait for feedback.
- Have an experienced maintainer review your scanning plan (and pay them if they are not on your team).
- Send patches, not just reports.

**For maintainers.**
- Treat low-quality reports as if malicious, because the effect is the same whatever the intent.
- Match effort: reply briefly asking for justification and close if nothing substantive comes back.
- Ask a trusted peer when unsure.
- Check the reporter's history (new, anonymous, previous low-quality credits).
- Check whether the "flaw" is in the project or only in the reporter's proof-of-concept that misuses it.

He closes by noting that most reporters act in good faith and send good reports; the problem is a growing share of bad ones.

## Key quotes
1. "In many ways, these low-quality reports should be treated as if they are malicious."
2. "DO NOT submit reports that haven't been reviewed BY A HUMAN."
3. "DO NOT spam projects, open a handful of reports and then WAIT."
4. "Put the same amount of effort into responding as the reporter put into submitting a sloppy report: ie, near zero."
5. "Add systems to prevent automated or abusive creation of security reports."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001/I-028: observer agents propose, a human approves | Every report should be reviewed by a human before it reaches maintainers; submitters should send patches | ✅ consistent (applies the same rule at the reporting step) |
| F-003: human attention is the scarce resource | Refuting plausible-looking reports drains volunteer time and causes burnout | ✅ confirmed |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** require a reproduction that shows the flaw is in the client's code, not in the agent's own test harness (Larson's proof-of-concept trap). Prefer patch plus report. New or unproven agents (the "newly registered accounts") may raise only low-impact categories until they earn trust (shadow mode, F-006).
- **(b) Dedupe and noise control:** **rate-limit raising per agent** ("a handful, then wait"): an agent may not raise more until its earlier items are triaged. Repeated low-quality output from a detector counts against that detector, regardless of intent.
- **(c) Prioritisation and budgets:** the cost of review is charged to the raiser: an agent-raised item must have passed an internal review step (a triage agent, then a human for anything leaving the factory) before it consumes client reviewer time. Remove anything resembling a "credit count" metric (e.g. rewarding agents or teams for findings filed).
- **(d) Human triage and approval:** give triagers a **one-click "close: insufficient evidence"** with near-zero effort, and make that verdict feed the source's quality score. Unclear items go to a second reviewer rather than a long thread.
- **(e) Routing into lanes and tiers:** for clients who run open source, the factory must never file agent findings on third-party projects directly; outbound reports to upstreams are a separate, always-human gate.
