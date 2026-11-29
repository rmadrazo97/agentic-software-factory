# Project Glasswing (launch page) + "Project Glasswing: An initial update"

> **Source record**
> - **ID:** S-343
> - **Author / org:** Anthropic
> - **Type:** article (folder: `articles/`)
> - **Date:** 2026-04-07 (launch; the page also carries a 2026-10-06 note on the Cyber Verification Program); 2026-05-22 (initial update)
> - **URL:** https://www.anthropic.com/glasswing ; https://www.anthropic.com/research/glasswing-initial-update
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read (both pages read through a fetch tool that summarised them; quotes returned verbatim. Partner statements on the launch page were read only as quoted there. Numbers are Anthropic's own and not independently verified)
> - **Cited in:** —
> - **Agenda:** Q28
> - **Content policy:** notes only (copyrighted)

## Summary
Anthropic says an unreleased model, Claude Mythos Preview, found thousands of high-severity zero-day vulnerabilities in every major operating system and every major web browser, mostly autonomously, and often wrote working exploits. Access is restricted to vetted defenders (12 named launch partners plus over 40 maintainers of critical software, later about 50 partners). Six weeks later the update reports more than 10,000 high- or critical-severity findings across partners, but only 75 of 530 disclosed open-source bugs patched so far, about two weeks on average per patch, and maintainers asking Anthropic to slow down. Anthropic's own conclusion: discovery is no longer the bottleneck; verifying, disclosing and patching is. This is the primary evidence for the owner's claim that core-software vulnerabilities now surface faster than they can be patched.

## Detailed notes

### Launch (2026-04-07)
- Mythos Preview found thousands of high-severity zero-days, many critical, "in every major operating system and every major web browser" and other important software; nearly all found, and many exploits developed, without human steering.
- Published examples (already patched): a 27-year-old OpenBSD bug that let anyone remotely crash a machine by connecting to it; a 16-year-old FFmpeg bug in code that automated testing had hit five million times; several Linux kernel bugs chained to go from an ordinary user to full machine control. Other findings are published only as cryptographic hashes until fixes ship.
- CyberGym benchmark: 83.1% for Mythos Preview vs 66.6% for Claude Opus 4.6.
- Launch partners: AWS, Anthropic, Apple, Broadcom, Cisco, CrowdStrike, Google, JPMorganChase, Linux Foundation, Microsoft, NVIDIA, Palo Alto Networks; access extended to over 40 further organisations that build or maintain critical software.
- Up to $100M in usage credits; $4M donations ($2.5M to Alpha-Omega and OpenSSF via the Linux Foundation, $1.5M to the Apache Software Foundation).
- Concern stated: such capabilities will likely spread beyond actors who deploy them safely; defence may take years while capabilities advance within months. A partner (CrowdStrike CTO) says the window between discovery and exploitation has collapsed.
- Anthropic committed to publish within 90 days lessons learned and recommendations on disclosure, software updates, open-source supply-chain security, triage automation and patching automation.

### Initial update (2026-05-22)
- About 50 partners found more than 10,000 high- or critical-severity vulnerabilities with Mythos Preview; Cloudflare alone reported 2,000 bugs, 400 high or critical.
- Anthropic scanned over 1,000 open-source projects: 23,019 findings, 6,202 estimated high or critical. Of 1,752 high/critical findings triaged, 90.6% were true positives and 62.4% were confirmed high or critical. Projection: close to 3,900 high/critical open-source vulnerabilities at current rates.
- **Patching lags discovery:** 530 high/critical bugs disclosed to maintainers, 827 more confirmed and queued; 75 of the 530 patched (65 with public advisories); about two weeks on average to patch a high/critical bug. Counts likely undercount silent fixes.
- Maintainers are capacity-constrained and flooded with low-quality AI-generated reports; some asked Anthropic to slow its disclosure rate.
- Advice: software developers should shorten patch cycles, ship security fixes fast, make updates easy to install. Network defenders should shorten patch testing and deployment, and rely on controls that do not depend on one patch arriving in time (hardened default configurations, MFA, comprehensive logging, per NIST and UK NCSC guidance).

## Key quotes
1. "Over the past few weeks, we have used Claude Mythos Preview to identify thousands of zero-day vulnerabilities" (launch page)
2. "Now it's limited by how quickly we can verify, disclose, and patch the large numbers of vulnerabilities found by AI." (initial update)
3. "some have even asked us to slow down our rate of our disclosures because they need more time to design patches" (initial update)
4. "On average, a high- or critical-severity bug found by Mythos Preview takes two weeks to patch." (initial update)
5. "Software developers should shorten their patch cycles and make security fixes available as quickly as possible." (initial update)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Owner's framing (brief, Q28): vulnerabilities in kernels, browsers, runtimes and common libraries now surface faster than the industry can patch | Thousands of zero-days in every major OS and browser; 75 of 530 disclosed open-source bugs patched after weeks; maintainers asked to slow disclosure | ✅ confirmed by the discoverer's own numbers (self-reported) |
| Runtime README: isolation minimum `vm` for autonomous lanes | The examples include Linux kernel privilege escalation chains; a container shares that kernel, a VM adds a second kernel and a hypervisor to break | ✅ supports a hardware or user-space-kernel boundary for untrusted agent code |

## Relevance to our framework
- **(a) Preventing or containing compromise.** Assume at any moment there is a known-to-someone, unpatched bug in the sandbox's kernel, browser and runtime. Design so that an exploited sandbox still holds nothing worth stealing (F-013: no credentials in the sandbox) and can reach nothing except its proxy. Defences that "don't depend on any single patch" are exactly our architecture controls: egress proxy, no secrets, short-lived sandboxes.
- **(b) Limiting blast radius.** Two-week average patch times mean a two-week window per bug; the factory should rebuild sandbox base images and refresh hosts on a schedule shorter than that, and destroy sandboxes after each run so an implant does not survive. Prefer two independent layers (guest kernel + hypervisor, or gVisor + host kernel) so one unpatched bug is not enough.
- **(c) Keeping it light.** We cannot out-patch this ourselves. For solo and SMB clients, rent sandboxes from providers who patch hosts continuously, build images from a few minimal, automatically rebuilt bases, and turn on automatic security updates on the factory host. Our job is short lifetimes and empty sandboxes, not running a patch programme.
