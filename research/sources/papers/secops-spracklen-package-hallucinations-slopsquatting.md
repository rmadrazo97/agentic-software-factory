# We Have a Package for You! A Comprehensive Analysis of Package Hallucinations by Code Generating LLMs

> **Source record**
> - **ID:** S-350
> - **Author / org:** Joseph Spracklen, Raveen Wijewickrama, A H M Nazmus Sakib, Anindya Maiti, Bimal Viswanath, Murtuza Jadliwala (UT San Antonio, University of Oklahoma, Virginia Tech)
> - **Type:** paper (USENIX Security 2025)
> - **Date:** arXiv v1 2024-06-12, v3 2025-03-02; USENIX Security '25
> - **URL:** https://arxiv.org/abs/2406.10279v3 (HTML: https://arxiv.org/html/2406.10279v3; venue page: https://www.usenix.org/conference/usenixsecurity25/presentation/spracklen)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: abstract, results, mitigation section and conclusions read in the arXiv HTML; appendices skimmed
> - **Cited in:** —
> - **Agenda:** Q28, Q17
> - **Content policy:** notes only (license CC BY-NC-SA 4.0; notes kept to paraphrase)

## Summary
The paper measures "package hallucinations": code-generating LLMs recommending packages that do not exist, which an attacker can register and fill with malware (the attack later nicknamed **slopsquatting**). Across 16 models, two languages and 576,000 generated code samples, 19.7% of recommended packages did not exist, giving 205,474 unique fake names. Hallucinations are often repeatable (43% recur in all of 10 re-runs of a prompt), so an attacker can predict and pre-register them. Most fake names are not typos of real ones, so typosquatting defences miss them. The authors show mitigations (RAG, self-refinement, fine-tuning) reduce but do not eliminate the problem, and argue that checking names against a list of existing packages is not a defence because the attacker can publish the name first.

## Detailed notes
- **Method:** two prompt datasets (Stack Overflow questions and LLM-generated prompts), Python and JavaScript, 16 models. Package names extracted three ways: `pip install` / `npm install` lines in the output, asking the same model which packages the code needs, and asking which packages the task needs. Names compared to master lists of PyPI and npm (as of 2024-01-10).
- **Rates:** 440,445 of about 2.23 million recommended packages were hallucinated (19.7%). Commercial models averaged at least 5.2%, open-source models 21.7%; GPT-4 Turbo was lowest (3.59%). JavaScript averaged higher than Python (21.3% vs 15.8%).
- **Persistence:** re-running the same prompt 10 times, 43% of hallucinated names appeared in all 10 runs and 39% never recurred; 58% recurred more than once. Repeatability is what makes the attack practical.
- **Not typos:** only 13.4% of hallucinated names were within edit distance 1–2 of a real package; about half were far from any real name.
- **Model-specific:** 81% of unique hallucinated names came from only one model.
- **Cross-language confusion:** 8.7% of hallucinated Python package names were valid npm packages.
- **Deleted packages:** only 0.17% of hallucinations matched packages that had been removed from PyPI, so hallucinations are not mostly stale memory.
- **Decoding:** hallucination rises with temperature, sharply above 1; changing top-p/top-k/min-p did not help. Prompts about recent topics hallucinate more.
- **Self-detection:** GPT-4 Turbo, GPT-3.5 and DeepSeek identified their own hallucinated names with over 75% accuracy; CodeLlama mostly called fakes valid.
- **Mitigations (DeepSeek / CodeLlama hallucination rate):** baseline 16.14% / 26.28%; RAG 12.24% / 13.40%; self-refinement 13.04% / 25.51%; fine-tuning 2.66% / 10.27%; ensemble 2.40% / 9.32%. Fine-tuning cut code quality sharply (DeepSeek HumanEval pass@1 from 51.4% to 25.3%).
- **On allowlists:** the authors reject filtering output against a master list of valid packages, because an attacker can publish a hallucinated name and it then appears on the "allow" list.

## Key quotes
1. "GPT series models were found to be 4 times less likely to generate hallucinated packages compared to open-source models."
2. "This persistent nature of package hallucinations highlights the inherent complexity of the problem."
3. On list-based filtering: "This type of filtering method is ineffective as a defense strategy, as an attacker could immediately publish a hallucinated package to the repository and be subsequently included in the “allow” list."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Default sandbox egress `package-mirrors` (factory-as-code) | A hallucinated name that an attacker has registered is a normal package on the public registry and passes a plain mirror | ⚠️ a mirror that only proxies does not stop slopsquatting; it needs an age/popularity rule or a curated list |
| Agent-raised items are untrusted (agent-requests doc) | Dependency names proposed by a model are also untrusted output | ✅ consistent; extends the principle to new dependencies |

## Relevance to our framework
**Status:** peer-reviewed measurement (USENIX Security 2025); the numbers are from 2024-era models, so current rates may be lower, but the mechanism (repeatable, non-typo fake names) stands.
- **(a) Preventing compromise:** treat "a run adds a new direct dependency" as a policy event, not a detail. Cheap checks that defeat slopsquatting without a list of good names: the package must be older than the cooldown window (S-351) and have real history (age, downloads, maintainers); a brand-new name proposed by a model fails both. Make "new dependency added" a risk-tier signal in review (F-003), like a lockfile change.
- **(b) Limiting blast radius:** installs happen in the credential-free sandbox, so a slopsquatted package installed during a run can only reach what the run can reach; the real risk is the package landing in the merged lockfile and then running in the client's CI and production. So the gate belongs before merge, in the review tier.
- **(c) Keeping it light:** no ML or vendor needed: a mirror/package-manager cooldown plus a review rule "new dependency ⇒ human sees it" covers most of the risk for solo and SMB clients.
