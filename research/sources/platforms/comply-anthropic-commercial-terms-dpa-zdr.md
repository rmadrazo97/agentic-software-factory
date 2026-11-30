# Anthropic Commercial Terms of Service (+ Data Processing Addendum, Claude Code "Data usage" docs, Zero Data Retention scope, subprocessor list)

> **Source record**
> - **ID:** S-356
> - **Author / org:** Anthropic
> - **Type:** platform/repository (legal terms and product documentation)
> - **Date:** Commercial Terms page dated 2025-06-17; DPA effective 2025-02-24; ZDR help article dated 2026-10-15; Claude Code data-usage page and subprocessor list undated (read 2026-11-29)
> - **URL:** https://www.anthropic.com/legal/commercial-terms (+ https://www.anthropic.com/legal/data-processing-addendum, https://code.claude.com/docs/en/data-usage, https://privacy.claude.com/en/articles/8956058-i-have-a-zero-data-retention-agreement-with-anthropic-what-products-does-it-apply-to, https://trust.anthropic.com/subprocessors)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the data-usage page; 🟡 the Commercial Terms, DPA, ZDR article and subprocessor list were read through a summarising fetcher, so section-level detail and quotes come from that extraction, not a line-by-line read
> - **Cited in:** —
> - **Agenda:** Q18, Q7
> - **Content policy:** notes only (copyrighted)

## Summary
These are the documents a client's procurement team will ask for when a vendor sends client code to Claude. Under the Commercial Terms (API, Team, Enterprise, Claude Code under commercial terms) Anthropic may not train models on customer content, assigns to the customer whatever rights it has in outputs, and defends paying customers against third-party IP claims about their use of the services or the outputs, with exclusions for modified outputs and knowing infringement. The DPA makes Anthropic a processor with a published subprocessor list, 15 days to object to new subprocessors, 48-hour breach notice, deletion within 30 days of termination and SOC 2 reports on request. Standard commercial retention is 30 days; Zero Data Retention (ZDR) is a per-organisation add-on for the API and Claude Code on Enterprise, not a default. Consumer plans (Free, Pro, Max, Ultra) are on different terms and can be used for training if the user allows it.

## Detailed notes
**Commercial Terms (page dated 2025-06-17)**
- **Training (§B):** Anthropic may not train models on Customer Content from the Services.
- **Ownership (§B):** the customer keeps rights in its Inputs and owns Outputs; Anthropic assigns any rights it has in Outputs to the customer, provided the customer complies with the Terms.
- **IP defence (§K.1):** Anthropic defends the customer against third-party claims that the customer's *paid* use of the Services, or Outputs from that use, infringes a third party's IP right, and pays resulting judgments or approved settlements. It is not limited to copyright.
- **Exclusions (§K.3):** modifications by the customer to the Services or Outputs; use the customer knows or reasonably should know infringes; combination with non-Anthropic technology; customer-provided Inputs; patented inventions in an Output; certain trademark claims; fraud, wilful misconduct, breach.
- **Procedure (§K.4):** prompt notice, reasonable cooperation; Anthropic controls the defence and settlement.
- **DPA (§C):** personal data is processed under the Anthropic DPA, incorporated by reference.

**Data Processing Addendum (effective 2025-02-24)**
- Customer is controller, Anthropic is processor.
- General authorisation for the subprocessors published online (Schedule 4); reasonable notice before a new subprocessor touches personal data; 15 days to object on reasonable privacy or security grounds; silence counts as consent.
- EU SCCs (Modules 2 and 3), UK and Swiss addenda incorporated where needed; help with transfer impact assessments.
- Return or export, then deletion within 30 days of termination (exceptions: legal retention, disputes, combating harmful use).
- Annual external audit; SOC 2 report provided on written request; customer audit at its own cost, normally at most once per 12 months.
- Security-breach notice in writing within 48 hours.

**Claude Code "Data usage" page**
- **Training:** consumer accounts are trained on when the user's setting is on; commercial users (Team, Enterprise, API, third-party clouds, Claude Gov) are not, unless the organisation opts into the Development Partner Program.
- **Retention:** commercial standard is 30 days; ZDR is available to qualified Claude for Enterprise accounts and enabled per organisation by the account team after an eligibility check; consumers who allow training have 5-year retention, otherwise 30 days.
- **Local copies:** the CLI keeps plaintext session transcripts under `~/.claude/projects/` for 30 days by default (`cleanupPeriodDays`).
- **Feedback paths leak code:** `/feedback`, `/bug`, `/share` upload the conversation including code (retained 5 years); the optional "share transcript" survey step uploads source as-is (retained up to 6 months). `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` and `DISABLE_FEEDBACK_COMMAND` turn these off; telemetry metrics are said never to include code, prompts or file paths.
- **Cloud sessions:** repo cloned into an isolated VM; GitHub credentials stored encrypted server-side and never enter the VM, added by a proxy; all outbound traffic via a security proxy for audit logging.
- **Third-party clouds:** on Bedrock, Vertex/Agent Platform and Foundry, telemetry, error reporting and `/feedback` upload are off by default; encryption at rest follows that cloud (customer-managed keys available on AWS KMS and Google CMEK).

**ZDR scope (help article dated 2026-10-15)**
- ZDR applies only to eligible Anthropic APIs and products using a commercial-organisation API key (including Claude Code via the API) and Claude Code on Enterprise plans; consumer plans are out of scope.
- Even under ZDR, Anthropic keeps safety-classifier results to enforce the Usage Policy, and inputs/outputs may be kept where law or misuse handling requires.

**Subprocessor list (trust.anthropic.com)**
- 22 entries at retrieval: cloud infrastructure (Google Cloud, AWS, Azure, all worldwide), Cloudflare, plus support, billing, fraud-detection, email and web-search vendors (e.g. Brave Search). The page offers a "subscribe to updates" option.

## Key quotes
1. "Anthropic may not train models on Customer Content from Services." (Commercial Terms §B)
2. "Anthropic hereby assigns to Customer its right, title and interest (if any) in and to Outputs." (Commercial Terms §B)
3. "Customer is the controller and Anthropic is Customer's processor." (DPA §B.1)
4. "Customer is deemed to consent to the new Subprocessor." (DPA, on silence after notice)
5. "Anthropic does not train generative models using code or prompts sent to Claude Code under commercial terms" (Claude Code docs, Data training policy)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-001 §open problems: we need per-client data retention | Provider-side retention is 30 days by default on commercial terms, ZDR per organisation; the CLI also keeps 30 days of plaintext transcripts locally | ✅ consistent; adds that there are two retention layers (provider and local sandbox) |
| STATUS row 10: compliance (SOC 2, GDPR) open | DPA offers processor terms, SCCs, 48 h breach notice and SOC 2 reports on request, which a vendor can pass through | ✅ fills part of the gap |

## Relevance to our framework
- **(a) Preventing or containing compromise:** run every agent under *commercial* terms (API key or Team/Enterprise, never a consumer login), so client code is contractually excluded from training. Set `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` in sandboxes so `/feedback` cannot upload client code. Matches F-013's rule of keeping forge credentials out of the sandbox (the cloud-session design described here does the same).
- **(b) Limiting blast radius:** one provider organisation or API key per client gives a clean retention and deletion boundary and lets a client ask for ZDR without affecting others. Sandbox teardown should delete the local `~/.claude/projects/` transcripts, which otherwise hold client code for 30 days.
- **(c) Keeping it light:** the vendor does not need its own DPA from scratch. It can sign the client's DPA and list Anthropic (and Anthropic's published list by link) as a sub-processor, pass through Anthropic's SOC 2 report, and point to these terms for "no training" and the output IP defence. Note for Q7: the IP defence covers only paid use and excludes modified outputs, and agent code is almost always modified, so a vendor should not promise clients more than "provider terms assign output rights and include a limited IP defence".
