# Productized "unlimited requests" development subscriptions: AgentFirst, Codirity and Autive pricing pages and FAQs, Figue "Best unlimited development subscriptions in 2026" (comparison of 11 offers), and GitStart's "only pay for code you merge" listing

> **Source record**
> - **ID:** S-524
> - **Author / org:** AgentFirst (AI development subscription); Codirity (operated by BOMAU LLC, remote); Autive (Kulp Labs Private Limited); Guillaume Tran (Figue, a French dev-subscription seller that compares its own offer); GitStart (AI-plus-human pull-request service, Product Hunt listing)
> - **Type:** platform/repository (vendor pricing pages and FAQs) + one comparison article
> - **Date:** pages living, read 2026-11-30; Figue article published 2026-09-22, updated 2026-11-27, prices checked 2026-09-22
> - **URL:** https://goagentfirst.com/ (+ https://www.codirity.com/, https://www.autive.io/, https://www.figue.ai/en/blog/best-unlimited-development-subscriptions, https://www.producthunt.com/products/gitstart)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: AgentFirst and Codirity FAQs read from the pages' own structured data (downloaded HTML); AgentFirst's tier table is rendered by script and only "from $4,900 / mo" plus add-on prices were readable. Autive, Figue and the GitStart listing read through a fetch-tool summary. GitStart's own site shows no prices; its per-PR rates were not found. A search snippet quoting Codirity at $3,995/month did not match the live page ($800/month), so only the live figure is recorded
> - **Cited in:** —
> - **Agenda:** Q12, Q4
> - **Content policy:** notes only (copyrighted)

## Summary
The most visible published pricing for small "AI-accelerated" dev shops is the **design-subscription model applied to code**: one flat monthly fee, unlimited queued requests, **one active task at a time** (more parallel slots cost more), pause or cancel any month, client owns code and accounts. Prices for software work run from **$800/month** (one senior engineer, Codirity) through **$1,999** (Autive) and about **€2,000–€4,900** (Figue's 11-offer comparison) to **from $4,900/month** (AgentFirst, AI agents and automations). The real unit is the **concurrency slot** ("workstream"), not the request. AgentFirst makes **BYOK the default with no token markup**, sells "we cover all LLM bills" as a **$1,997/month add-on**, and says it caps concurrent clients per engineer. GitStart, at the other end, sells per pull request: "only pay for code you merge". All are self-descriptions with no audited delivery data; several firms give no address.

## Detailed notes

### AgentFirst (AI agents, automations and integrations for non-technical founders and operators)
- **Price:** "From $4,900 / mo. Pause anytime." Tiers Starter (one active workstream), Pro (two, plus Slack), Enterprise (dedicated capacity); tier prices beyond the entry figure were not readable.
- **Unit = workstream:** "one stream of our active attention" (a build, a fix, a scoping conversation, a deployment). Unlimited briefs are queued in priority order. **Extra parallel slot: $1,500/month each**, stackable.
- **Add-ons:** "Unlimited Tokens ($1,997 / mo, we cover all LLM bills)"; voice/realtime unlimited $2,997/month; design subscription $2,990/month; managed hosting and monitoring from $299/month; security and compliance pack from $500/month; AI Ops Audit **$1,997 one-time, credited toward the first month**; team training $2,497; Zapier/Make migration from $3,500; rescue job $499; priority queue jump $499.
- **Model costs:** BYOK is the default; "You see and pay every model bill directly. We do not mark up tokens or hide vendor costs."
- **Terms:** month to month, no notice; pause up to three months a year (31-day cycle, unused days kept); unlimited revisions; one named lead engineer plus reviewers; "We cap concurrent clients per engineer to protect ship velocity." Every brief gets a rough estimate first. First production ship 4–7 days (Pro), 7–12 (Starter).
- **Ownership:** built in the client's stack and accounts; on cancel the client keeps everything plus spec docs, walkthrough videos and admin access. Work lives outside the client's codebase by default (n8n, Make, Zapier or standalone services). DPA signed; data stays in the client's perimeter.

### Codirity (software and AI automation, one senior engineer)
- **Standard: $800/month flat**, one plan (also in the page's structured data). One active task; next starts when it ships; most tasks in a few days, larger builds in milestones.
- A task is "a single focused piece of work": an automation, an integration, a tool or a fix. Ongoing fixes to things it built are part of the subscription.
- **Guarantee:** cancel in the first 7 days, 50% back. Pause when the queue is empty; board, code and history kept.
- **Fit test it states openly:** with 40 hours a week of work, hire; with 5–15, the subscription is cheaper. Anchor used: median US software developer pay $135,980 (BLS), about $195,000 employer cost, vs $9,600 a year of subscription.
- "The AI drafts; we own what ships": nothing reaches the repo that a senior engineer has not read and signed. Repos, cloud and credentials stay in the client's accounts. Who pays for LLM calls is not stated.
- Out of scope: native mobile, ongoing operations staffing, hardware, work needing a full-time team.

### Autive (Kulp Labs)
- **Autive Pro: $1,999/month**, single plan: unlimited requests, revisions and projects; three strategy calls a month; client portal and manager; code and IP owned by the client.
- One request at a time; simple tasks in hours, larger up to 72 hours (FAQ: 1–3 business days); big builds in weekly deliverables.
- 50% refund if cancelled in the first two weeks; pause up to three months. Anchors against a senior full-stack hire at "$10,000+/mo + equity" (FAQ says $8,000–15,000/month). Model and hosting costs not addressed.

### Figue comparison (11 offers, prices checked 2026-09-22; author sells one of them)
- Entry prices per month: Creative Corner €1,125 (design/Webflow only); XHTMLTEAM $1,499; Zanubio €1,499; Unlimited Dev £995 (web) to £3,195 (full stack, 2 slots); Figue €1,990 per slot (a request waiting on the client frees the slot); AsyncForge €2,000; Draftss $2,780; Flowlyn €2,800 (one senior developer); Awesomic $2,995; Synerium €4,880 (12-month term, 2 parallel tasks); PoketDev $5,995 ($4,995 yearly).
- **Every offer limits concurrency to one active task**, two on higher plans; Designjoy ($4,995/month, design) is named as the model's origin.

### GitStart (Product Hunt listing)
- Listing tagline: "only pay for code you merge"; claims a 98% merge rate. Hybrid of AI and senior developers delivering pull requests. No price or per-PR rate was found on its site.

## Key quotes
- "We do not mark up tokens or hide vendor costs." (AgentFirst FAQ, BYOK)
- "We cap concurrent clients per engineer to protect ship velocity." (AgentFirst FAQ)
- "If you have forty hours a week of engineering work, hire" (Codirity FAQ)
- "only pay for code you merge" (GitStart, Product Hunt listing)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision §5: A2 Evolve as a "throughput subscription (features/fixes per month)" | The market's subscriptions do not promise a count per month; they sell **concurrency** (one active task or workstream) with an unlimited queue, and add slots for more | ⚠️ differs: the unit sold is a slot, not a count |
| Model access: "our fees are never indexed to token spend"; the client owns the model account | AgentFirst onboards onto the client's model accounts by default, with no markup; paying the LLM bill is a separately priced add-on | ✅ consistent (one market example) |
| Operator model: intake unit is changes reviewed per operator per week; new client only when there is room | AgentFirst caps concurrent clients per engineer; all offers cap active tasks per client | ✅ consistent in spirit |

## Relevance to our framework
Informs vision §5 (A2 Evolve, A4 Operate shapes), the operator model's intake rule and Q12's "why not just buy seats or a dev subscription".
- **(a) Pattern:** flat monthly fee priced per **concurrency slot**, unlimited queue, pause any month, BYOK by default, a credited paid entry audit, and an honest "hire instead if you have 40 hours a week" fit test. This is the price solo founders already see for "AI-accelerated senior engineer on tap": roughly **$800–$5,000 a month**.
- **(b) Lightest adoption:** express A2 Evolve as **review slots**: one slot = the number of open factory pull requests we review at once (`maxOpenPRs`, already in F-003), with an unlimited client queue behind it; more slots cost more; pause when the queue is empty. Credit the Readiness Assessment fee against month one. The model account stays the client's (model access), so no token line appears on our invoice. No new component: the slot is the existing `maxOpenPRs` setting.
- **(c) Values:** serves *protect human attention* (price follows review capacity, not output volume), *the client owns it* (BYOK, client accounts) and *thin by default*. Strains *autonomy inside bounds* only if a client buys more slots than reviewers can serve; the operator model's intake rule must still gate slot sales. Our differentiator vs these offers is evidence and governance per change, which they do not publish.
