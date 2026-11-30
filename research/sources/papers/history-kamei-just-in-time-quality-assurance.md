# A Large-Scale Empirical Study of Just-in-Time Quality Assurance

> **Source record**
> - **ID:** S-250
> - **Author / org:** Yasutaka Kamei, Emad Shihab, Bram Adams, Ahmed E. Hassan, Audris Mockus, Anand Sinha, Naoyasu Ubayashi
> - **Type:** paper (IEEE Transactions on Software Engineering 39(6), 757–773) (folder: `papers/`)
> - **Date:** June 2013 (published online October 2012)
> - **URL:** https://doi.org/10.1109/TSE.2012.70 (author-hosted PDF read: https://sail.cs.queensu.ca/data/pdfs/TSE_ALarge-ScaleEmpiricalStudyOfJust-in-TimeQualityAssurance.pdf)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full paper read as extracted text (tables 1, 6 and 7 partly garbled; their content was taken from the prose)
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted, IEEE)

## Summary
Instead of predicting which files are buggy, the paper predicts which **changes (commits)** will introduce a defect, at check-in time, while the author still remembers the change ("Just-In-Time Quality Assurance"). It uses 14 change features from version control in five dimensions (diffusion, size, purpose, history, experience) and labels defect-inducing changes with the SZZ algorithm (trace bug-fix commits back with `diff` and `annotate`/blame). Across six open-source and five commercial projects, models reach 68% accuracy, 64% recall but only 34% precision, and in an effort-aware setting reviewing the riskiest 20% of changed lines finds 35% of defect-inducing changes. Large, spread-out changes and bug-fix changes are the most consistent risk signals.

## Detailed notes

### Why change level
- File or package predictions are coarse (you still have to find the risky code), do not name an expert (some Mozilla files had up to 155 developers), and arrive too late. A change has one author, is small, and can be checked while fresh.

### The 14 change measures (five dimensions)
- **Diffusion:** NS (subsystems touched, by root directory), ND (directories), NF (files), Entropy (how evenly the modified lines spread across files, normalised).
- **Size:** LA (lines added), LD (lines deleted), LT (lines in the files before the change); relative churn (LA/LT, LT/NF) used in models.
- **Purpose:** FIX, whether the change fixes a defect, found by keywords ("bug", "fix", "defect", "patch") and defect IDs in commit messages.
- **History:** NDEV (developers who previously changed the touched files), AGE (average time since those files last changed), NUC (number of unique last changes to the files).
- **Experience:** EXP (author's prior changes), REXP (prior changes weighted by recency), SEXP (author's prior changes to the touched subsystems).

### Labelling with SZZ
- Find bug-fix changes from commit-message keywords and defect IDs, confirm them in the bug tracker, then take the lines the fix modified and use `annotate` on the previous revision to find the change that last touched them; that change is labelled defect-inducing. One commercial project used manual root-cause data instead; two projects used an approximate variant.
- Threat noted: SZZ misses defects whose fixes do not mention a bug ID or keyword.

### Results
- **RQ1 (prediction):** 68% average accuracy, 64% recall; precision was 34% (the conclusion states it), and accuracy and precision fall as the share of defect-inducing changes falls.
- **RQ2 (effort-aware, effort = lines changed):** reviewing 20% of total effort finds 35% of defect-inducing changes.
- **RQ3 (what makes a change risky):** in open-source projects, the number of files (NF), relative churn and being a bug fix (FIX) increase risk, while a longer time since the files last changed (AGE) decreases it. In commercial projects, NF and relative churn increase risk and NDEV (many past developers on the files) also increases risk; diffusion matters consistently. Results differ between project types and between the plain and effort-aware models, so factors must be calibrated per project.
- Threats: other factors not measured (e.g. refactoring type, core vs. peripheral developer); lines changed is only a lower bound on review effort.

## Key quotes
1. "developers can review and test these risky changes while they are still fresh in their minds (i.e., at check-in time)." (Abstract)
2. "using only 20 percent of the effort it would take to inspect all changes, we can identify 35 percent of all defect-inducing changes." (Abstract)
3. "A change that fixes a defect is more likely to introduce a new defect" (§3, Purpose dimension)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Onboarding 1b: "huge PRs, no tests with changes, frequent reverts, hotspots" are bad practices | Large and widely spread changes are consistently riskier; bug-fix changes are riskier; the paper does not study tests-with-changes or reverts | ✅ for change size and spread; ❌ not in source for tests and reverts |
| Spec: merge tiers use fixed checks (paths, size, status checks) | The size and diffusion measures here are fixed, computable checks with evidence behind them; files touched and subsystems touched are as predictive as lines | ✅ supports adding files/areas-touched to size checks |

## Relevance to our framework
- **(a)–(d) in brief:** (a) a per-change risk baseline in onboarding step 2b; (b) "subsystem" = an app or area from the `apps` map, so NS becomes "apps touched"; (c) a change touching several apps is the high-diffusion case and deserves the multi-app flow; (d) git and commit messages only.
- **Compute at onboarding (a per-commit baseline):** for the last N months, the distribution of each change measure (files, directories, areas/apps touched, entropy, lines added/deleted, fix flag from messages) plus an SZZ-style estimate of which commits later needed a fix. This yields the client's "typical change" and the share of fix commits and fix-inducing commits, i.e. a defect baseline before the factory starts (complements DORA change fail rate, S-252).
- **Feed policy:** `Policy.mergeTiers.*` should bound diffusion as well as lines (files touched, areas or apps touched), calibrated from this client's own distribution, e.g. auto-merge only below the client's median spread. Bug-fix changes, which are riskier, should not get a faster tier just because they are small.
- **Feed skills:** the change-planning skill should split work into small, low-spread changes (the "keep the good practice" direction); the review skill can rank a batch of PRs by change risk so scarce human review goes to the riskiest first (F-003: review capacity is the limit).
- **Feed learning:** SZZ over the factory's own merged PRs gives a factory-specific "fix-inducing rate" per lane and per skill version, a direct quality metric for the factory itself.
- **Stack-agnostic:** all 14 measures come from git and commit messages; only the fix-detection keywords and the bug-ID pattern need per-client configuration, which the history skill can detect from the messages.
- **Caution:** precision is low (34%), so risk scores should route attention (raise review), never block or auto-approve on their own.
