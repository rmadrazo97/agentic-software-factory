# What Happens When Everyone in Your Company Can Ship Code?

> **Source record**
> - **ID:** S-057
> - **Author / org:** Ashesh Jain (@asheshjain399), CEO of Coram AI (previously built a ~70-engineer team at Lyft Level 5)
> - **Type:** social post (an X article)
> - **Date:** 2026-11-28 (15:00 UTC)
> - **URL:** https://x.com/asheshjain399/status/2126692684547125332 (article: https://x.com/i/article/2126692678498992128; read through https://api.fxtwitter.com/asheshjain399/status/2126692684547125332)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read: the full article text and all 12 inline diagrams. The article links to no other material (no blog post, repository or thread), so there is no companion source to record. At retrieval it had about 78.7K views, 243 likes and 15 replies; the replies were not read.
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
Jain describes how Coram AI runs when everyone can ship code: product designers, product managers, marketing and finance push changes to production themselves, and the engineers' job becomes building the agents, safeguards and tests that make that safe. He frames a company as a black box with two "truths" (what customers say, and the code you ship) and argues that every human handoff between them adds delay and interpretation, so the goal is to remove intermediaries. The article also covers the controls that make this workable: zero-trust access with 24/7 security agents, a company-wide knowledge bot that removes waiting, a "weekly heartbeat" of 7 or 8 business numbers instead of status reporting, and speed targets measured in days. This is the source the user chose. It is the clearest first-hand account we have of the **"human working hours, agent-first, for non-engineers"** mode, and of what the factory owes those people.

## Detailed notes

**Opening: who ships at Coram.** Before AI, a marketer who wanted a website change filed a ticket and waited for an engineer. At Coram, designers and PMs ship code to production, marketing updates the website itself, and a finance team member built their own app for managing finances. The author has built robots and self-driving cars since 2013. At Lyft Level 5 his ~70 engineers wrote every line by hand. Coram's AI runs on "tens of thousands of cameras".

**A company is a black box.** One input (what the market and customers say) and one output (the product, mostly code, increasingly AI-written). Both ends are addressable: every version of the code has a git SHA, every customer call has a recording. He calls these the only two truths in a company; everything else is interpretation. Diagram: customer → seller → manager → CEO, with each hop adding its own story ("by the time it reaches the CEO, it's mostly storytelling"). Everyone's job is to get from input to output fast, with as few stories in between as possible.

**Why it used to take so many people.** Diagram "The handoff disappears": *Marketer → Ticket → Waits → Engineer → Code* versus *Marketer → Code* ("no intermediary"). Every handoff between the person who understands the problem and the person who can change the code adds time and one more interpretation.

**"There are managers, but there are no managers."** Some people manage large teams, but everyone must know their craft and keep "hands on the keyboard"; "pretty much every manager at Coram writes code." Diagram: a tree where only the bottom row builds, versus a flat row of leads and ICs who all build. The CEO goes straight to the person writing the code or the person listening to the customer, not through a chain of managers. He still builds himself and "always has a few agents running". Hiring bar: if you can't build, you don't belong at Coram.

**What engineers do.** Engineers don't disappear; their job changes. A big part of it is building the agents, safeguards and tests that let everyone else ship to production. Diagram "Engineers build the rails everyone ships on": designers, PMs, marketing and finance feed into a box of *Agents · Safeguards · Tests* (labelled "built by engineers"), which feeds production.

**Security when everyone ships.** More people with access means more ways in. Phishing or a bad install on one laptop reaches everything that laptop can reach. The biggest threat is employees' broad access, not malice. Principle: "even if my laptop gets hacked tomorrow, Coram should still be secure." In practice (zero trust): (1) very limited access for everyone; almost nobody has direct access to customer data, so a compromised account reveals little of value; (2) agents scan for security holes 24/7, using open-source cybersecurity models run on Coram's own infrastructure and on every endpoint.

**Removing the waiting.** Before AI, people waited on each other for answers. Coram built a "GTM bot" that holds everything known about every customer and deal and answers anyone in Slack (the CEO can say why a deal was lost in ~30 seconds). AI scores every sales call per rep (did they cover the customer's pain, budget cycle, project timeline). Marketing agents watch the web for signals (for example, new school-district grants) and personalise every email. The common thread is that people decide on their own, with more data, without blocking on anyone, which requires tools that index the whole company's knowledge all the time.

**How fast is fast.** The question isn't "are we fast?" but "are we faster than last time?" 3 months → 1 month → why not 2 weeks → why not 1 week → why not 2 days. "Weeks" gives him indigestion. Measure in days, ideally hours.

**The weekly heartbeat.** When everyone ships and nobody waits, leadership needs another way to see the company: 7–8 numbers reviewed weekly. They are meaningful meetings (an AI judges which meetings count), pipeline generated (by department), pipeline moved to the next stage, revenue, hiring, collections vs expected, and burn vs forecast. Defining "good" needs a model of the business and 6–7 months of measurement per funnel step. Example: 1,500+ hours of sales talk time in 3 months (≈62 days nonstop). Is that good? Only the next question in the funnel tells you. A missed number is a "code red". This is also how he delegates: agree with each leader on goals and the bar, then they own the how and the heartbeat shows weekly whether they're on track. Example bar: everyone in marketing uses "an insane amount of AI" and runs 3 projects in parallel. A failure story: in Q1 2026 Coram missed its sales-hiring goal by 80% because he relied on one person and had no weekly signal on recruiting.

**Hit next month's goal this month.** Everyone in go-to-market has variable pay with a monthly goal, and they are pushed to hit the goal one or two months ahead (for example, December's pipeline in October). They are paid on the current month's goal, so they over-achieve. Sales then finds the pipeline already waiting the next month.

**Close.** Everything shipped is code or hardware, and everything learned comes from customers. When everyone can build, the distance between the two shrinks and there's less storytelling in between.

## Key quotes
1. "Our product designers ship code to production. So do our product managers." (opening)
2. "At Coram, a big part of an engineer's job is building the agents, safeguards and tests that let everyone else in the company ship code to production." (§ So what do the engineers do?)
3. "Even if my laptop gets hacked tomorrow, Coram should still be secure." (§ What happens if someone's laptop gets hacked?)
4. "I still build too. Everything in my job is extremely boring to me except building, so I always have a few agents running, building things." (§ Why it used to take so many people)
5. "If you only check in after 3 months, the miss has already happened. You want to know in a week." (§ How do you know any of this is working?)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 §4 principle 1 "Governed, not dark": humans approve plans, architecture and changes to the factory | Says nothing about approval steps for non-engineers' changes. Safety comes from engineer-built "agents, safeguards and tests" plus zero-trust access. No review or approval process is described. | ⚠️ differs in emphasis: guardrails in place of explicit approval gates (not described) |
| F-001 §4 principle 7 "Isolation by default" (scoped credentials) | Agrees and goes further: least privilege for every person; almost nobody has direct customer-data access; 24/7 security agents on every endpoint | ✅ confirmed (from the human side) |
| Q9 (non-engineers shipping code via agents) | New topic for our docs: first-hand account of designers, PMs, marketing and finance shipping to production | new topic |

## Relevance to our framework
- **Human working hours (main fit).** It shows the "anyone with enough context ships, agent-first" mode in practice, beyond engineers. The pattern we could adopt: **engineers own the rails, not the tickets.** The factory's platform team builds the agents, safeguards and tests (the "rails") that let PMs, designers and ops staff push changes safely in their own sessions. In our terms, human sessions should go through the same verification plane as autonomous runs, not a lighter one.
- **Removing the hand-off queue.** The "marketer → ticket → wait → engineer" chain is exactly the queue an autonomous-dev lane would otherwise absorb. Coram removes it by letting the requester ship directly. For Q9 this suggests a routing rule: small, well-scoped changes by the person who owns the problem go through their own agent session; only work that needs engineering judgment enters the factory backlog.
- **Governance plane.** Zero trust is the precondition for "everyone ships": least-privilege credentials per human *and* per agent, no direct customer-data access, and always-on security agents. This also informs **AMS**: security scanning as a continuous autonomous job.
- **Observability for leaders.** The "weekly heartbeat" (a few outcome numbers, each with a defined "good", with misses treated as code red) replaces status meetings once nobody waits on anyone. It is a model for the factory's management view: outcome metrics per lane rather than activity reports.
- **Caution.** This is a CEO's account with no data on defect rates, review load or incidents from non-engineer changes, and no detail on how designers' and PMs' code is reviewed. The "if you can't build, you don't belong" stance is a culture choice, not a neutral pattern.
