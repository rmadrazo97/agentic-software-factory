# What a "per-outcome" unit really counts: Intercom "Fin AI Agent outcomes" (resolutions, Procedure handoffs, qualifications), Zendesk "About automated resolution tiers" (verified, contained, assisted escalation) and Salesforce "Flexible Agentforce pricing" (Flex Credits per action, $2 per conversation)

> **Source record**
> - **ID:** S-503
> - **Author / org:** Intercom (Help Center, article by Beth-Ann Sher); Zendesk (Help Center); Salesforce (newsroom press release)
> - **Type:** platform/repository (billing docs and a pricing announcement)
> - **Date:** Intercom article living ("updated this week" when read); Zendesk tiers introduced 2026-05-18, article living; Salesforce release 2025-05-15
> - **URL:** https://www.intercom.com/help/en/articles/8205718-fin-resolutions · https://support.zendesk.com/hc/en-us/articles/9570369117338 · https://www.salesforce.com/news/press-releases/2025/05/15/agentforce-flexible-pricing-news/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for Intercom and Zendesk (page text downloaded and checked); Salesforce release read through a fetch-tool summary, its two quotes checked against that summary only. Zendesk's prices per resolution are not on the page (allowance by plan). The current Salesforce pricing page was seen only in search snippets ($2 per conversation, $5 per user per month licence), so those figures are not relied on beyond the release.
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (copyrighted)

## Summary
The three best-known per-unit prices for service agents each count a different thing, and none of them counts "value". Intercom bills **$0.99 per outcome** (once per conversation), and a **resolution** includes the **assumed** kind: the customer simply left after Fin's last answer. Zendesk bills **automated resolutions** against a plan allowance, and since 2026-05-18 only **verified** resolutions count, with an **LLM reading the conversation 72 hours after it started** to decide. Salesforce bills **Flex Credits per action** ($0.10 per action) alongside its older **$2 per conversation**, i.e. a unit of work, not of outcome. Devin's ACU (S-411) is a unit of compute time. For our value report this means a vendor's unit is a billing definition that the vendor controls; it can be quoted as volume, never as proof that the client got value.

## Detailed notes

### Intercom: Fin AI Agent outcomes
- **Price list (chat and email, with Intercom):** $0.99 per **resolution**, per **Procedure handoff** (Fin finishes a configured procedure that ends in a handoff to a person or workflow), per **disqualification** of a prospect and per **self-serve routing**; **$9.99 per qualification** (a prospect matched to criteria and routed to book a call or start a trial). **Fin Voice: $1.99 per outcome**, at most one per call. High-volume pricing through sales.
- **One outcome per conversation**, however many questions or procedures.
- **Resolution definition:** after Fin's last answer, the customer either confirms (a "confirmed resolution", e.g. "Ok thanks") or leaves without asking for more help (an **"assumed resolution"**). A reply to a greeting is not an answer.
- **Reversal:** if a resolved conversation is reopened by the customer for more help, even in a later billing period, the resolution is deducted and not charged.
- **Not billed:** the customer asks for a person; a Procedure fails; Fin escalates on its default logic (e.g. detected frustration) or on workspace escalation rules; spam; outbound messages opened but unanswered; abandoned conversations where Fin gave no answer; a clarifying question left unanswered until the inactivity timeout.
- **Edge cases that are billed:** a frustrated customer who leaves without asking for more help is an assumed resolution and is charged; Intercom's advice is to configure escalation rules so frustration hands off first. If a teammate joins after Fin answered and the customer had not asked for more help, it is still a resolution. If the customer asked for a person but then went inactive while "collect information" was on, it is still marked resolved and charged.
- **Controls:** usage reminders and hard limits in the usage dashboard; no charge when Fin is not live. Every billed conversation can be listed from the performance funnel.
- Intercom keeps its **Resolution Rate** metric (share of conversations resolved without a person) separate from billing.

### Zendesk: automated resolution tiers (from 2026-05-18)
- Automated resolutions are the billing unit for AI agents; the account gets a **resolution allowance** and costs are drawn from it.
- **Three tiers.** *Verified resolution*: the agent resolved the request, the customer did not ask for further help, and the conversation passed verification; **counts against the allowance**. *Contained resolution*: no further help requested, but verification failed; **not counted**. *Assisted escalation*: the AI contributed (collecting data, authenticating, routing) and a person finished; **not counted**.
- **Verification is an LLM** that reads the conversation text when it ends.
- **When a conversation ends:** messaging and email 72 hours after the first message; voice at hang-up.
- No dispute process is described on the page.

### Salesforce: Agentforce Flex Credits (press release, 2025-05-15)
- **Flex Credits:** $500 per 100,000 credits; one Agentforce **action** (e.g. update a record, run a workflow step, resolve a case) uses 20 credits, i.e. **$0.10 per action**. Bought in prepaid packs and tracked in a "Digital Wallet".
- Built **alongside** the existing **$2 per conversation** model, which the release says thousands of organisations use.
- **Flex Agreement:** customers can shift spend between user licences and Flex Credits in either direction.
- New per-user licences give **unmetered** employee-facing agent use per user per month.
- No committed-spend minimum is stated in the release.

### What each unit measures (our reading of the three, plus S-411)
| Unit | Counts | Who decides it happened | Billed when the client got nothing? |
|---|---|---|---|
| Intercom resolution ($0.99) | Customer did not ask for more after Fin's last answer | Vendor rules on conversation events | Yes, in the assumed case (customer gave up) |
| Zendesk verified resolution | Same, plus an LLM judged it resolved | Vendor's LLM | Less often; unverified ones are free |
| Salesforce action ($0.10) | An agent action executed | Vendor metering | Yes: work, not outcome |
| Salesforce conversation ($2) | A conversation | Vendor metering | Yes |
| Devin ACU (S-411) | Active agent compute time | Vendor metering | Yes |

## Key quotes
1. Intercom: "the customer either confirms the answer was satisfactory (confirmed resolution), or exits the conversation without requesting further assistance (assumed resolution)." (Resolution definition)
2. Intercom: "A customer leaving after receiving Fin's answer without requesting further help is counted as an Assumed Resolution and will be charged." (FAQs)
3. Zendesk: "When the conversation ends, an LLM evaluates its text to verify whether the request was satisfactorily resolved." (FAQ)
4. Salesforce: "Flex Credits ensure you only pay for the exact actions Agentforce performs" (release)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Vision §5: A2 Evolve is a "throughput subscription (features/fixes per month)" | Vendors that price per unit spell out in writing what counts, what is reversed and what is never billed; an "outcome" without that list is undefined | ⚠️ A2's unit needs a written counting rule (cf. delivery's "accepted change") |
| Cost: "accepted change" = merged and not reverted in the window | Intercom's reversal rule (resolution deducted if the customer returns, even in a later period) is the same idea | ✅ consistent; supports reversal across periods |
| S-411: none of the coding vendors publishes a typical cost per task | Service vendors publish a price per outcome but define the outcome themselves | ✅ adds the service-side contrast |

## Relevance to our framework
- **(a) Pattern:** **a priced unit with a public counting rule**: what counts, what never counts, a reversal rule across periods, a per-item audit list, and a hard limit. And the warning: "assumed" outcomes (silence counted as success) and vendor-judged outcomes (an LLM decides) inflate the unit.
- **(b) Lightest adoption:** if an offer prices per unit (A2 Evolve, A4 Operate), use delivery's existing **accepted change** as the unit and publish its counting rule in the client's repo: counted only when a person merged it and it stayed unreverted for the window; deducted if reverted later, even in a later month; never counted for auto-closed, abandoned or limit-stopped runs. List every billed change by work-item key in the monthly report, so the client can check each one. No "assumed" or model-judged acceptance.
- **(c) Values:** serves **9 The client owns it** (the rule and the list live in the client's git and tracker) and **8 Protect human attention** (acceptance stays a human merge, not silence). Per-unit pricing strains **6 Autonomy inside bounds** if the unit rewards volume, so it must sit under the existing `maxOpenPRs` and monthly caps.
