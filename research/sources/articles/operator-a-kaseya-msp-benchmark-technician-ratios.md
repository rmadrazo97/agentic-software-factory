# 2023 MSP Benchmark Survey: Where Executives Differ From Their Tech Partners (+ Kaseya "2026 State of the MSP" report)

> **Source record**
> - **ID:** S-455
> - **Author / org:** Kaseya (MSP software vendor; survey reports)
> - **Type:** article (vendor survey write-up + survey report PDF)
> - **Date:** blog 2023-05-10; report April 2026
> - **URL:** https://www.kaseya.com/blog/2023-msp-benchmark-survey-findings/ (+ https://www.kaseya.com/wp-content/uploads/dlm_uploads/2026/04/Kaseya_2026-State-of-the-MSP_report_2026.pdf)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the 2023 blog and the full 2026 report were read; the full 2023 report PDF (with the complete endpoint table) was not. The 2024 benchmark whitepaper was also checked and has no endpoints-per-technician question
> - **Cited in:** —
> - **Agenda:** Q32
> - **Content policy:** notes only (copyrighted)

## Summary
Managed service providers (MSPs) are the closest existing business to our Line A "Operate" offer: small firms running many clients' systems on retainers. Kaseya's annual survey (about 1,000 MSPs each year) is one of the few primary sources with staffing data. In 2023, executives most often said each technician manages **101–250 endpoints**, while technicians most often said **more than 750**, so even the basic ratio depends on who you ask. By 2026, most MSPs had automated about a quarter of their workload, AI use centred on ticketing, patching and monitoring, few expected AI to cut headcount, and the hardest constraint had shifted from tools to **finding skilled technicians**. Widely repeated single figures ("350 endpoints per technician") come from vendor blogs, not from this survey.

## Detailed notes
**2023 survey (blog).**
- 1,091 respondents: 83% Americas, 11% EMEA, 6% APAC; about 63% general-purpose MSPs. 63% technicians (managers, engineers, sysadmins, technicians), 37% executives.
- *Endpoints managed per technician (share of respondents):* 1–50: executives 23%, technicians 18%; 51–100: 20% / 14%; 101–250: 27% / 17%; 251–500: 17% / 19%; 501–750: 5% / 7%; more than 750: 8% / 26%. These are shares choosing a band, not an average.
- *Integration:* 63% of executives said integrating core tools (RMM, PSA, backup) let them take on more clients; 54% said fewer technicians were needed for the workload; 49% said it cut costs. Technicians value integration as less manual work.
- Hiring was the primary 2023 challenge for 14% of both groups.

**2026 State of the MSP report.**
- 1,061 MSPs (76% North America). Size bands: under 5 employees 17%, 5–10 14%, 11–25 18%, 26–50 15%, 51–100 11%, over 100 25%. 63% full-service MSPs, 18% MSSPs.
- *Automation depth (last two years):* none 9%; up to 25% of workload 55%; around 50% 28%; around 75% 8%; close to 100% 1%. 59% are satisfied with current automation.
- *Where automation is used most:* monitoring and alerts 53%, backup/DR 43%, security management 38%, helpdesk and ticketing 35%; client onboarding only 17%.
- *Where AI is applied:* automating IT tasks (ticketing, patching, monitoring) 53%; security 37%; IT documentation 37%; customer support/chatbots 29%; sales/marketing 26%; not using AI 15%.
- *Expected AI effects in 2026:* eliminate tedious tasks 59%, improve security 47%, more time to strategize 44%, increase security risks 34%, write scripts 30%, **reduce headcount 21%**, talk to clients 15%. The report reads this as augmentation, not replacement.
- *KPIs improved by automation:* first-response time 35%, CSAT/NPS 33%, technician efficiency (e.g. tickets closed per day) 32%, burnout 31%, errors 30%, uptime 28%, profit margins 18%.
- *Constraint shift:* difficulty hiring skilled technicians rose from 9% to 16% year over year; training and upskilling challenges about doubled (7% to 15%); expertise gaps 7% to 14%; 83% say their management tools significantly improve efficiency.
- Small staffing detail: in the backup/DR section, 40% of MSPs have one employee spending at least 80% of their time on BCDR.

## Key quotes
1. "the most common range among executive respondents was 101 to 250" (2023 blog, endpoint management)
2. "technicians reported managing over 750 endpoints as their top range." (2023 blog)
3. "54% said fewer technicians were needed to manage the workload." (2023 blog, integration)
4. "Difficulty finding and hiring skilled technicians jumped from 9% to 16% year over year." (2026 report, Trend 5)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Roughly 10–15 actively maintained projects per person even with agents (vision §2) | No projects-per-person figure; MSP capacity is counted in endpoints per technician (banded 101–250 most common for executives) | ❌ not in source; different unit |
| A single "350 endpoints per technician" industry benchmark (seen in vendor blogs during this search) | Survey gives bands, and executives and technicians disagree sharply | ⚠️ treat single figures as unsupported |

## Relevance to our framework
- **(a) Pattern:** MSPs size staff by a unit of managed load per technician, and the unit hides very different work. Automation in MSPs goes first into monitoring, alerts, patching and ticket handling (the same work as our `sre` agent and Lane B), and its first payoff is response time and burnout, not headcount.
- **(b) Lightest adoption:** for Line A Operate (A4), define the capacity unit as **reviewed changes per week per operator**, not apps or endpoints, because review is our limit (F-003, `maxOpenPRs`). Publish the ratio per client in the heartbeat, and take a new client only when the operator's review budget has room. Expect, as MSPs do, that the scarce input is skilled reviewers, so the first hire is a reviewer-capable senior, not a ticket handler.
- **(c) Values:** serves *protect human attention* (capacity set by review, not by agent output). The banded, contested ratios warn us against promising a fixed clients-per-operator number in sales material (strains nothing, but guards against over-selling in Q15 and Q16).
