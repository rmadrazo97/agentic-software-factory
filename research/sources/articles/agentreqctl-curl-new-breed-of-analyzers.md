# A new breed of analyzers

> **Source record**
> - **ID:** S-287
> - **Author / org:** Daniel Stenberg (curl), daniel.haxx.se blog
> - **Type:** article (blog post)
> - **Date:** 2025-10-10
> - **URL:** https://daniel.haxx.se/blog/2025/10/10/a-new-breed-of-analyzers/ (read via https://daniel.haxx.se/blog/?p=28280)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (copyrighted)

## Summary
The counterpart to S-286, from the same maintainer three months after "Death by a thousand slops": AI-powered code analyzers, used by a skilled human who curated and delivered the output well, produced a large volume of useful findings for curl. Joshua Rogers's first list (mostly from ZeroPath) had over 200 potential problems and led to about 50 merged bugfixes; further lists brought the total of suspected issues past 400, with "remarkably few" complete false positives. The difference from slop was not the tool but the delivery: lists with evidence and rationale, sent privately by a researcher who had filtered them, on a mature codebase where easy issues were long gone. Stenberg calls the tools a useful new class of analyzer and a project assistant, not a revolution.

## Detailed notes
**Tools.** Google Big Sleep found CVE-2025-9086, the first curl security issue he believes was found accurately with AI. ZeroPath (an AI code analyzer) was used by Joshua Rogers for much of his list. Stanislav Fort used Aisle's tooling and found a confirmed vulnerability. He tried GitHub Copilot for PR review and found it underwhelming. Comparison set of traditional tools already used on curl: scan-build, clang-tidy, CodeSonar, Coverity, CodeQL, OSS-Fuzz. curl was also a target in DARPA's AIxCC at DEF CON 33 (no findings report received yet).

**Volume and handling.**
- Rogers's first list: over 200 potential problems; about 50 separate bugfixes merged from it. Second list: 47 issues; third: 158.
- Fort: two lists, about 20 issues total.
- Over 400 suspected issues overall. Not published, because some may be security-sensitive; access limited to the reporters and the curl security team.
- Context: several hundred bugfixes per release is normal for curl, so the numbers are high but not unprecedented.

**What was found.** Variable mix-ups, return-code confusion, state-transition errors, type conversions, small memory leaks on rare paths (one GSSAPI leak had existed for over a decade), protocol-compliance gaps (Telnet subnegotiation not escaping IAC bytes, missing TFTP peer validation), and mismatches between comments/docs and code.

**Format.** Findings arrived as lists with evidence and rationale per item; no formal severity ratings described. The analyzers read all source without building it, so they cover every backend and build combination, which build-based analyzers miss.

**False positives.** Obvious false positives were few and manageable. Some findings were dismissed as not worth fixing or as disagreements with maintainers. The tools trust code comments, so stale comments cause false reports.

**Verdict and caveats.** An evolutionary step and an excellent assistant that points at code needing attention; maybe too early to judge. curl's maturity may make it an unusually good target. Open ethical question about AI trained on others' code. He does not use AI in his own development beyond experiments.

## Key quotes
1. "I don't consider this new tooling a _revolution_."
2. "A powerful tool that highlights code areas that need more attention."
3. "Remarkably few of them complete false positives."
4. "Is it morally and ethically right to use AI for improving Open Source in this way?"

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-022 (Ramp): security agents can find and fix many issues with few humans | A curated AI-analyzer run produced ~50 merged fixes from a 200+ item list on a mature C codebase, with a human filter in front | ✅ consistent, with the caveat that a skilled human curated the output |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** each raised item should have the shape that worked here: location, evidence, rationale, and ideally a proposed fix. Comment/doc-vs-code mismatches and leaks on rare paths are a legitimate class for scanner agents; stale comments are a known false-positive source, so evidence must cite code, not comments.
- **(b) Dedupe and noise control:** deliver scanner output as **one batched list per run**, not one ticket per finding. A 200-item list becoming ~50 fixes means most items should never become work items on their own; the batch is triaged once and only accepted items are split out.
- **(c) Prioritisation and budgets:** scanner runs are bursty (lists of 200, 47, 158). Budget them per run and per review window; a burst waits in a queue rather than flooding the tracker.
- **(d) Human triage and approval:** the curator role (Rogers filtering ZeroPath output before sending) is the pattern: a **triage agent plus one accountable human** filter the batch before it reaches maintainers. Maintainers may reject findings as "not worth fixing", and that verdict must be recorded so the same finding is not raised again.
- **(e) Routing into lanes and tiers:** security-sensitive findings stay in a restricted lane (curl did not publish them). Small, local fixes with tests (leaks, return codes) fit the approve-and-merge tier of F-006; protocol-behaviour changes go to full review.
