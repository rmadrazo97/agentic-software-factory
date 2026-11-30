# Kaseya VSA supply-chain ransomware (July 2021): DIVD "Kaseya VSA Limited Disclosure", Kaseya "Incident Overview & Technical Details", CISA-FBI guidance (+ joint advisory AA22-131A "Protecting Against Cyber Threats to Managed Service Providers and their Customers")

> **Source record**
> - **ID:** S-460
> - **Author / org:** DIVD (Dutch Institute for Vulnerability Disclosure); Kaseya; CISA and FBI; joint advisory by CISA, NSA, FBI, NCSC-UK, ACSC, CCCS, NCSC-NZ
> - **Type:** article (incident disclosure, vendor incident page, government advisories)
> - **Date:** DIVD 2021-07-07; CISA-FBI guidance 2021-07-04 (updated later); Kaseya page July 2021 (updated during the incident); AA22-131A 2022-05-11
> - **URL:** https://csirt.divd.nl/2021/07/07/Kaseya-Limited-Disclosure/ (+ https://helpdesk.kaseya.com/hc/en-gb/articles/4403584098961, https://www.cisa.gov/news-events/alerts/2021/07/04/cisa-fbi-guidance-msps-and-their-customers-affected-kaseya-vsa-supply-chain-ransomware-attack, https://www.cisa.gov/news-events/cybersecurity-advisories/aa22-131a)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the four pages were read through a summarising fetch. Kaseya's page is a point-in-time incident page; its later updates and the final post-incident hardening steps were not found. DIVD's full disclosure (said by search snippets to be April 2022 on case page DIVD-2021-00011) was **not read**. The scale figures come from Kaseya's own page; press reports of later revisions (800–1,500) were seen only in search snippets and are not used.
> - **Cited in:** —
> - **Agenda:** Q32
> - **Content policy:** notes only (copyrighted; US government works are public domain but are paraphrased here), short quotes

## Summary
Kaseya VSA is a remote monitoring and management (RMM) tool that managed service providers (MSPs) use to run many client networks from one console. On 2 July 2021 attackers used zero-day flaws in **on-premises VSA servers** to bypass authentication and then used **VSA's own legitimate function** to push REvil ransomware to managed endpoints. Fewer than 60 Kaseya customers were directly compromised, but because many were MSPs, fewer than 1,500 downstream businesses were hit. DIVD had reported seven vulnerabilities three months earlier, and fixes were partly shipped. It is the canonical example of the risk for an operator who holds a "push to every client" channel. CISA and allies followed in 2022 with an MSP advisory whose controls map directly onto an operator of many client installs.

## Detailed notes

### DIVD limited disclosure (7 July 2021)
- Timeline: research began 1 April; DIVD scanned internet-facing VSA from 2 April; Kaseya informed 6 April; patches 10 April (9.5.5) and 8 May (9.5.6) fixed four CVEs; DIVD gave Kaseya a host list on 4 June; 9.5.7 on the **SaaS** platform on 26 June addressed two more; attack 2 July.
- Seven CVEs: credentials leak and business-logic flaw (CVE-2021-30116), SQL injection, remote code execution, XSS, **2FA bypass**, local file inclusion, XXE. One of the two flaws used in the attack was one DIVD had already reported (the page does not say which).
- Kaseya shut down its cloud and told customers to turn off on-premises servers; DIVD says that message arrived too late for some. DIVD calls Kaseya's response to the disclosure timely.

### Kaseya incident overview
- Attackers exploited zero-days to **bypass authentication and run arbitrary commands**, then used **standard VSA functionality** to deploy ransomware to endpoints; no evidence the VSA codebase was modified.
- **Fewer than 60 customers, all on-premises**, were directly compromised; **fewer than 1,500 downstream businesses** affected; no evidence any SaaS customer was compromised.
- Kaseya shut down SaaS, asked on-premises customers to shut down, released a detection tool on 3 July (downloaded by over 2,000 customers), and engaged an incident-response firm and law enforcement.

### CISA-FBI guidance for affected MSPs (4 July 2021)
- MSPs: run the detection tool; MFA on every account and on customer-facing services; **restrict RMM traffic to known IP address pairs**; put RMM admin interfaces behind a VPN or firewall on a separate admin network.
- Customers: offline, isolated backups; **return to manual patching**; MFA; least privilege for network admin accounts.

### Joint advisory AA22-131A (11 May 2022): controls for MSPs and customers
- Threat: MSPs' trusted, privileged access to customers makes one compromised MSP an entry point into many networks.
- Logging: keep the most important logs **at least six months**; MSPs log their service-delivery infrastructure and, as contracted, activity in customer networks; customers who outsource should get visibility of MSP activity on their network and incident notification.
- MFA on all MSP accounts that access customer environments, treated as privileged.
- **Segregate customer data sets and services from each other** and from internal networks; **do not reuse admin credentials across customers**; customers limit MSP traffic to a dedicated channel.
- Least privilege with a **tiering model** for admin accounts; full-privilege accounts only when strictly necessary; consider **time-based privileges**; MSP accounts reach only the systems the MSP manages and stay out of internal admin groups; disable idle accounts.
- **Disable MSP accounts when the contract ends** (the advisory says this is often missed).
- Patch by known exploitation first; encrypted offline backups with separate offline keys; exercised incident-response plans with printed copies.
- Contracts should state who owns hardening, detection and incident response, and how and when the MSP notifies the customer of incidents.

## Key quotes
1. "We have not found any evidence that any of our SaaS customers were compromised." (Kaseya incident overview)
2. "Segregate customer data sets (and services, where applicable) from each other." (AA22-131A)
3. "Contracts should also require MFA to be enforced on all MSP accounts used to access customer environments." (AA22-131A)
4. "store their most important logs for at least six months." (AA22-131A)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Security: "Us… one mistake reaches every client"; "per-client keys" | Kaseya shows one central push channel reaching ~1,500 businesses; AA22-131A asks MSPs not to reuse admin credentials across customers and to segregate customers | ✅ confirmed |
| Security: "operator access is time-limited and logged" | AA22-131A recommends time-based privileges, MFA on MSP accounts, and six-month logs visible to the customer | ✅ confirmed; adds a six-month log floor |
| Security: run-and-security-event rows "kept 12 months" (runtime) | Above the six-month floor in AA22-131A | ✅ consistent |

## Relevance to our framework
- **Fits:** security "us as a cross-client insider" (per-client keys, pinned update PRs, logged operator access), runtime Line A (one VM per client), telemetry ("one phished operator must not read every client").
- **(a) Pattern.** The dangerous asset is not one client's box but the **operator's ability to execute on all boxes at once** (Kaseya's attackers used the product's own push function). The fix pattern: no single console that can run code on every client; per-client credentials; admin plane reachable only from a separate path; contract-end deprovisioning; logs the customer can see.
- **(b) Lightest adoption.** Keep what our designs already chose and name the rule explicitly: **we never hold a fleet-wide execution channel**. Updates reach a client only as a PR the client (or, on Line A, a per-client operator grant) merges; no agent on client hosts that pulls and runs commands from us; per-client SSH keys or SSO roles, never a shared operator key; Line A admin ports reachable only over a per-client VPN or identity-aware proxy. Add an offboarding checklist item: revoke our access and the GitHub App installation when the contract ends. Put the six-month log floor in the client's compliance sheet.
- **(c) Values.** Serves *safe by structure* and *the client owns it*. Strains *thin* and operator convenience (no "run on all clients" button, so fleet fixes are N PRs); the Tensions table already says the client owns wins over convenient for us.
