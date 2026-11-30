# How Nubank refactors millions of lines of code to improve engineering efficiency with Devin (+ "Devin's 2025 Performance Review")

> **Source record**
> - **ID:** S-507
> - **Author / org:** Cognition (Devin); customer story about Nubank; annual review by "The Cognition Team"
> - **Type:** article (vendor case study + vendor blog post)
> - **Date:** case study undated (project 2023–2024); performance review 2025-11-14
> - **URL:** https://devin.ai/customers/nubank · https://cognition.com/blog/devin-annual-performance-review-2025 (redirected from cognition.ai)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (both pages downloaded as text; figures and quotes checked). Neither gives raw data; most customers in the review are unnamed.
> - **Cited in:** —
> - **Agenda:** Q15
> - **Content policy:** notes only (copyrighted)

## Summary
Cognition's flagship case study is a model of how agent vendors report value, including its footnoted method. Nubank delegated a huge, repetitive ETL migration (about 100,000 data-class implementations, planned at 18 months across 1,000+ engineers) to Devin and reports **8–12× "efficiency"** and **20×+ cost savings**. Both numbers are defined: efficiency compares typical engineer hours per migration task with the engineer hours spent **prompting and reviewing** Devin on the same task, so review is counted; cost compares Devin's running cost with an engineer's hourly cost, **only on the delegated scope**. The headline says 8× in one place and 12× in another. The 2025 review is more balanced: Devin is "senior-level at codebase understanding but junior at execution", best at clearly specified 4–8-hour tasks with verifiable outcomes, its PR merge rate rose from 34% to 67%, and it does worse on ambiguous work and mid-task changes. Together they show a credible pattern (per-task hours with review included, on a well-defined task class) and the usual weaknesses (best-case selection, vendor-defined units, setup costs not counted, anonymous customers).

## Detailed notes

### Nubank case study
- **Scope:** splitting an 8-year-old, multi-million-line ETL monolith into sub-modules; one of Nubank's most critical projects for 2023–2024. Each migration meant tracing imports, several refactoring steps and edge cases. Without Devin: a multi-year effort spread over 1,000+ engineers, expected 18 months.
- **Approach:** a "small, fixed cost" to teach Devin the sub-tasks (amount not given); engineers supplied examples of earlier manual migrations, some used to **fine-tune** Devin and the rest kept as a **benchmark set**; Devin wrote its own helper scripts (e.g. detecting a data class's country from its file path); a person manages the project and approves Devin's changes; engineers review, adjust and merge.
- **Reported results:** task completion scores roughly doubled after fine-tuning; about 4× faster per task (about 40 → 10 minutes per sub-task); Data, Collections and Risk units completed migrations "in weeks instead of months or years".
- **Headline metrics and their definitions (from the page's own footnotes):**
  - *8–12× efficiency gains*: typical engineer hours per data-class migration task vs total engineer hours spent prompting and reviewing Devin's work on the same task. (The banner says 8×, the overview says 12×.)
  - *Over 20× cost savings on the scope delegated to Devin*: cost of running Devin vs the hourly cost of an engineer doing the task; driven by speed and Devin's cost relative to engineer time; it excludes the value of finishing months early.
- **Not stated:** the teaching/fine-tuning cost, platform fees, rework after merge, defect rates, or how many tasks fell outside the delegated scope.

### "Devin's 2025 Performance Review" (2025-11-14)
- Devin has merged "hundreds of thousands of PRs" at thousands of companies (Goldman Sachs, Santander and Nubank named).
- Cognition first tried a competency matrix and gave up: Devin is senior at understanding code, junior at execution.
- **Best fit:** clear upfront requirements and verifiable outcomes, about 4–8 hours of junior work; migrations, static-analysis vulnerability fixes, unit tests, small tickets.
- **Year-on-year (vendor metrics):** 4× faster problem solving, 2× more efficient resource use, **PR merge rate 67% vs 34%** a year earlier.
- **Customer examples (mostly unnamed):** one large organisation saved 5–10% of total developer time on security fixes; another 30 → 1.5 minutes per vulnerability (20×); a large bank's ETL files 3–4 h vs 30–40 h (10×); a Java version migration 14× less time; test coverage typically 50–60% → 80–90%; EightSleep 3× as many data features and investigations; Litera +40% test coverage and 93% faster regression cycles; Devin pushed about a third of the commits on Cognition's web app; documentation for 400,000+ repositories at a bank.
- **Admitted weaknesses:** cannot take an ambiguous project end to end; needs specifics for visual design; outcomes that are not easily verifiable need extra human review (test logic, its code reviews); performs worse when requirements change mid-task; engineers must learn to scope work up front.

### Weak points of this style of value reporting (our reading)
- **Unit chosen by the vendor** (per delegated task), on the task class where the agent is strongest; no portfolio-level effect on the whole team's output.
- **Fixed costs left out** of the ratio (teaching, fine-tuning, project management).
- **Ratios without denominators** ("hundreds of thousands of PRs"; merge rate without task mix).
- **Inconsistent headline** (8× vs 12×).
- On the plus side: **review hours are inside the efficiency denominator**, and the method is written down next to the number.

## Key quotes
1. "This is calculated by comparing the typical engineering hours required to complete a data class migration task against the total engineering hours spent prompting and reviewing Devin's work on the same task." (Nubank, results footnote)
2. "Over 20x cost savings on scope of the migration delegated to Devin" (Nubank, results)
3. "Devin is senior-level at codebase understanding but junior at execution." (Performance review, how we evaluated)
4. "When outcomes aren't straightforwardly verifiable, additional human review is necessary." (Performance review, areas for improvement)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Cost: review minutes per accepted change are a second input beside model cost | Nubank's efficiency ratio includes prompting and review hours in the denominator | ✅ consistent: credible vendor reports count review |
| F-003: review capacity is the limit | Cognition says unverifiable outcomes need more human review and the agent is best on verifiable tasks | ✅ consistent |
| Vision §5: A3 Modernize priced per repo or per module | The strongest published agent results are on repetitive migrations with a fixed per-item recipe | ✅ supports per-item pricing for migrations, with teaching cost stated separately |

## Relevance to our framework
- **(a) Pattern:** **a per-task-class efficiency ratio whose denominator includes the human hours spent prompting and reviewing, published with its method in a footnote**, and an honest list of where the agent is weak.
- **(b) Lightest adoption:** in a client's value note (S-505), report per task class (e.g. dependency updates, migrations) the factory's accepted changes, review minutes per accepted change (cost design) and the client's own "before" hours **only if measured by the same rule** (delivery); state fixed costs (onboarding, skill writing) as their own line, never folded into a ratio; print the counting rule under each number. Never quote a vendor's multiplier (8×, 20×) as an expectation.
- **(c) Values:** serves **8 Protect human attention** (review time is part of every efficiency claim) and **9 The client owns it** (numbers come from their git and tracker). Reporting only the best task class would strain honesty; the note lists all lanes.
