# Artificial Intelligence in the Firm: Bottlenecks in Software Production

> **Source record**
> - **ID:** S-079
> - **Author / org:** Fiona Chen and James Stratton (Harvard University; job-market paper, data partner Jellyfish)
> - **Type:** paper (working paper, not peer-reviewed)
> - **Date:** current version 2026-11-19 (first version 2026-01-07)
> - **URL:** https://fion.ac/jellyfish.pdf (press coverage: https://complexdiscovery.com/harvard-researchers-find-ai-coding-agents-shifted-the-bottleneck-to-code-review/ ; HN discussion is S-080)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for abstract, introduction, model implications, review-bottleneck results and conclusion; 🟡 the econometric appendices, robustness tables and the full interview appendix were skimmed, not read in full
> - **Cited in:** —
> - **Agenda:** Q9
> - **Content policy:** notes only (copyrighted)

## Summary
The largest empirical study so far of what happens inside firms when AI coding agents arrive. Using Jellyfish data (445M work events from GitHub, Jira and Google Calendar; 720,542 workers; 655 firms; Jan 2021–Aug 2026) and a staggered difference-in-differences design on adoption timing, it finds that agents raise **intermediate code output** a lot (PRs opened +35.7%) but **final output** much less (Jira issues resolved +13.7%, borderline significant) and have no detectable employment effect. **Code review is the bottleneck**: after agent adoption, time from PR submission to merge rises 56.1%, both waiting in the backlog (+59.9%) and in active review (+58.5%), with more comments per PR. AI review tools are widely adopted (79.1% of firms) but humans still write most reviews. A calibrated model shows firms shifting labour from coding to review, and that long-run gains depend on whether review productivity keeps pace with coding productivity. This is the strongest quantitative grounding for designing a factory around human review capacity.

## Detailed notes

**Data and design**
- Jellyfish engineering-analytics data: version control (GitHub), issue tracking (Jira), calendars, and AI tool usage (GitHub Copilot, Cursor, Claude Code); linked to LinkedIn employment records (Revelio Labs). 21 qualitative interviews (engineers, managers, PMs).
- Two "generations": AI coding assistants (from late 2022) and AI coding agents (from late 2024); agent and AI-review adoption detected from GitHub signals (bot accounts, commit/PR signatures).
- Staggered diff-in-diff on firm adoption timing (procurement, security and legal approval lengths vary across firms). Sample: mostly medium-to-large established firms; effects measured 12–16 months after adoption.
- Model: production has two stages, **code writing and code review**, with complementary labour. AI raises coder productivity (more code to review) and can lower code quality entering review (more review effort per unit). Both create a review bottleneck. A share of review can only be done by seniors, which defines a **"review ceiling"**: senior review capacity caps output growth.

**Results: output**
- Assistants, 12 months after adoption: lines of code +30.4%, commits +16.8%, PRs +20.9%; issues resolved −1.5%, epics +3.4% (near zero).
- Agents: lines +44.0%, commits +36.0%, PRs opened +35.7%; issues resolved +13.7% (borderline significant; increases above 30.7% ruled out), epics +18.0%. No change in predicted issue size (LLM-labelled and supervised-learning estimates).
- Employment: no significant effect (assistants +3.0%, agents −2.6%; ranges reported). No significant effect by seniority.
- Engineers spend 30–40% of time writing code; the rest is complementary work (planning, review, testing).

**Results: the review bottleneck**
- Reviewers mostly review code they are familiar with (82.8% vs 17.2% if random). Senior authors are mostly reviewed by seniors (75.7%) vs 32.8% for junior authors.
- After agent adoption: submission-to-merge time +56.1%; backlog wait +59.9%; active-review time +58.5% (consistent with lower review productivity); share of PRs with at least one review comment +13.1%; comments per PR +38.6%. No significant effects for assistants.
- AI in review: as of July 2026, 79.1% of firms had used AI review tools, but only 23.3% of review comments were AI-generated and 10.8% of PRs got at least one AI comment.
- Interview: on one project only one senior engineer could approve changes and could review the interviewee's code once a week; after outages from AI-generated commits, the firm added a rule requiring senior approval for AI-generated code, creating more review bottlenecks.

**Model estimates and simulations**
- Agents raise coding productivity by 73.7% and slightly lower review productivity (−7.0%); firms shift labour: coding −22.7%, review +43.4%.
- With product-demand elasticity at the literature mean (2.27, below the 3.68 threshold), the model predicts output +16.1% and employment −13.2% once firms adjust.
- Five-year scenarios: if review productivity stays fixed, output +57.8% by 2031 then levels off as the review constraint binds (employment −10.3%); if review productivity keeps pace with coding, output +341.4% and employment −76.2%.

**Conclusions and caveats**
- Intermediate metrics (LOC, commits) overstate AI gains; measure the whole production process.
- Gains require complementary organisational investment: as one stage speeds up the bottleneck moves and labour must be reallocated toward it.
- Caveats: short-run, partial-equilibrium; sample skews to established firms; working paper, not peer-reviewed. The authors note the data partner reviewed the manuscript only for proprietary-information disclosure.

## Key quotes
1. "AI substantially increases code output but has small effects on final software output and no detectable effect on employment. Code review becomes the bottleneck." (Abstract)
2. "After some outages that were caused by AI-generated commits, there were also new rules requiring senior engineer approval for AI-generated code, which created even more review bottlenecks." (Introduction, interview)
3. "As one stage of production speeds up, the bottleneck shifts to another, and labor must be reallocated towards it." (Conclusion)
4. "only 23.3% of all review comments are generated by AI, and only 10.8% of pull requests receive at least one AI-generated comment." (Section 5, AI in review)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 principle 11 / docs/01-vision: "attention is the true bottleneck" | Measured: review (especially senior review) is the binding constraint after agent adoption; merge time +56.1% | ✅ confirmed with firm-level data |
| Press coverage (complexdiscovery) numbers: merge time +49% (3.45 days on 7.03), 718 firms | Those match an earlier (August 2026) version; the current version (19 Nov 2026) reports +56.1% and 655 firms | ⚠️ cite the current version's numbers |
| Otherwise | Review ceiling set by senior reviewer share; labour shift from coding to review | New topic (Q9) |

## Relevance to our framework
- **All three ways of working** compete for the same scarce resource: senior human review. The factory's throughput is set by the **review ceiling** (senior reviewers ÷ share of changes requiring senior review), not by agent capacity.
- Design implications: size autonomous queues to review capacity; measure issues/epics delivered, not PRs or LOC; plan for **reallocating human hours toward review and planning**; avoid single-approver chokepoints and blanket "senior approval for all AI code" rules (the interview shows they compound the bottleneck); invest in reducing the share of changes that need senior review (risk tiers, verification, see S-077).
- Useful client-facing evidence for why a factory needs an explicit review-capacity plan, and for setting expectations on ROI.
