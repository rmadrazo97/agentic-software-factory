# World's Largest Brands Infected With Malware Via Optimizely (Report URI)

> **Source record**
> - **ID:** S-512
> - **Author / org:** Scott Helme, Report URI (a vendor of script-monitoring and CSP reporting products)
> - **Type:** article (incident analysis on a vendor blog)
> - **Date:** 2026-11-16 (updated 2026-11-17)
> - **URL:** https://blog.report-uri.com/worlds-largest-brands-infected-with-malware-via-optimizely/
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (linked IOC lists and Optimizely's own statement not followed)
> - **Cited in:** —
> - **Agenda:** Q28, Q17
> - **Content policy:** notes only (copyrighted)

## Summary
The incident S-510 cites as its motivation. On 16 November 2026 an attacker wrote malicious code into the "Project JavaScript" field of Optimizely Web customer projects, so Optimizely's own CDN served it, from a host every affected site trusted, to visitors of at least 178 organisations (Zoom, BBC, CNN, Salesforce, GitLab, IKEA, HSBC and others). The payload swapped crypto addresses, skimmed cards from site-owned forms, stole cookies and screenshots, and pushed iOS exploit kits. The write-up is the clearest recent evidence that **a script that is trusted today can turn hostile without any change to the site's own code**, and its CSP survey shows which browser controls actually helped: only a restrictive `script-src` blocked the payload, on 15% of the sites checked.

## Detailed notes

### What happened
- Optimizely Web sites load a JavaScript "snippet" from Optimizely's CDN, containing Optimizely's code, the customer's experiments and an optional customer-written **Project JavaScript** field that runs on every page.
- The attacker wrote their own code into Project JavaScript of customer projects. How they got write access is unknown to the author (a compromised credential with cross-customer access is one possibility he names). The CDN served what it was given: **not** a cache-poisoning attack. Optimizely's own sites (www and login) carried the code too.

### Payload (one script, `track.js`, all parts active at once)
- **Crypto address swapping** in page text, forms, clipboard and outgoing requests; already stealing money.
- **Card skimming** (added 13:43 UTC) from site-owned forms, not hosted payment iframes.
- **Cookie and screenshot theft**: non-HttpOnly cookies, URLs and html2canvas screenshots sent to the attacker.
- **iOS exploit kits** (named Coruna and DarkSword) delivered in hidden iframes.
- The payload was **rebuilt 26 times during the day**, adding features and wallets.

### Scale and timeline (UTC)
- Report URI checked 1,611 Optimizely snippets, mostly found through its crawl data; **188 snippets of 178 organisations** were infected, likely an undercount. Top sectors: banking and finance (32), technology and SaaS (23), retail and fashion (20).
- The same actor had injected a different loader via Kissmetrics, StorifyMe and Minute Media scripts on 13 to 16 November, and first appeared on Turkish sites on 17 September.
- First Optimizely injection seen 04:21; Report URI's sweep 19:24 to 19:59 found 186 of 1,611 infected; mass clean-up 20:40 to 21:10; one snippet still infected at 21:52. Update: all clean by 23:11; 17 November attacker domains put on hold, Optimizely acknowledged the incident. About $7,040 in crypto had reached the attacker's wallets by 19:25 UTC on the 16th.
- So the window from first injection to clean-up was roughly **17 hours**.

### Did browser controls help? (CSP survey of 256 affected organisations' own hosts)
- Results reported per organisation: **no CSP 68; CSP allowed both payload and data theft 50; payload ran but `connect-src` blocked exfiltration 17; payload blocked 24 (15%)**.
- Allowing `cdn.optimizely.com` could not help: the code came from the trusted host. What separated the 24 was a restrictive `script-src` listing only needed hosts, which blocked the attacker's domain.
- Two common settings let it through: `'strict-dynamic'` (scripts inserted by a trusted script are trusted) and `'unsafe-eval'`, which Optimizely's own documentation tells customers to allow.
- The article does not discuss Subresource Integrity.

### Recommendations
- Optimizely users: audit Project JavaScript and experiment code for the attacker domain, `atob(` and unknown scripts; review and rotate access; treat exposed card data, cookies and secrets as compromised; consider notifying customers.
- Everyone: restrictive `script-src`, avoid `'strict-dynamic'` and `'unsafe-eval'`, restrict `connect-src`, enable reporting and start in Report-Only.
- **Monitor** third-party script fingerprints and new script, data and frame destinations (the author notes Report URI's products do this; vendor interest).

## Key quotes
1. "The important lesson here is that trusted JavaScript doesn't always remain trustworthy."
2. "To be clear, Optimizely's CDN served exactly what it was given; this was not a CDN cache-poisoning attack."
3. "Allowing cdn.optimizely.com was never going to help."
4. "The payload was rebuilt 26 times during the day."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-510: Optimizely's script hosting was compromised; attackers distributed card-skimming payloads and mobile exploit kits | Malicious code was written into customers' Project JavaScript and served by Optimizely's CDN; payload included a card skimmer and iOS exploit kits | ✅ confirmed (more precisely: the content was changed at the source, not the CDN) |
| S-510: SRI cannot protect dynamic vendor scripts | Not discussed; the snippet bundles per-customer experiments that change, consistent with S-510 | — not in source |

## Relevance to our framework
- **The threat is outside the factory's own blast radius.** Security's tables cover what a compromised *run* can do and what the *factory* loads. This incident hits the **client's product in production**, through a dependency no lockfile or cooldown sees. Our design is silent on it: **missing**, but it belongs to the client's product security, so it fits as an optional security add-on lane, not as a service invariant.
- **Speed matters and is measurable:** about 17 hours from first injection to clean-up, with a payload rebuilt 26 times. A 10-minute sensor (S-510) plus an alert-triggered agent would shorten detection; containment still needs a human merge of a quarantine PR, so an urgent route to the code owner is the real bottleneck (telemetry, Alerts currently pages operators only for three factory ERROR cases).
- **A cheap structural control exists for most of it:** a restrictive CSP `script-src` and `connect-src`. That is a page header in the client's code: a skill can propose it by pull request (a never-auto-merge-worthy change, since it can break the site).
- **(a) Pattern:** monitor what runs in visitors' browsers; enforce a narrow CSP. **(b) Lightest adoption:** the security add-on pack's skill audits CSP and the third-party script inventory once at onboarding and raises one baseline request (agent-requests, Day one); the script monitor (S-510) runs in client CI. **(c) Values:** serves *safe by structure* (a header blocks, a model does not decide) and *the client owns it* (monitor and baseline live in the client's CI and repo).
