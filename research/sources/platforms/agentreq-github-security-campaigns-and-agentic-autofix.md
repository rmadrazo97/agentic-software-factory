# GitHub security campaigns, Copilot Autofix and agentic autofix for code scanning alerts

> **Source record**
> - **ID:** S-280
> - **Author / org:** GitHub (docs.github.com)
> - **Type:** platform/repository (official product documentation)
> - **Date:** unknown (living docs, retrieved 2026-11-29)
> - **URL:** https://docs.github.com/en/code-security/concepts/security-at-scale/about-security-campaigns (+ https://docs.github.com/en/code-security/how-tos/manage-security-alerts/remediate-alerts-at-scale/creating-managing-security-campaigns, https://docs.github.com/en/code-security/tutorials/secure-your-organization/best-practice-fix-alerts-at-scale, https://docs.github.com/en/code-security/concepts/code-scanning/copilot-autofix-for-code-scanning; read via the docs article-body API)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ full content read for the four pages above; "Best practices for participating in a security campaign" downloaded but only skimmed
> - **Cited in:** —
> - **Agenda:** Q25
> - **Content policy:** notes only (copyrighted)

## Summary
GitHub's answer to "scanners find far more than people can fix" is to **batch** findings into time-boxed, human-owned *campaigns* rather than letting each alert become its own work item. A security manager selects a related set of alerts (one vulnerability class, by filter or template), names campaign managers, sets a due date sized to developer capacity, and can open **one tracking issue per repository**. Two AI layers sit underneath: Copilot Autofix pre-computes a suggested fix for every campaign alert (no AI credits), and *agentic autofix* lets a person assign up to 25 alerts to Copilot, which starts one agent session and opens one draft PR. Hard caps keep the queue bounded: 1,000 alerts per campaign and 10 active campaigns per organisation.

## Detailed notes

**Campaigns (grouping and ownership)**
- A campaign is a named group of code scanning or secret scanning alerts shared with developers, with a short description, a due date, one or more **campaign managers** (org owners or security managers) and an optional contact link.
- Alerts are chosen by templates (e.g. "Cross-site scripting (CWE-79)") or custom filters. Templates use `is:open`, default-branch alerts only, and `autofilter:true` (alerts that appear to be in application code). Filters include `rule:`, `tag:` (CWE), `severity:`, provider/secret type, and repository custom properties such as `props.BusinessPriority:Urgent`.
- **Limits:** up to 1,000 alerts per campaign (narrow filters or split into several campaigns if more); 10 active campaigns per org (close finished or paused ones; closed campaigns can be reopened).
- Draft campaigns let the security team review scope before publishing.
- Developers with write access to included repos are notified (secret campaigns: anyone who can view the alert list). Alerts can be assigned to people with write access; for secret alerts, assignees' permissions are raised temporarily and revoked on unassignment.
- **Issue tracking:** optionally create one campaign issue per included repository; the issue body carries the campaign's short description, contact link and due date, stays in sync when those change, and gets a comment when the campaign hits its due date or closes.

**Tutorial advice on sizing**
- Prefer a focused campaign on one vulnerability class over "all urgent alerts at once", unless developers already have strong secure-coding skills and capacity.
- Set a due date from the number of alerts and developers' remediation capacity alongside feature work; run several focused campaigns over time instead of one big one.
- Campaign managers must be available to review PRs and answer questions; link training material in the description.

**Copilot Autofix vs agentic autofix**
- **Copilot Autofix:** one suggested code change for one alert, which a person reviews and turns into a PR. On by default wherever CodeQL runs; no AI credits. When a code campaign is created, all its alerts are submitted to Autofix "as capacity allows", without delaying suggestions for alerts in open PRs; most suggestions are ready within an hour.
- **Agentic autofix:** a person assigns one or more alerts to Copilot (from the repo backlog or a campaign; up to 25 alerts per assignment in a campaign). One assignment = one agent session = one draft PR. The session explores beyond the affected file, generates a fix and validates it by re-running CodeQL; it cannot confirm fixes for custom queries, `security-extended`, or third-party tool alerts. Consumes Code Security AI credits and Actions minutes.
- Enablement cascades: org owner or security manager enables (enterprise must allow); repo admins can opt out. Copilot Autofix can be disabled at enterprise/org/repo level, and a higher level's "off" cannot be overridden below.
- The docs insist that humans review and test generated changes before merging.

## Key quotes
1. "Security campaigns can include up to 1000 alerts." (Running a security campaign, step 2)
2. "There is a limit of 10 active campaigns." (Creating and managing, Closing campaigns)
3. "One assignment starts one agent session and creates one pull request for the selected alerts." (About security campaigns, assigning alerts)
4. "Always review and test the generated changes before you merge the pull request." (About autofix, Using agentic autofix)
5. "Unless alert remediation is a dedicated initiative, most developers will be balancing this work alongside feature development." (Running a security campaign, step 7)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003 / I-010: the review budget is the WIP limit for autonomous lanes | Campaigns are sized by alert count and developer capacity, with a due date and hard caps (1,000 alerts, 10 active campaigns) | ✅ consistent: a vendor sizing agent-assisted remediation to human capacity |
| S-022 (Ramp security agents) as the reference for security findings | GitHub adds a grouping layer (campaigns) between scanner findings and work items | — new, complementary |

## Relevance to our framework
- **(a) What agents may raise, with what evidence:** scanner findings stay as *alerts* (evidence: rule, CWE tag, severity, location, a pre-computed suggested fix). They become factory work only when grouped into a campaign by a human owner.
- **(b) Dedupe and noise control:** filter to open, default-branch, application-code alerts (`autofilter`); group one vulnerability class per campaign; one tracking issue per repo, not per alert.
- **(c) Prioritisation and budgets:** hard caps (alerts per campaign, active campaigns per org) and a due date set from human remediation capacity. Agentic fixes cost credits per session, so batch related alerts (up to 25) into one session and one PR.
- **(d) Human triage and approval:** a named human manager owns each campaign and reviews fix PRs; agentic autofix is started by a person assigning alerts, and the result is a *draft* PR. Enablement cascades so a higher level's "off" always wins.
- **(e) Routing into lanes and tiers:** a good pattern for lane B security debt: observer finds → campaign (batch, owner, deadline) → one draft PR per batch → normal review tier. Fixes that the agent can verify (re-run the scanner) can qualify for a faster tier; fixes it cannot verify (custom or third-party rules) should not.
