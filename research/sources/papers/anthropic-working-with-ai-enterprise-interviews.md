# Working with AI (how businesses reorganize work around AI: 66 interviews at 58 companies)

> **Source record**
> - **ID:** S-066
> - **Author / org:** Nathan Wilmers, Maxim Massenkoff, Peter McCrory (Anthropic, Economics team)
> - **Type:** paper (qualitative research report, published as a web article with PDF appendix)
> - **Date:** 2026-11-23
> - **URL:** https://www.anthropic.com/research/working-with-ai
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (web version; figures read through captions and surrounding text; PDF appendix not read)
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Anthropic interviewed executives, managers and individual contributors at 58 US companies (66 interviews, all anonymised) about how they adopt AI. The key claim: the highest-value AI uses require **organisational change**, not just tool rollout. Top-down workflow automation brings layoffs, surveillance fears and expert resistance; bottom-up "hand out tools" adoption brings uneven acceleration, "Claude grenades" and maintenance debt from homegrown apps. Companies doing best (1) broaden roles so one person or a tiny team owns a whole workflow, (2) redeploy people to the tasks that remain bottlenecks (review, requirements, customer contact), and (3) build shared infrastructure and data access so non-technical "builders" can ship safely. It complements S-065 (Anthropic itself) with evidence from ordinary enterprises.

## Detailed notes
**Scope and method.** 66 face-to-face interviews across 58 US companies (AI-native startups to century-old firms; law, construction, finance, manufacturing, trucking, healthcare…). Nearly 300 AI applications coded for self-reported value and degree of organisational change. Qualitative; names are pseudonyms.

**Software is the main thing agents produce.** Of 100 pieces of AI-built software described in detail, 80% automated manual work and 20% replaced existing (often purchased) software. Across 140 pieces of software, product features and technical infrastructure stayed with technical staff; non-technical staff built internal apps and dashboards. So "the bulk of software built by nondevelopers still requires support or infrastructure from technical employees."

**Value needs reorganisation.** Light-touch uses (ad hoc analysis, slides) fit existing structures but rate low value. High-value uses changed processes ("AI review of every code commit") or roles (a marketing manager editing branding `skill.md` files instead of designing documents).

**Top-down automation: costs.** Layoffs were rare, but reduced hiring was common, as were cuts to contractors and offshore work. Some managers fired staff who would not adopt AI. Experts asked to build the agents that replace them resist ("building my own coffin"); reviewers in an automated approval workflow did not speed up just because they could. Monitoring of employees via AI raises "panopticon" fears; one executive said you now make your work legible "to the agents your manager uses." Brittle top-down builds turn into "zombie" apps.

**Bottom-up adoption: costs.** Individual non-technical experts (e.g., an accountant who vibe-coded a 401(k) audit app replacing ~80 hours of work) gain most. But homegrown apps need review and maintenance, the last mile to production can stall (the audit app still not in use months later), and accelerated functions outrun others (a feature translated into 10 languages was switched off because nobody could support those languages). Power users throw "Claude grenades" at colleagues; skeptics refuse to read AI emails. Bottlenecks most often cited: **review of AI output swamping scarce human attention** (one agent added an errant "S" to an API endpoint and broke a planned release), uneven adoption, and missing context/infrastructure. Customer skepticism and regulation were rarely cited.

**Three reorganisation patterns that worked.**
1. *Broaden roles.* One person or a small team owns a whole workflow to cut coordination and vetoes. Engineers talk to customers; one company merged lead sourcing, AE and customer success into one role; a manager "collapses" designer, PM, engineer, QA and infrastructure into a single role. Example of maintenance burden: an engineer who automated production-alert tickets read every agent transcript for two months, then sampled every two weeks; the agent grew into a company-wide Slack agent.
2. *Redeploy to bottlenecks.* An engineer who feared obsolescence concluded the job "switched right from writing code to making decisions." Some companies automated code review, others gave engineers more review time; one dropped formal code review in favour of developers assessing code side by side with Claude. New task allocations: CPAs grade a finance agent's output; marketing executives edit branding skill prompts; **IT decides which non-developer apps go to production**; planners become data labellers providing context.
3. *Shared infrastructure for non-technical builders.* Common platforms let non-technical people build apps without creating security holes or maintenance load for engineers ("every single employee now is a developer… creating additional attack surface every day"; one real-estate firm went from five developers to dozens of people wanting to release software). Consolidated, agent-accessible company data is the most important shared infrastructure; "work out loud" in public channels rather than DMs.

**Conclusion.** Bottlenecks come from adoption inside the organisation itself. Experts remain critical for building and reviewing AI workflows; interpersonal and strategic tasks are the central human bottlenecks. Employers that redeploy and broaden roles, share gains, and give broad data/infrastructure access fare best.

## Key quotes
1. "Two people plus Claude is the most amazing thing… if two people agree on something, just ship it." (engineering leader; Broaden roles)
2. "we essentially collapse designer, product manager, engineer, and QA, and even infrastructure, into a singular role." (manager; Broaden roles)
3. "the entire job has switched right from writing code to making decisions." (software engineer "Ellen"; Redeploy)
4. "A mediocre engineer with an AI is a menace to society." (executive; Bottom-up costs)
5. "This implies that the bulk of software built by nondevelopers still requires support or infrastructure from technical employees." (Bottom-up costs, on Figure 3)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 11: human attention is the bottleneck | Review of AI output swamping scarce human attention is the most repeated bottleneck across companies | ✅ confirmed |
| Vision §2: ad-hoc agent adoption produces slop and security exposure | Bottom-up adoption creates maintenance burden, "attack surface every day", uneven acceleration; companies respond with shared infrastructure | ✅ consistent |

## Relevance to our framework
- **Human hours / any employee contributes:** gives the enterprise-wide picture our clients will live in. Pattern to adopt: a *platform lane for non-technical builders* (shared hosting, data access, auth) with a **promotion gate** where engineering/IT decides which non-developer apps go to production. Internal tools and product features get different gates.
- **Operating model:** broaden roles (one owner per workflow) rather than hand-offs; redeploy freed capacity to review, requirements and customer contact.
- **Autonomous dev / AMS:** the production-alert agent example shows AMS agents need an owner who reads transcripts early and samples them later. Budget that "agent babysitting" time in AMS offers.
- **Critiques to design for:** zombie apps, last-mile stalls, expert resistance, surveillance fears. A consulting playbook should address incentives (who gains from the productivity) as well as tooling.
