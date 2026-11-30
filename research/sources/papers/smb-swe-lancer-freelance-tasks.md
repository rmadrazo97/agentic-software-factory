# SWE-Lancer: Can Frontier LLMs Earn $1 Million from Real-World Freelance Software Engineering?

> **Source record**
> - **ID:** S-541
> - **Author / org:** Samuel Miserendino, Michele Wang, Tejal Patwardhan, Johannes Heidecke (OpenAI)
> - **Type:** paper (arXiv preprint)
> - **Date:** 2025-02-17 (v1); v4 2025-05-29
> - **URL:** https://arxiv.org/abs/2502.12115 (HTML v4 read: https://arxiv.org/html/2502.12115v4)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: first ~75% of the HTML read through an extraction (main results, task-type tables, ablations); the rest of the appendix not read; per-price-bucket numbers exist only in a figure
> - **Cited in:** —
> - **Agenda:** Q13
> - **Content policy:** notes only (paper licensed CC BY 4.0)

## Summary
SWE-Lancer prices agent success in real money: 1,488 freelance tasks from the Expensify open-source app that were actually posted on Upwork, worth $1M in real payouts, from $50 bug fixes to $32,000 features. Coding tasks are graded by **end-to-end browser tests** triple-verified by engineers, not by unit tests, because unit tests are easy to game. The best model at the time (Claude 3.5 Sonnet) solved **26.2% of coding tasks** in the public Diamond split and 21.1% in the full set, but 45–47% of "manager" tasks (choosing the best of several freelancer proposals). By class, bug fixes were 28.4%, new features 14.3%, and maintenance/QA/testing 0% (small n). Agents usually found the right file quickly but missed the root cause. It is a real-ticket, real-price view of one mid-size product codebase, and older than the other Q13 sources.

## Detailed notes
**Setup.**
- 764 IC (individual contributor) tasks worth $414,775 and 724 SWE Manager tasks worth $585,225. Public Diamond split: 502 tasks, $500,800 (237 IC, 265 Manager).
- IC tasks: the agent writes a patch; graded by end-to-end tests that simulate user flows. Manager tasks: pick the best implementation proposal, scored against the hiring manager's original choice.
- Payouts are the real amounts paid to freelancers, so they act as a market price for each task's difficulty.
- A "user tool" lets the agent run the app in a browser.

**Results (Claude 3.5 Sonnet, pass@1).**
- Diamond: IC 26.2% ($58k of $236k); Manager 44.9% ($150k of $265k); overall $208k of $501k.
- Full set: IC 21.1% ($89k of $415k); Manager 47.0%; overall $403k of $1M.

**By task class (Diamond IC, Sonnet 3.5).**
- By area: application logic 23.9% (n=176), UI/UX 31.7% (n=41), server-side logic 41.2% (n=17), system-wide quality/reliability 0% (n=3).
- By nature: bug fixes 28.4% (n=208), new features/enhancements 14.3% (n=21), maintenance/QA/testing 0% (n=8).

**Ablations.**
- More attempts help: for o1, six extra attempts nearly triple solved tasks; GPT-4o at pass@6 equals o1 at pass@1 (16.5%).
- Higher reasoning effort helps most on harder, more expensive tasks (figure only).
- Removing the user tool lowers o1's Diamond IC rate only from 16.5% to 13.1%; stronger models use it more.

**Failure analysis.** Agents localise quickly (wrong-file and can't-reproduce failures are rare) but often fail to find the root cause, giving partial or flawed fixes.

**Why end-to-end tests.** Unit tests are narrow and gameable; the paper's example is a model on SWE-bench Verified renaming an attribute so a branch never runs.

## Key quotes
1. "frontier models are still unable to solve the majority of tasks." (Abstract)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-006 / evidence design: humans get run evidence (demo video, screenshots) [S-146, S-162] | E2E user-flow tests are a harder-to-game acceptance check than unit tests | ✅ consistent |
| Cost design: retries and cascades (S-417) | pass@k rises steeply with attempts; a second or third run is a real lever | ✅ consistent |

## Relevance to our framework
- **(a) Pattern:** for product work on a small app, the honest prior (early-2025 models) is about **one in four real paid tickets** finished by an agent alone, higher for bug fixes and server logic than for new features, and near zero for cross-cutting quality work. Where agents are strong is **choosing between options** (about half), which fits a "propose, human picks" flow.
- **(b) Lightest adoption:** (1) for apps with a UI, make one **end-to-end smoke flow** the acceptance check that onboarding level 4 already names, rather than counting unit tests; (2) let the cost ceiling allow a bounded number of retries per item (pass@k) before it goes to a person; (3) for features, have the agent produce a short comparison of options for the human to pick in the brief.
- **(c) Values:** serves *protect human attention* (the human chooses, the agent implements) and *safe by structure* (E2E checks are harder to game than unit tests). Retries strain cost; the per-run caps in *autonomy inside bounds* bound them.
