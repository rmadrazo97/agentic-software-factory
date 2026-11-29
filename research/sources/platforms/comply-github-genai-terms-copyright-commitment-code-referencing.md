# GitHub Generative AI Services Terms (+ Microsoft Customer Copyright Commitment "Required Mitigations", Copilot code referencing docs, Copilot interaction-data policy update)

> **Source record**
> - **ID:** S-357
> - **Author / org:** GitHub / Microsoft
> - **Type:** platform/repository (legal terms and product documentation)
> - **Date:** Generative AI Services Terms "Version: March 2026"; Required Mitigations page updated 2026-07-13 (GitHub entry effective 2026-04-03); data-policy blog post 2026-03-25; code-referencing doc undated
> - **URL:** https://github.com/customer-terms/github-generative-ai-services-terms (+ https://learn.microsoft.com/azure/ai-foundry/responsible-ai/openai/customer-copyright-commitment, https://docs.github.com/en/copilot/concepts/completions/code-referencing, https://github.blog/news-insights/company-news/updates-to-github-copilot-interaction-data-usage-policy/, https://github.com/customer-terms/github-copilot-product-specific-terms)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the Required Mitigations page; 🟡 the terms, code-referencing doc and blog post were read through a summarising fetcher. The Microsoft Product Terms text of the Customer Copyright Commitment itself was not read.
> - **Cited in:** —
> - **Agenda:** Q7, Q18
> - **Content policy:** notes only (copyrighted)

## Summary
Since 5 March 2026, GitHub's AI products bought directly from GitHub fall under one "Generative AI Services Terms" document, replacing the Copilot Product Specific Terms. GitHub does not own inputs or outputs, does not train generative models on them without documented instructions, and applies the customer agreement's third-party-claim defence to outputs, subject to Microsoft's "Required Mitigations". The change most useful to us: Microsoft's Required Mitigations page says that from **3 April 2026** GitHub offerings have **no additional required mitigations**, and the **Duplicate Detection filter is no longer required** for copyright-commitment coverage. Many guides still say it must be set to "Block", which is now out of date. Code referencing still exists as an optional licence-contamination check: it matches suggestions against public GitHub code and shows the repository and licence where found. Separately, from 24 April 2026 Copilot Free/Pro/Pro+ interaction data trains GitHub models by default; Business and Enterprise are unaffected.

## Detailed notes
**Generative AI Services Terms (Version March 2026)**
- §1: applies to generative AI services purchased directly from GitHub under a volume licensing agreement; personal customers and customers buying via Microsoft are on other terms (the Microsoft Product Terms).
- §1D: replaces the Copilot Product Specific Terms for services in effect before 5 March 2026 (the old document says it was deprecated on that date).
- §2: GitHub does not own Inputs or Outputs.
- §3: GitHub will not use Inputs or Outputs to train generative AI models unless the customer gives documented instructions.
- §4: if the customer agreement provides for defence of third-party claims, that applies to use of the services, including Outputs.
- §5A: customer must follow the "Required Mitigations" (Microsoft Customer Copyright Commitment page) and must not generate outputs it knows or should know infringe.
- §5B: the customer is solely responsible for applications or agents it builds. §6: some services keep inputs/outputs to work outside the editor (details per product doc). §7: pre-release features fall under pre-release terms.

**Microsoft Customer Copyright Commitment – Required Mitigations (updated 2026-07-13)**
- The CCC is the Product Terms clause under which Microsoft defends customers against certain third-party IP claims about Output Content; the customer must show compliance with the listed mitigations when it tenders a claim.
- Azure OpenAI code-generation use cases: the protected-material **code** model must be on in annotate or filter mode; in annotate mode the customer must comply with any cited licence. Output flagged afterwards by the asynchronous filter is not covered unless the cited licence is complied with.
- **GitHub offerings:** "no additional required mitigations" effective 2026-04-03; Duplicate Detection is no longer required for CCC coverage and remains optional.
- New mitigations normally give customers six months to implement.

**Copilot code referencing (docs.github.com)**
- For inline suggestions, Copilot checks an accepted, unchanged suggestion plus about 150 characters of surrounding code against an index of public GitHub code.
- Depending on policy, matches are blocked or shown with a reference: the matching repositories and licence information "if found". In chat a reference appears under the response; for delegated agent tasks the session log links to match details.
- Limits: no private repositories or code hosted outside GitHub; the index refreshes periodically; matches occur in under 1% of inline suggestions.

**Interaction-data policy (GitHub blog, 2026-03-25)**
- From 2026-04-24, Copilot Free, Pro and Pro+ interaction data (inputs, outputs, code snippets, context) trains GitHub models unless the user opts out. Business and Enterprise are not affected.

## Key quotes
1. "GitHub does not own Inputs or Outputs." (Generative AI Services Terms §2)
2. "GitHub will not use Inputs or Outputs to train generative AI models" (Generative AI Services Terms §3, followed by the documented-instructions exception)
3. "Use of the Duplicate Detection filter feature is no longer required for CCC coverage." (Required Mitigations, GitHub Offerings section)
4. "Copilot Business and Copilot Enterprise users are not affected by this update." (GitHub blog, 2026-03-25)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Common claim (not yet in our docs): Copilot IP indemnity requires the duplicate-detection filter set to "Block" | True under older terms; Microsoft's page says it is no longer required from 2026-04-03 | ⚠️ outdated; don't repeat it |

## Relevance to our framework
- **(a) Preventing or containing compromise:** the licence-contamination risk is a *supply-chain* risk like any other. Code referencing (or an equivalent scan) is a cheap gate that catches verbatim public-code matches with their licence. It covers only public GitHub code and only near-verbatim matches, so it is a backstop, not proof of clean provenance.
- **(b) Limiting blast radius:** a seat bought on a personal Copilot plan would, by default from April 2026, put client code into training data. Factory and contractor seats must be Business/Enterprise (or API-based) so one careless seat cannot leak a client's code.
- **(c) Keeping it light:** for Q7, the lightest licence-contamination artefact is a one-line policy ("public-code matching on, block or annotate; any match with a copyleft licence is removed or attributed") plus the scan result attached to the PR. For Q18, a vendor can point to the provider terms (no ownership claim, no training, IP defence) instead of drafting its own position. Watch the date of whatever guide a client sends: requirements changed in March and April 2026.
