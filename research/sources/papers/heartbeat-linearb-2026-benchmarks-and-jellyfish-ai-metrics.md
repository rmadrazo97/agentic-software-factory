# LinearB 2026 Software Engineering Benchmarks Report (full PDF) + Jellyfish "2025 AI Metrics in Review"

> **Source record**
> - **ID:** S-435
> - **Author / org:** LinearB (foreword by Yishai Beeri, CTO); Jellyfish (Nik Albarran, Product Researcher). Both are engineering-analytics vendors
> - **Type:** paper (vendor benchmark report, PDF) + article (vendor blog post)
> - **Date:** LinearB "2026" edition, no date printed (the PDF's asset version timestamp corresponds to 2025-12-09); Jellyfish post 2025-12-22
> - **URL:** https://linearb.io/resources/engineering-benchmarks-report (PDF: https://assets.linearb.io/image/upload/v1765300694/resources/LinearB_2026_Software_Engineering_Benchmarks_Report.pdf) ; https://jellyfish.co/blog/2025-ai-metrics-in-review/
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: LinearB PDF read for methodology, the all-organizations benchmark table, metric definitions, acceptance-rate benchmarks and AI insights 01–06; size/geography tables and the DevEx survey section skimmed. Jellyfish post read in full; its underlying datasets (and the joint study with OpenAI it cites) were not read
> - **Cited in:** —
> - **Agenda:** Q15, F-005
> - **Content policy:** notes only (copyrighted)

## Summary
LinearB benchmarks 8.1M PRs from 4,813 teams (163,820 contributors, 42 countries) at p75, in four bands (Elite = top 10%, Good = top 30%, Fair = top 60%, Needs focus = bottom 40%). It defines the PR-level metrics a factory can compute from its forge (pickup, review, merge, deploy and cycle time; PR size; PR maturity; change failure rate; rework and refactor rate) and adds **Acceptance Rate**: the share of PRs merged within 30 days. Agentic AI PRs are accepted far less often (Elite > 71% vs > 95% for manual PRs), wait 5.3× longer for pickup at p75 (1,055 vs 201 minutes), and are larger (p75 293 vs 157 lines). S-147 already recorded these headline numbers second-hand from a LinearB web page; this record reads the report itself, including the definitions and bands. Jellyfish's year-end post adds cross-company correlations from its platform data: as AI adoption goes from 0% to 100%, PRs per engineer rise 113% (1.36 → 2.9), median cycle time falls 24% (16.7 → 12.7 hours), and the bug-fix share of PRs rises from 7.5% to 9.5%. Together they show which **PR-level numbers vendors actually use** to report AI impact, and that throughput rises while acceptance and review wait get worse.

## Detailed notes

### LinearB: method and benchmarks (pp. 3–9)
- Data: 8,109,244 PRs, 4,813 teams, 163,820 active contributors; anonymized and normalized; p75 aggregation; plus a 2026 "AI in Engineering Leadership" survey for qualitative insight.
- All-organizations Elite thresholds (p75): coding time < 54 min; pickup < 1 h; approve < 10 h; merge < 1 h; review < 3 h; deploy time < 16 h; cycle time < 25 h; merge frequency > 2.0 per dev/week; deploy frequency > 1.2 per service; PR size < 100 changed lines; PR maturity > 89%; change failure rate < 1%; refactor rate < 11%; rework rate < 3%. Needs-focus thresholds include cycle time > 161 h, PR size > 228, CFR > 17%, rework > 8%.
- Definitions: **cycle time** = code → production for one task; **pickup time** = PR opened → first review; **PR maturity** = share of a PR's changes made before it was published; **change failure rate** = share of deploys causing a production failure; **rework rate** = changes to code less than 21 days old (a churn signal, unlike DORA's deployment-based rework rate); **refactor rate** = changes to code older than 21 days.
- **Acceptance Rate** (new): share of PRs merged within 30 days of creation or leaving draft; LinearB says results hold for 7- and 14-day thresholds and no limit. Bands: all PRs Elite > 95%; manual PRs > 95%; **agentic AI PRs Elite > 71%, Good 61–71%, Fair 42–60%, Needs focus < 42%**.
- Agentic AI PRs = PRs created end-to-end by agents (Devin, Copilot coding agent, Codex and others); AI-assisted PRs = human-owned PRs made with AI help; unassisted = no AI.

### LinearB: AI insights (pp. 16–25)
1. **Size:** AI-assisted PRs are 2.6× larger than unassisted (p75 408 vs 157 lines); agentic p75 293, median 89 vs 26.
2. **Pickup and review:** p75 pickup 1,055 min (agentic), 496 (assisted), 201 (unassisted); p75 review 382, 194, 252. Reviewers hesitate to start AI PRs but then review quickly and shallowly; often **no clear owner** pushes the PR to merge. Survey respondents mention "rubber stamping".
3. **Acceptance:** AI PRs 32.7% vs manual 84.4% merged within 30 days.
4. **More agentic adoption does not raise acceptance**; one outlier (high Devin adoption) neared parity. Process maturity, tooling and reviewer confidence matter more than volume.
5. **Acceptance varies by tool and over time** (one agent improving toward the human baseline, another declining).
6. **AI favors new code:** unassisted PRs refactor most (refactor rate p75 0.37 vs 0.22 assisted and 0.17 agentic); agentic PRs show almost no rework of recent code.
- LinearB states correlation does not imply causation.

### Jellyfish 2025 review (blog)
- Platform data from "tens of thousands" of users in "hundreds of organizations" over 12 months (no exact counts).
- Adoption: code assistants 49.2% (Jan) → 69% (Oct), peak 72.8% (Aug); code-review agents 14.8% → 51.4%; almost half of companies have ≥ 50% AI-generated code (20% at start of year); by October just over 20% of companies used AI to review 10–20% of PRs.
- Joint analysis with OpenAI, companies at 0% vs 100% adoption: PRs per engineer 1.36 → 2.9 (+113%); median cycle time 16.7 → 12.7 h (−24%); bug-fix share of PRs 7.5% → 9.5%. Results "vary widely" between organizations; these are cross-company comparisons, not controlled effects.

## Key quotes
1. "Acceptance Rate is the percentage of PRs that get merged within X=30 days of being created (or moved out of draft)." (LinearB p. 11)
2. "AI-generated PRs experience an imbalance in the review process: they wait significantly longer to be picked up" (LinearB, Insight 02)
3. "in AI-generated PRs, there is often no clear owner for the PR who will push to finalize the review and get the PR accepted." (LinearB, Insight 02)
4. "more AI PRs doesn't mean better AI PRs" (LinearB, Insight 04 qualitative insights)
5. "Companies can expect their median cycle time to drop from 16.7 to 12.7 hours – a 24% reduction – when adoption goes from 0% to 100%" (Jellyfish)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-147: agentic PRs wait 5.3× longer (17.6 h vs 3.4 h at p75); acceptance 32.7% vs 84.4%; AI-assisted PRs 2.6× larger | Report: p75 pickup 1,055 vs 201 minutes (≈17.6 h vs 3.4 h, 5.3×); acceptance 32.7% vs 84.4%; assisted 2.6× larger | ✅ confirmed from the primary report |
| F-003 / F-008: every agent PR needs an accountable human | LinearB attributes slow pickup and low acceptance partly to no clear owner | ✅ supports |
| "Rework rate" means the same everywhere | DORA: unplanned deployments fixing user-facing bugs; LinearB: edits to code under 21 days old | ⚠️ two different definitions; name ours explicitly |

## Relevance to our framework
- **(a) Pattern:** report **acceptance rate of factory PRs** (merged within N days ÷ opened) next to **pickup wait** and **change size**: the three numbers that show whether agent output is landing or piling up in front of reviewers.
- **(b) Lightest adoption from existing data:**
  - *Acceptance rate:* factory-opened PRs merged within 14 or 30 days ÷ factory-opened PRs, per lane and agent, from the forge plus the run log (`factory.run`, `factory.agent` on the PR via the run link the service stamps). Closed-unmerged PRs are also the denominator for F-006's "spend on work that never merged".
  - *Pickup wait:* PR ready → first human review, per lane; compare with `maxOpenPRs` to show review load.
  - *Change size:* median and p75 changed lines; the routing ladder already reads size.
  - Use **medians and p75** (LinearB's choice) for skewed time data; band against the client's own onboarding baseline, not vendor bands.
- **(c) Values:** serves *Protect human attention* (pickup wait and acceptance are direct signals of review overload) and *Autonomy inside bounds* (F-006's shadow-mode promotion could use acceptance rate per change class as its agreement score). Strains *Seams, not vendors* only if we adopt a vendor dashboard; computing from the forge keeps the seam.
- **Caution:** both are vendor publications with commercial interest; LinearB's p75 benchmarks and Jellyfish's correlations are not causal, and Jellyfish gives no sample counts.
