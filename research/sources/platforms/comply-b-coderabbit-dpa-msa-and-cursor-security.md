# CodeRabbit Data Processing Addendum, Master Subscription Agreement (AI terms) and "Our security posture" (+ Cursor Security page)

> **Source record**
> - **ID:** S-442
> - **Author / org:** CodeRabbit Inc. (blog by Harjot Gill, Rohit Khanna, David Loker); Anysphere (Cursor)
> - **Type:** platform/repository (legal terms and security pages of AI vendors that run models on customer code)
> - **Date:** CodeRabbit MSA "Updated: June 18, 2026"; CodeRabbit DPA undated (© 2026 footer); CodeRabbit blog 2025-09-14; Cursor security page "Last updated August 25, 2026"
> - **URL:** https://coderabbit.ai/legal/dpa (+ https://www.coderabbit.ai/legal/msa, https://www.coderabbit.ai/blog/our-security-posture-how-we-safeguard-your-repositories, https://cursor.com/security)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 all pages read through a summarising fetcher. CodeRabbit's trust center (trust.coderabbit.ai) and sub-processor list were not reached (trust-center URLs from search returned 404 or a marketing page); Cursor's trust portal (trust.cursor.com) and data-use page were not read. SOC 2 Type II status for CodeRabbit is from search snippets of its compliance page only.
> - **Cited in:** —
> - **Agenda:** Q18
> - **Content policy:** notes only (copyrighted)

## Summary
These are the closest peers to our factory: vendors whose AI reads customer repositories. CodeRabbit puts its AI promises in the **MSA**, not the DPA: neither CodeRabbit nor its model providers train on customer code, and customer data sent to OpenAI, Anthropic and other model providers is processed under each provider's zero-data-retention policy; it assigns output rights to the customer and disclaims accuracy of AI output. Its DPA is conventional: processor for customer data and independent controller for account and usage data, 30 days' notice of sub-processor changes with 10 business days to object, breach notice "without undue delay" (no hours), audits via written answers and report summaries at most once a year, SCC Modules 1 to 3 plus DPF or UK/Swiss options, and an ISO 27001-aligned security annex. Its engineering blog adds the architectural facts a buyer wants: one sandbox and container per review, only a short-lived repository-scoped token inside, internal network access blocked, per-customer encryption keys for cached code, and an opt-out from caching. Cursor's security page shows where a larger peer ends up: SOC 2 Type II, ISO 27001 and ISO 42001, AIUC-1, annual third-party pen tests, a trust portal with the sub-processor list, a no-training Privacy Mode that admins can enforce, and links to agent-specific security docs (cloud-agent network security, hooks, MCP).

## Detailed notes
**CodeRabbit MSA (June 2026), AI-specific**
- §3.3: no training on customer code by CodeRabbit or its third-party model providers; customer data sent to OpenAI, Anthropic and other providers is processed under their zero-data-retention policies; CodeRabbit not responsible for accuracy, legality or quality of AI output.
- §6.2: output rights assigned to customer (conditional on compliance, e.g. paying fees); CodeRabbit may use aggregated data and output to improve the services (training on these is not expressly excluded); no duty to back up customer data.
- §9.2: services "may use artificial intelligence" and are subject to unexpected outputs; customer uses at its own risk.
- Use restrictions: no employment decisions, individual performance evaluation or workplace emotion inference; no uploading of sensitive personal, health or financial data.
- No explicit customer duty of human review; the product is described as review assistance.

**CodeRabbit DPA**
- Roles: processor (or sub-processor) for customer data; independent controller for account and certain usage data (§3.5).
- Sub-processors: Annex III links to trust.coderabbit.ai/subprocessors; GCP hosting; 30 days' notice of changes; objection on data-protection grounds within 10 business days; if unresolved, CodeRabbit may drop the sub-processor or let the customer suspend or terminate.
- Breach: without undue delay; no hour count.
- Audit: written responses and audit report summaries on request; at most once per rolling 12 months, except regulator requests and incidents.
- Return or deletion on request after termination; backups isolated and deleted per practice; no fixed timeframe.
- Transfers: EU SCCs Modules 1, 2, 3 (exporter's member state law, else Ireland); UK: DPF or SCCs + UK addendum; Switzerland: DPF or modified SCCs.
- Annex II: ISO/IEC 27001:2022 alignment, background checks, least privilege, MFA/SSO, TLS, multi-zone GCP hosting, logical isolation, vulnerability scanning, pen testing, secure disposal.
- No AI terms in the DPA itself.

**CodeRabbit security posture blog (2025-09-14)**
- Install via the forge's app marketplace; webhooks from GitHub, GitLab, Bitbucket, Azure DevOps; internal queue checks subscription and rate limits.
- Each review runs isolated with no shared state, in its own sandbox and container; only a short-lived, repository-specific token inside; internal network access blocked.
- Code indexes and cache encrypted with a per-customer key; customers can opt out of caching.
- Claims employees can't see stored code-related data; multiple third-party pen tests and architectural reviews; vulnerability disclosure programme.

**Cursor security page (2026-08-25)**
- Certifications: AIUC-1, ISO/IEC 27001:2022, ISO/IEC 42001:2023, SOC 2 Type II; reports on request via trust.cursor.com; annual third-party pen test with executive summary.
- Sub-processors listed on the trust portal, reviewed annually; no infrastructure or sub-processors in China; respects model blocklists.
- Privacy Mode: enforceable by team/enterprise admins, inherited by new members; when on, no training on user data, backed by technical controls and contracts with model providers.
- Agent security: links to agent security, cloud-agent network security, hooks, MCP security and CMEK docs (not read). Enterprise: SSO, SCIM, audit logs, MDM.
- Disclosure: security-reports@ address, acknowledgement within 5 business days.

## Key quotes
- CodeRabbit MSA §3.3: "Neither CodeRabbit nor its Third-Party AI Model Providers use Customer's code to train any AI models."
- CodeRabbit blog: "Even CodeRabbit employees can't see any code-related data we store."
- Cursor: "When enabled, we will not train on your data."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-356: ZDR is a per-organisation add-on for the API and Claude Code on Enterprise, not a default | CodeRabbit contractually promises customers ZDR at every model provider, so it must hold ZDR arrangements upstream | ✅ consistent: a vendor making a ZDR promise needs the upstream add-on |
| docs/security: credentials kept out of the sandbox; one sandbox per run | CodeRabbit publicly describes per-review sandbox, short-lived repo-scoped token, blocked internal network | ✅ peers publish the same structure as a trust argument |

## Relevance to our framework
- **(a) Pattern:** AI-on-code vendors win procurement with (1) a contractual no-training and provider-ZDR promise in the main terms, (2) a boring standard DPA, and (3) a short public description of the run architecture (sandbox per job, scoped short-lived token, blocked network, per-customer encryption, opt-out of caching). Certifications (SOC 2 Type II, ISO 27001/42001, AIUC-1) arrive later as the vendor grows.
- **(b) Lightest adoption:** in our consulting kit, put the AI promises in the engagement terms (no training by us or the provider; provider plan and retention as pinned in the deployment's model map; ZDR only where the client's plan has it, never promised by default), and publish a one-paragraph "how a run touches your code" from the security design (sandbox per run, credentials outside the sandbox, fail-closed egress, everything back as a PR). Do not copy CodeRabbit's broad accuracy disclaimer alone; pair it with our risk-tiered human approval (F-003), which is the answer buyers' "human review" questions expect (S-437).
- **(c) Values:** *safe by structure* is directly a sales asset (the architecture is the promise); *seams, not vendors* means the ZDR/no-training promise must be phrased per capability tier and plan, not per named provider; *the client owns it* is stronger in our model than CodeRabbit's (no backup duty, deletion at termination) because code and run history stay in the client's git.
