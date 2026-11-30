# Stack Overflow Developer Survey 2026: "AI" and "Work" sections (+ 2025 "AI" section: agents, trust and humans in the loop)

> **Source record**
> - **ID:** S-533
> - **Author / org:** Stack Overflow (Stack Exchange Inc.)
> - **Type:** article (annual survey results pages)
> - **Date:** 2026 results (page © 2026; exact publication date not shown); 2025 results (2025)
> - **URL:** https://survey.stackoverflow.co/2026/ai · https://survey.stackoverflow.co/2026/work · https://survey.stackoverflow.co/2025/ai
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ 2026 AI and Work pages read in full from downloaded HTML (numbers checked against chart tables); 🟡 2025 AI page read through a fetch-tool summary (numbers as extracted; not re-checked against raw HTML). Neither year gives an AI breakdown by company size, and the 2026 pages state no overall sample size or fieldwork dates (per-question n is given).
> - **Cited in:** —
> - **Agenda:** Q12, Q11
> - **Content policy:** notes only (page text copyrighted; survey data licensed ODbL 1.0, contents DbCL 1.0 per page footer)

## Summary
The largest open developer survey shows AI coding tools as infrastructure, not a choice: in 2026 coding assistants and agents are the top AI use case (66%), over 70% of respondents use AI daily, and 31% of daily users spend 4+ hours a day with it. Claude Code (66%) and GitHub Copilot (59%) lead the coding-agent question. Trust stays conditional: 48% trust AI only when answers are easy to validate, and the 2025 survey found just 3.1% "highly trust" AI output, 87% concerned about agent accuracy, 81% about security/privacy, and only 37.5% of agent users saying agents improved code quality. The 2026 Work section adds a market signal for us: respondents working as a company of one (freelancers, sole proprietors) jumped from 4% to 10%, and the org-size mix is spread evenly across small firms (<20 employees 17%, 20–99 17%, 100–499 17%).

## Detailed notes

### 2026 "AI" section
- Coding assistants and agents are the top AI use case (66%), ahead of general LLM chatbots (63%); the page frames AI as "built into" tools.
- Daily usage intensity (all respondents, n = 10,926): 4+ h/day 30.9%, 2–4 h 24.1%, 1–2 h 25.3%, <1 h every day 12.2%, <1 h not every day 7.0%, none 0.5%. "Over 70%" use AI daily.
- Attitude: favorable outnumber unfavorable "by almost 3 to 1". Trust: 48% trust AI when answers are easy to validate; 16% extend trust to most tasks that aren't important work decisions; trust highest on familiar code (67%) and debugging/refactoring (61%). The page calls human-in-the-loop "the dominant mode" (no separate figure on who reviews AI code).
- Switching AI tools in the past year (n = 13,144): no 33.7%; better output quality 25.1%; **organization required or recommended a different tool 10.6%**; better integration 7.4%; lower cost 6.4%; better agent/automation support 3.7%; better security/privacy/compliance 2.2%.
- Tools: coding agents Claude Code 66%, GitHub Copilot 59%; orchestration LangChain 30%, OpenAI Agents SDK 24%; automation Make 39%, n8n 33%.
- Top tasks (n = 12,547): generating code in a familiar area 69.3%; debugging/troubleshooting/refactoring 63.8%; straightforward technical questions 59.4%; writing/improving tests 58.1%; code in an unfamiliar area 56.0%. Secondary review functions (telemetry analysis, PR review, security hunting) show "meaningful" adoption (no figures).
- Avoidance (n = 13,857): don't avoid 41.3%; losing job skills 17.1%; moral/ethical 15.2%; privacy/security 13.0%; environmental 8.2%; lack of training 2.6%.

### 2026 "Work" section
- Company of one: respondents saying it is "just me" in their org rose from **4% to 10%**; the page offers two explanations, opportunity (AI lets one person do many tasks) and necessity (alternative work after layoffs).
- Org size (all respondents, n = 21,115): 10,000+ 14%; 5,000–9,999 5%; 1,000–4,999 11%; 500–999 6%; 100–499 17%; 20–99 17%; <20 17%; just me 11% (chart rounding; text says 10%).
- Job got harder in past 6 months (n = 18,214): unclear priorities/requirements 16.6%; inefficient processes 14.6%; not enough time/staffing 14.1%; leadership/org changes 11.9%; unreliable systems 8.4%; poor documentation 7.1%.
- What made the job easier: nothing 21.1%; access to the right tools 20.1%; supportive people 17.2%; clear priorities 7.1%; better processes 6.8%.
- Reasons to endorse a technology: core reliability and performance lead; "useful AI features or agent capabilities" 2.3%, "strong security, privacy, or compliance" 1.9%, "manageable cost" 1.9%.

### 2025 "AI" section (fetch summary)
- AI tools in the development process: 47.1% daily, 17.7% weekly, 13.7% monthly or less (78.5% using); 16.2% not planning. Implied ~49,000 respondents (33,662 answered this question).
- Trust in accuracy: highly trust 3.1%, somewhat trust 29.6%, somewhat distrust 26.1%, highly distrust 19.6%.
- Frustrations: "almost right, but not quite" 66%; debugging AI code more time-consuming 45.2%.
- Not planning to use AI for: deployment and monitoring 75.8%; project planning 69.2%; committing and reviewing code 58.7%.
- AI agents: daily 14.1%, weekly 9%, monthly/infrequent 7.8%, plan to 17.4%, autocomplete only 13.8%, don't plan 37.9%.
- Agent users agreeing: reduced time on tasks 70.1%; productivity up 68.7%; **improved code quality 37.5%**; improved team collaboration 17.3%.
- Agent concerns: accuracy 86.9%; security/privacy 81.4%; **cost of agent platforms is a barrier 53.3%**; integration difficult 46.2%; learning takes significant effort 43.4%; company IT/InfoSec rules don't allow agent tools 28.2%.
- Future human help: when I don't trust AI's answers 75.3%; ethical or security concerns about code 61.7%; to fully understand something 61.3%.

## Key quotes
1. "The percentage of respondents working as a company of one—that is, freelancers and sole proprietors—more than doubled this year from 4% to 10%." (2026 Work)
2. "For all the concerns over token costs, only 6% switched because of costs." (2026 AI)
3. "Basically, developers trust AI with machines but not with people." (2026 AI)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-124 (JetBrains): Claude Code is the most-used agent at work (~39% use, mid-2026) | Stack Overflow 2026: Claude Code 66%, Copilot 59% among coding-agent answers (different base and question) | ✅ direction confirmed (Claude Code leads); levels not comparable |
| Vision §1: teams adopting agents ad hoc get slop and security exposure | 2025: 66% "almost right", only 37.5% of agent users report better quality, 81% security concerns; 2026: trust limited to verifiable work | ✅ consistent (perception data, not measured defects) |
| Q12 premise: solo founders are a target segment | 2026: company-of-one respondents 4% → 10%; <20-employee firms 17% | ✅ the segment is growing among developers (but these are developers, i.e. people who can run agents themselves) |

## Relevance to our framework
- **Q12 (demand):** the people most able to buy agent seats already do, daily and for hours; the survey shows why a *service* still has room: agent users rarely see quality gains (37.5%), trust is limited to checkable work, and most developers do not want AI in deployment, monitoring or code review. A governed factory sells exactly the parts they will not hand to an agent alone. But a growing share are solo developers (10%) who can run Claude Code/Cursor themselves; for them our offer is the method and the gates, not labour.
- **Q11:** "organization required it" (10.6%) is the second reason people switch tools: tool choice is increasingly set by companies, which favours *doors, not a harness* (clients will keep the tool their org picked).
- **(a) Pattern:** human-in-the-loop only where answers are not mechanically checkable; AI on verifiable work.
- **(b) Lightest adoption:** state the Line A value in buyer terms the survey supports: "evidence that it works" (executed-run proof on every PR) and "your reviewers' time protected", not "more code". Use the "company of one" segment as the self-serve Line B entry (method + `.factory/` templates for their existing tool), and keep Line A for founders without engineering depth.
- **(c) Values:** supports *protect human attention* and *doors, not a harness*; *everyone builds* is challenged: non-developers are absent from this sample, so it says nothing about non-technical founders' demand (see S-536).
