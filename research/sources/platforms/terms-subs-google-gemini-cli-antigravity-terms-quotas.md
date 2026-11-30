# Google: Gemini CLI "License, Terms of Service, and Privacy Notices", "Quotas and pricing" and "Authentication" docs, the Gemini CLI → Antigravity CLI transition post, and the Google Antigravity Additional Terms of Service

> **Source record**
> - **ID:** S-484
> - **Author / org:** Google (Gemini CLI team; Google Antigravity)
> - **Type:** platform/repository (open-source repo docs + blog post + terms of service)
> - **Date:** repo docs at commit of 2026-11-25; transition post 2026-05-19 (Dmitry Lyalin, Taylor Mullen); Antigravity Additional Terms undated (read 2026-11-30)
> - **URL:** https://github.com/google-gemini/gemini-cli (files `docs/resources/tos-privacy.md`, `docs/resources/quota-and-pricing.md`, `docs/get-started/authentication.mdx`, `README.md`; shallow clone) ; https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/ ; https://antigravity.google/terms ; https://antigravity.google/docs/cli/headless (via WebFetch summary)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the three repo docs, README banner, transition post and Antigravity Additional Terms read in full; the Antigravity headless page was rendered client-side and read only through a summarising fetch; Gemini Code Assist licence-management docs, Google One terms and Antigravity plans/pricing pages were not read
> - **Cited in:** —
> - **Agenda:** Q14
> - **Content policy:** notes only (docs are in an Apache-2.0 repo, but only paraphrase and short quotes are used; terms and blog are copyrighted)

## Summary
Google split its coding CLIs by buyer. Since **18 June 2026**, Gemini CLI and the Code Assist IDE extensions no longer serve free individuals or **Google AI Pro/Ultra** subscribers; those users moved to **Antigravity CLI** (`agy`). Gemini CLI stays for organisations with **Gemini Code Assist Standard/Enterprise** licences (on Google Cloud terms) and for paid Gemini API or Vertex keys. Both products forbid using their subscription OAuth from third-party tools: Gemini CLI's ToS page says directly accessing the services behind it with third-party software (e.g. OpenClaw with Gemini CLI OAuth) violates the terms, and Antigravity's Additional Terms call using third-party software to access the Service "a breach of this Agreement". Quotas are per user per day (e.g. Code Assist Standard 1,500 and Enterprise 2,000 requests per user per day). For headless runs, Gemini CLI's docs recommend a Gemini API key or Vertex AI (including a service-account JSON key for CI).

## Detailed notes

### Gemini CLI: which terms apply (tos-privacy.md)
- Software is Apache-2.0; the terms of the Google service you reach apply.
- Third-party access: directly accessing the services that power Gemini CLI (e.g. the Code Assist service) with third-party software, tools or services (example: OpenClaw with Gemini CLI OAuth) violates the terms and may lead to suspension or termination.
- Auth → terms: Google account → Code Assist terms (individuals: Google ToS; Google AI Pro/Ultra: Google ToS + Google One Additional Terms; **Standard/Enterprise: Google Cloud Platform Terms**); Gemini API key → Gemini API Terms (unpaid or paid); Vertex AI → Google Cloud Service Terms. An active Standard/Enterprise subscription makes those terms apply to all Code Assist use on that account.

### Quotas (quota-and-pricing.md)
- Max requests per user per day: Code Assist individual 1,000; Google AI Pro 1,500; Google AI Ultra 2,000; Gemini API free tier 250 (Flash only); Code Assist Standard 1,500; Code Assist Enterprise 2,000; Workspace AI Ultra 2,000; pay-as-you-go API/Vertex varies. Requests are also limited per user per minute.
- Note: these repo docs still describe individual and Google AI Pro/Ultra sign-in, which the README banner and transition post say ended on 18 June 2026; the docs appear not fully updated.

### Authentication (authentication.mdx)
- Individuals and organisation users sign in with Google (organisation accounts need a Google Cloud project); headless mode uses cached credentials, otherwise a Gemini API key or Vertex AI. For non-interactive environments and CI, Vertex AI with a **service-account JSON key** ("Vertex AI User" role) or ADC is documented.

### Transition post (19 May 2026)
- Antigravity CLI available to everyone; on 18 June 2026 Gemini CLI and Code Assist IDE extensions stop serving Google AI Pro/Ultra and free Code Assist for individuals; Gemini Code Assist for GitHub (consumer) stops new installs.
- Enterprise customers with Code Assist Standard/Enterprise or Code Assist for GitHub via Google Cloud keep access; Gemini CLI remains usable with paid Gemini and Gemini Enterprise Agent Platform API keys.

### Antigravity Additional Terms
- If accessed through Gemini Enterprise (Google Cloud), Gemini Enterprise for Business, a Workspace subscription, or an API key in Gemini for business, the administrator's accepted terms apply instead.
- Otherwise: Google ToS + these Additional Terms + Privacy Policy. Interactions are stored and may be used to improve Google products and ML, and may be read by reviewers (a setting changes this).
- AI Agents acting "in a supervised or autonomous manner": the user is solely responsible for their actions, their access, and supervision in production.
- No abusing the Service, "including … using the Service in connection with products not provided by us"; using third-party software to access the Service (e.g. OpenClaw with Antigravity OAuth) is a breach and may lead to suspension of Antigravity and/or Gemini CLI accounts.
- Headless page (summary only): `agy` headless uses cached credentials from a prior interactive login and is aimed at scripts and CI; actions needing approval are soft-denied; it does not state rules on being invoked by other agents.

## Key quotes
1. "Directly accessing the services powering Gemini CLI (for example, the Gemini Code Assist service) using third-party software, tools, or services (for example, using OpenClaw with Gemini CLI OAuth) is a violation of applicable terms and policies." (Gemini CLI tos-privacy.md)
2. "Using third party software, tools, or services to access the Service (e.g. using OpenClaw with Antigravity OAuth) is a breach of this Agreement." (Antigravity Additional Terms)
3. "Free individual access and Google AI Pro / Ultra (Google One) moved to Antigravity CLI on June 18, 2026" (Gemini CLI README banner)
4. "If your organization uses Gemini CLI or our IDE extensions via a Gemini Code Assist Standard or Enterprise license … your access remains unchanged." (transition post)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-101: free individual access and Google AI Pro/Ultra moved to Antigravity CLI on 18 June 2026 | Confirmed by the transition post (dated 19 May 2026) | ✅ confirmed |
| F-004 table: Gemini CLI "Don't use" | Consistent: Gemini-only, enterprise-licence product; individual plans can't be used from third-party tools | ✅ consistent |

## Relevance to our framework
Our verdicts:

| Pattern | Verdict |
|---|---|
| (a) A person uses their own `agy` (Google AI Pro/Ultra) or Gemini CLI (Code Assist licence) and calls our CLI/MCP door from it | **Allowed** (the person uses the official tool; our door is an MCP server/CLI it calls) |
| (a') Our tool or orchestrator reuses a person's Gemini CLI or Antigravity OAuth session | **Not allowed** (explicit in both terms) |
| Our orchestrator launching the official `agy -p` on a person's AI Pro login | **Unclear**: headless is documented for scripts and CI, but "in connection with products not provided by us" is broad; not stated either way |
| (b) A company buys Code Assist Standard/Enterprise licences per user; people use Gemini CLI | **Allowed** (Google Cloud terms; per-user daily quotas) |
| (c) 24/7 lanes on a Vertex AI service account or paid Gemini API key in the client's Google Cloud project | **Allowed** (documented for CI and non-interactive use) |
| (c) 24/7 lanes on Google AI Pro/Ultra consumer subscriptions | **Not allowed / unclear at best** (consumer OAuth, third-party clause) |

- **(a) Pattern:** consumer plans stay inside the vendor's own app; automation goes through the cloud project (service account + IAM), billed to the client.
- **(b) Lightest adoption:** if a Google-standardised client wants Gemini lanes, the runner adapter takes Vertex AI ADC or a service-account credential from the client's project (workload identity where possible, rather than a JSON key file). Nothing else.
- **(c) Values:** serves *the client owns it* (client's GCP project and bill) and *safe by structure* (IAM-scoped service account); Google's churn (individual Gemini CLI access ended about a year after launch) supports *seams, not vendors*.
