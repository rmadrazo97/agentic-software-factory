# Death by a thousand slops / The end of the curl bug-bounty (+ curl's "On AI use in curl" contribution rules)

> **Source record**
> - **ID:** S-286
> - **Author / org:** Daniel Stenberg (curl founder and lead developer), daniel.haxx.se blog; curl project docs
> - **Type:** article (two blog posts plus the project's contribution policy)
> - **Date:** 2025-07-14 ("Death by a thousand slops"); 2026-01-26 ("The end of the curl bug-bounty"); CONTRIBUTE.md read at current master
> - **URL:** https://daniel.haxx.se/blog/2025/07/14/death-by-a-thousand-slops/ ; https://daniel.haxx.se/blog/2026/01/26/the-end-of-the-curl-bug-bounty/ ; https://raw.githubusercontent.com/curl/curl/master/docs/CONTRIBUTE.md (section "On AI use in curl")
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for both posts and the AI section of CONTRIBUTE.md (the list of 21 example slop reports linked from the 2025 post was not opened)
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (blog posts copyrighted; CONTRIBUTE.md is under the curl license, but only paraphrase is used here)

## Summary
First-hand account from the maintainer of one of the most widely deployed open source projects of how machine-generated reports flooded a small human triage team. In July 2025 about 20% of curl's security submissions that year were AI slop and only about 5% were valid; each report took 3 to 4 of the 7 volunteer security team members 30 minutes to 3 hours. Stenberg weighed fees, reputation penalties and bans, and found most of them weak. In January 2026 curl ended its paid bug bounty (from 31 January 2026) to remove the money incentive, moved reporting from HackerOne to GitHub private vulnerability reporting or email, and kept a policy of immediate bans for fake reports. The project's contribution rules require reporters to disclose AI use. The lesson for Q25: when raising work is cheap and triage is expensive, the system must price or gate the raising, not just the triage.

## Detailed notes
**"Death by a thousand slops" (2025-07-14).**
- Volume: about two security reports per week on average in 2025; the week before the post had roughly eight times the usual load.
- Quality: about 20% of 2025 submissions so far were AI slop; about 5% were genuine vulnerabilities, a valid rate that had dropped significantly compared to earlier years.
- Program history: bounty since 2019, 81 confirmed and fixed vulnerabilities, over 90,000 USD paid.
- Cost of triage: 7 security team members, each report engaging 3 to 4 of them for 30 minutes to an hour, sometimes up to 3 hours. Members are volunteers with perhaps three hours a week for curl.
- Options considered: drop the monetary reward (would also lose some skilled researchers); charge a submission fee (seen as hostile for open source and impractical); lower HackerOne reputation for "not applicable" closures (weak, since new accounts are free); bans (described as toothless for the same reason). He asked HackerOne for better tools and settings to limit the flood.
- Nothing changed immediately; the team would evaluate options through the rest of 2025.

**"The end of the curl bug-bounty" (2026-01-26).**
- The program ends on 31 January 2026, after running on HackerOne since April 2019. Totals: 87 confirmed vulnerabilities, over 100,000 USD paid (much of it funded by the Internet Bug Bounty).
- Confirmed rate: above roughly 15% in earlier years, below 5% starting 2025. curl's HackerOne report volume rose sharply over four quarters while comparable programs (Ruby, Node, Rails) were flat or slightly down.
- Reasons: AI slop draining time and morale; lower quality even in reports that were not obvious slop; reporters arguing for exaggerated findings without helping to fix anything; HackerOne reputation and settings could not filter it.
- Changes: no money for any severity; HackerOne no longer the recommended channel; report via GitHub private vulnerability reporting or email to the security team; slop submitters are still banned and publicly ridiculed. Fees were reconsidered and rejected (payments, chargebacks, barriers for honest reporters). Pull requests are less of a problem because automated tests and scanners filter them before humans look. The decision can be revisited.

**CONTRIBUTE.md, "On AI use in curl".**
- Security reports and issues: if you used an AI tool to find problems, you must say so in the report; you must also double-check that each finding really exists and behaves as the AI claims, since AI tools often produce inaccurate or fabricated results; pasting an AI-generated report is rarely a good idea; users who submit made-up fake reports are banned immediately.
- Pull requests: AI-assisted code is accepted if it meets all normal standards (style, clarity, docs, tests); if a reviewer can tell AI was used, the author has more work to do; the author carries the licensing burden.
- Translations: mention tool use, or risk being dismissed as slop.

## Key quotes
1. "We need to reduce the amount of sand in the machine." (2025 post)
2. "The valid-rate has decreased significantly compared to previous years." (2025 post)
3. "Starting 2025, the confirmed-rate plummeted to below 5%." (2026 post)
4. "We continue to immediately ban and publicly ridicule everyone who submits AI slop to the project." (2026 post)
5. "If you asked an AI tool to find problems in curl, you must make sure to reveal this fact in your report." (CONTRIBUTE.md)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: human review capacity, not agent capacity, is the binding constraint | 7 part-time volunteers, 3 to 4 people per report, valid rate under 5%: triage capacity, not report supply, broke the program | ✅ confirmed (external, pre-factory example) |
| F-006: changes are filtered by automated checks before reaching humans | Stenberg says PRs are less of a problem than reports because tests and scanners filter them first | ✅ consistent |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** an agent-raised request must carry the same evidence bar curl wants from humans: provenance ("raised by agent X, using tool Y" — curl's disclosure rule), a reproduction or failing test, and the exact code location. A claim without reproducible evidence is not admitted. Prefer a **patch-shaped request** (draft PR with a test) over a prose report, since curl finds PRs far less harmful than reports because CI filters them.
- **(b) Dedupe and noise control:** track **valid rate per source** (per agent, per detector) the way curl tracked confirmed rate per year. A source whose valid rate falls below a floor is throttled or switched off automatically; this is the factory's version of a ban.
- **(c) Prioritisation and budgets:** raising work must not be free. Since we control the agents, the "incentive" lever is a **per-agent raise budget** (N requests per review window) instead of fees or bounties. Cutting the incentive was curl's last resort; we can set it at design time.
- **(d) Human triage and approval:** the triage cost per item (here 1.5 to 12 person-hours) is the number to minimise. Agent-raised items should arrive pre-triaged with a recommended action so one person can close each in minutes.
- **(e) Routing into lanes and tiers:** security findings from agents go to a private lane with restricted visibility (curl keeps reports private), not the shared backlog. Findings that come with a passing fix and green CI can enter the normal PR tiers (F-006); prose-only findings stay in a proposal state.
