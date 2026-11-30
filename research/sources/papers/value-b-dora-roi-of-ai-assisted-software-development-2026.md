# DORA ROI of AI-assisted Software Development (v. 2026.1)

> **Source record**
> - **ID:** S-505
> - **Author / org:** DORA (Google LLC; Google Cloud), report v. 2026.1, with an online calculator
> - **Type:** paper (practitioner report, 54 pages)
> - **Date:** 2026 (citations retrieved February 2026; version 2026.1)
> - **URL:** https://services.google.com/fh/files/misc/dora-roi-of-ai-assisted-software-development-2026.pdf (calculator: https://dora.dev/ai/roi/calculator, not opened)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (PDF downloaded and converted to text; the chapters on value, investment, ROI, roadmap and long-term ROI read in full; the acknowledgments and the appendix calculator screenshots skimmed). The interactive calculator was not opened.
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (report licensed CC BY-NC-SA 4.0; non-commercial terms, so we keep notes and short quotes)

## Summary
Google's DORA team gives the most complete public template for an AI-coding ROI case, and it is unusually frank about its weak links. ROI = (value − investment) ÷ investment, over **one year**. **Investment** = direct hard costs (licences, per-user token/API costs, training, infrastructure) **plus a "J-Curve cost"**: a planned productivity dip of 15% for three months in the sample, modelling the learning curve, the **"verification tax"** of reviewing generated code, and pipeline adaptation. **Value** = time saved, counted not as cost cut but as **"headcount reinvestment capacity"** (hiring avoided), plus revenue from extra features and **minus an "instability tax"** (more change failures × recovery time × cost of downtime). It warns against double counting, says time saved is not money saved, recommends no headcount cuts, and asks for conservative/base/optimistic scenarios with multipliers on value and cost. Its sample: 500 engineers, $8.4M first-year investment, $11.6M value, 39% ROI, payback about eight months, explicitly "a high-uncertainty estimate meant to spark a conversation".

## Detailed notes

### Executive summary and business case
- **AI is an amplifier:** it magnifies strengths and dysfunctions; greatest returns come from the platform, workflows and team alignment, not the tool. Code is "often seen as a liability, not an asset", and generating more without oversight raises verification overhead and debt.
- **Baseline first:** it is hard to measure impact without a "before"; measuring at all matters most.
- **J-Curve:** most organisations will see a temporary dip and instability: the learning curve, the **verification tax** (reviewing output for trust and hallucinations, and the larger volume of code to review), and **pipeline adaptation** (testing and approvals must scale). Depth and duration are unpredictable. DORA's throughput and instability metrics (lead time, change failure rate) are the early-warning system.

### Value framework (five pillars, increasingly hard to measure)
Cost efficiency → productivity → developer experience → user experience → business growth. The further right, the weaker the link to engineering and the harder the measurement. Developer experience should be measured with surveys and attrition, not productivity proxies.
- From the 2025 DORA report (already recorded separately): more than 80% of respondents perceived higher productivity; AI adoption associated with higher throughput, individual effectiveness, team performance and code quality, **and with higher delivery instability**; burnout and friction did not fall: "the friction moves" to verification.
- **Cost savings happen only when AI replaces work no longer needed;** saved effort is usually reinvested, so there is "no direct cost savings at first sight". Savings show up as hiring avoided, lower attrition, possibly infrastructure.

### Value model and formulas
- Leading indicators (productivity, DX, UX) precede lagging ones (cost, revenue).
- **Headcount reinvestment capacity** = staff × fully loaded salary × **net** time saved (time saved minus time lost to instability). Sample salary $176k → about $11M.
- **Revenue from extra features** = (target − current features) × idea success rate (about one third, citing A/B-testing research) × revenue impact per success (calculator suggests a conservative 0.01–1%) × portfolio revenue. Example: $100M revenue, six extra features, 33%, 0.5% → almost $1M.
- **Instability tax** = (current deploys × current CFR × recovery hours × cost/hour) − (target deploys × target CFR × recovery hours × cost/hour). Example: 50 → 56 deploys, CFR 5% → 6%, 4 h, $100k/h gives **−$344k**. The total can be negative.
- **Retention** (replacing a developer costs 1.5–2× salary) is excluded from the calculator as too variable, kept as a qualitative argument.
- **Total value** = reinvestment capacity + feature revenue + downtime revenue/costs avoided ≈ **$11.6M** per year in the example.
- **Honesty notes:** avoid double and triple counting (an hour saved cannot both avoid a hire and ship revenue in full); revenue lift "is speculative and may be challenged by a CFO"; levers differ in "solidity" and can be zeroed out.

### Investment (TCO) model
- **Direct hard costs** = ((licence + additional AI costs + training) × staff) + extra infrastructure. Sample inputs: licence **$250**/user/yr; additional AI (API/token) costs **$80**/user/yr; training **$9,600**/user/yr; 500 FTE; infrastructure **$100,000** → **$5,065,000**.
- **J-Curve cost** = staff × salary × dip × (months ÷ 12). Sample: 500 × $176k × 15% × 3 months → **$3,300,000**.
- **Indirect, not modelled as cost:** ongoing maintenance and monitoring (model drift, API updates); the **verification tax**, which shows up as fewer deployments and longer lead time. Mitigations: non-optional checkpoints, pre-commit hooks and static analysis, automated testing, AI-assisted review, better context.
- **First-year investment** = hard costs + J-Curve cost = **$8,365,000**.
- Inference cost per query fell about 280× (Nov 2022 → Oct 2024, citing Stanford AI Index), so "the true financial burden of adoption has shifted to governance cost".

### ROI, payback and scenarios
- First-year benefit = return − investment = $3.3M; **ROI 39%**; payback = investment ÷ first-year return ≈ 0.7 years (eight months). Rules of thumb given: 6–9 months payback for agile teams, 12–18 months acceptable for large governed rollouts; Google Cloud customers' averages are quoted (727% three-year ROI, eight-month payback) from Google's own marketing study.
- Productivity gains cited at 35–40% on simple greenfield tasks and often 10% or less on complex brownfield code (Stanford software-engineering productivity research).
- **Scenarios:** conservative (value × 0–1, e.g. 0.8; cost × >1, e.g. 1.5 for hidden integration and review bottlenecks); base (1.0/1.0); optimistic (value × 1.2; cost × 0.8).
- Year two is claimed to compound "exponentially" as agents scale; no data is given for that claim.

### Roadmap and leading indicators
- Invest in the context layer (platform, data, machine-readable docs) and in people (verification, context engineering) before expecting returns.
- **Leading metrics:** experiment frequency and deployment frequency; **stability gauge:** change failure rate and rework. Velocity should solve user problems "rather than just increasing the frequency of code commits or pull requests".

## Key quotes
1. "Treat these calculations as a high-uncertainty estimate meant to spark a conversation, rather than a rigid mathematical formula." (Identify the value drivers, note on methodology)
2. "Crucially, we are not assuming that when we save time in software development we are saving the cost for this development effort." (Convert reclaimed hours)
3. "When we are doing this, it is important not to double and triple count values." (Identify the value drivers)
4. "Please note that the outcome of this calculation may also be negative due to the 'instability tax.'" (User experience / downtime)
5. "A realistic cost model must look beyond the price of software licenses to include infrastructure, enablement, and the temporary disruption to existing workflows." (Quantify your AI investment)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Delivery: "Speed is never shown without stability"; change fail rate sits beside lead time | DORA pairs throughput with instability and subtracts an instability tax from value | ✅ confirmed |
| Cost: "Not counted: sandbox hosts, the telemetry plan, our fee"; detail view says so | DORA's investment side adds licences, token costs, training, infrastructure and a J-Curve cost; tokens are the smallest line in its sample ($80 of $9,930 per user per year) | ⚠️ for an all-in monthly figure our "model $ per accepted change" is one line of several; training and the dip are missing |
| F-003: review capacity is the binding constraint | The "verification tax" (review of more generated code) is named as a main cost and shows up as longer lead time | ✅ consistent |
| Our arithmetic, not DORA's: DORA's $80 per user per year of AI usage cost | S-413 (Jellyfish) puts the median developer at about $52 a month of tokens, the 90th percentile at about $691 a month | ⚠️ DORA's sample token line is far below agent-heavy use; an agent factory must enter its own figure |

## Relevance to our framework
- **(a) Pattern:** **two-ledger ROI with the dip and the verification tax on the cost side, time saved counted as capacity (not cash), an instability tax subtracted from value, and three scenarios**, each lever labelled by how solid it is.
- **(b) Lightest adoption:** for a small client, keep ROI out of the weekly heartbeat and put a one-page **quarterly** value note in the client's repo: (1) all-in cost actuals: our fee + model spend (run log) + seats + hosts + review minutes × the client's own hourly rate; (2) delivered volume (accepted changes) and stability (change fail rate) against the onboarding baseline; (3) capacity framed as "work done that the team did not have to do", never as cash saved; (4) a conservative/base range rather than one number. The onboarding assessment states the expected dip in the first month so it is not read as failure.
- **(c) Values:** serves **8 Protect human attention** (review is a named cost, not hidden) and **9 The client owns it** (the note uses the client's numbers, in their repo); **1 Thin by default**: a document from data the factory already records, no new metric store.
