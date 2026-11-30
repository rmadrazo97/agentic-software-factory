# Proactive Defense: How our Software Factory Secures Itself (X post + X article by Kyle Mistele, Factory)

> **Source record**
> - **ID:** S-510
> - **Author / org:** Kyle Mistele (@0xblacklight), member of technical staff at Factory (factory.ai); previously co-founder of HumanLayer (per his X bio)
> - **Type:** social post (X post linking an X article)
> - **Date:** 2026-11-27
> - **URL:** https://x.com/0xblacklight/status/2126369126629433769 (article: https://x.com/i/article/2126066194826571776), read via https://api.fxtwitter.com/0xblacklight/status/2126369126629433769
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read: post text, the whole article (all text blocks and the three embedded code blocks) and the four embedded screenshots. At retrieval: 26,678 views, 303 likes, 463 bookmarks, 17 replies (replies not read)
> - **Cited in:** —
> - **Agenda:** Q28, Q17
> - **Content policy:** notes only (copyrighted)

## Summary
A Factory engineer describes how Factory uses its own agents ("Droids") to watch its **client-side software supply chain**: third-party JavaScript loaded into its websites by `<script>` tag, which can change upstream at any time. A cheap **deterministic sensor** (a GitHub Actions cron job that fetches each script, hashes it and diffs it against a known-safe baseline) wakes an agent **only when something changed**, via a webhook into a cloud-hosted automation. The agent triages the diff: benign changes are closed without bothering anyone, unclear ones go to the script's owner on Slack, and in the worst case it opens a pull request to quarantine or remove the script and chases people to merge it. It keeps notes on past decisions so the "workstream" learns which signals need a human. The post generalises this into four principles for factories that "defend themselves". It matters to us because it is a practitioner's design for a security lane that runs inside a software factory, and two of its choices (persistent agent memory, a model deciding "benign") collide with our security invariants.

## Detailed notes

### Post
- One-line post: software factories can secure themselves; here is how Factory uses Factory to proactively monitor its software supply chain "and other threats", and how readers can do the same. Links to the article.

### Article: framing
- Supply-chain attacks are rising: third-party script compromises, and worms such as Shai-Hulud that spread through GitHub Actions and npm (links Datadog Security Labs; our record S-349 covers Shai-Hulud). These attacks are hard to detect and put defenders on the back foot.
- Recent widely reported breaches pushed Factory to be more proactive. The post offers "easy tactical steps" to have agents defend the supply chain against third-party script changes.

### The need for proactive defense
- **Optimizely incident** (links Report URI's write-up; our S-512): Optimizely's scripts run on thousands of sites including very large brands; when its script hosting was compromised, attackers served card-skimming payloads and mobile exploit kits.
- Unlike node modules, which are versioned at install time, third-party scripts are usually included with a bare `<script src=…>` tag, so their content and version cannot be pinned in source code: the upstream can change at any time.
- **Subresource Integrity** (W3C; links MDN; our S-513) lets a page list one or more hashes; a script whose content matches none is not executed. Better protection, but often not usable.
- Go-to-market tools (named: Google Tag Manager, HubSpot, Salesforce) serve scripts that are reconfigured on the fly as campaigns and settings change upstream, so a single version cannot be pinned and checksums cannot be kept current.
- Therefore the best option is to **monitor these scripts for changes and triage the changes** for malicious alterations. The changes are in minified bundles; detection and triage must both be fast; humans cannot do this 24/7. "But agents are great at it."

### Step 1: identifying when scripts change
- Running agents constantly or on a schedule to check for changes is "quite expensive and inefficient". Instead: a **deterministic trigger**, a scheduled job on a tight interval.
- The job fetches the third-party scripts and diffs them against the previous known-safe baseline; built with GitHub Actions, `curl` and a browser-like user-agent (some script hosts return 404 otherwise).
- Example workflow: `cron: "*/10 * * * *"` plus `workflow_dispatch`, `permissions: contents: read`.
- The job stores checksums and previous versions of each monitored script and notices any change.
- Screenshot: a "Third-party script monitor" workflow with 821 runs, each taking about 12 to 37 seconds; the visible scheduled runs are 11 to 16 minutes apart rather than 10.

### Step 2: triage and remediation
- A **custom webhook automation** (links Factory docs; our S-511) attached to a "Security Operations Workstream"; its URL is configured in the GitHub Actions job.
- On a change, the job posts the script information and the diff to the URL, which wakes a Droid on a **Droid Computer in the cloud**: the defensive workstream must not depend on one engineer's laptop being open.
- **Context hygiene:** the agent receives only the diff plus where to fetch the full scripts if needed; no reason to fill the context window with whole scripts.
- **Three outcomes:** the agent decides the change is benign (for example an upstream configuration change); or it needs human attention, and it messages the owner of the code or script on Slack; or, worst case, it **automatically opens a PR to quarantine or remove the script** and chases the right people to merge it.
- Screenshots: an automation named "SOC: script change → workstream"; the agent downloads the monitor run's artifact with `gh`, checks both hashes, and compares old and new renderings as text. A sample verdict: **BENIGN**, a HubSpot embed script on factory.com went back to an earlier build, the exact reverse of an alert some 25 minutes earlier (607 lines added, 799 removed, mirroring the earlier diff); both files match the hashes in the alert; the new file is the previous baseline build.

### Step 3: self-improvement
- Principle: clearly benign signals should never bother a human; unclear or concerning signals should always loop in a human; concerning ones also trigger proactive defensive actions.
- The agent can **keep notes about past triage decisions**, so the workstream learns which signals do not need a human, which proactive actions humans asked for, and which responses proved effective for each kind of alarm.

### Conclusion: four principles
1. Use existing deterministic sensors, and build new ones where needed, to detect risks and threats.
2. Send alarms to agents running in the cloud for processing, triage and escalation to a human, or automated remediation where necessary.
3. Use long-running agents with persistent environments so the workstream can learn and improve over time.
4. Operationally sensitive automations and workstreams should run in the cloud, not depend on a laptop being open.
- Factory also uses Droids and automations to monitor and triage security alarms, to monitor APM anomalies, and for active threat hunting. Self-described as "a relatively simplistic example".

### Concepts raised (for this research pass)
1. Client-side third-party script supply chain (scripts loaded at runtime by URL, unpinnable).
2. Subresource Integrity as the pinning control, and why it fails for dynamic vendor scripts.
3. Deterministic sensor (cron, fetch, hash, diff against a known-safe baseline) instead of a polling agent.
4. Alarm → webhook → agent in the cloud, not on a laptop.
5. Diff-only context with fetch-on-demand.
6. Three-way triage: benign (silent), unclear (ask the owner), malicious (quarantine PR and chase the merge).
7. Self-improvement through agent notes on past triage decisions; long-running agents with persistent environments.
8. Broader: package worms (Shai-Hulud), APM anomaly triage, threat hunting.

## Key quotes
1. (Step 1) "Instead, we setup a deterministic trigger: a scheduled job that runs on a tight interval."
2. (Step 2) "Droid only receives the diff of the changes, and information about where it can fetch the whole scripts if it needs them."
3. (Step 2) "In a worst-case scenario, it will automatically open a PR to quarantine or remove the script, and chase down the right individuals to get it merged."
4. (Step 3) "Clearly-benign signals should never bother a human, and unclear or concerning signals should always loop in a human"
5. (Conclusion) "Use long-running agents with persistent environments so that the Workstream can learn and improve over time."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Security design: "Security lane: an add-on pack … a `schedule` lane whose skill raises private requests [S-355]" | Factory rejects a scheduled agent as "expensive and inefficient"; a scheduled *deterministic job* wakes the agent only on change | ⚠️ differs: sensor first, agent on `alert` |
| Security design, Memory: "No shared memory store outside git" | Factory's agent keeps notes on past triage decisions across runs on a persistent computer | ⚠️ direct conflict (deliberate on our side) |
| Runtime: one sandbox per run, destroyed at the end; only Postgres and the branch are durable | Principle 3 asks for long-running agents with persistent environments | ⚠️ conflict (deliberate on our side) |

## Relevance to our framework
Per concept, against the closed designs (the detailed evidence is in S-511 to S-516):

| # | Concept | Our coverage | Where |
|---|---|---|---|
| 1 | Third-party browser scripts as supply chain | **Missing.** Security "Supply chain" covers packages, MCP tools, packs, service image and the model provider: things the *factory* loads. Scripts the *client's product* loads at runtime are not named | Security, Supply chain (one bullet pointing to the security add-on pack) |
| 2 | SRI / pinning | **Missing for client web code**; the same idea is covered for our own parts (invariant 7: tools pinned by digest or hash; packs and image by pinned digest) | Security add-on pack skill: propose SRI and `Integrity-Policy-Report-Only` where scripts are static (S-513) |
| 3 | Deterministic sensor wakes the agent | **Partly.** The `alert` and `schedule` triggers exist (factory-as-code, Lane); signals: "event triggers start from fixed event fields". But the security lane is specified as a scheduled agent, the opposite pattern | Security, Detection and response, "Security lane" line: sensor in the client's CI, lane on `alert` |
| 4 | Alarm to a cloud agent, not a laptop | **Covered.** Runtime, Defaults per size: autonomous lanes need "one always-on Linux host"; webhooks are signature-checked (security, Beyond one run). Model-access personal mode and `factory start` are laptop-only, so no security lane can run on a seat | Model-access, Personal mode: say explicitly that `alert` lanes are refused on route `seat` |
| 5 | Diff-only context | **Partly.** The pattern is fine, but the diff is attacker-written text. Security Rule of Two and invariant 2 treat it as data; signals 1 and 2 keep raw text away from tool-holding runs until accept | Security, Rule of Two: name "alert payloads from a sensor" as A |
| 6 | Benign / ask owner / quarantine PR | **Partly.** Quarantine PR = an ordinary lane PR under merge tiers; "ask owner" = `raise` (agent-requests) or the digest. **Missing:** silent auto-close on a model verdict (value 5 forbids relying on a model's judgement) and an urgent page to the code owner (telemetry Alerts pages operators only for three ERROR cases) | Security, Detection and response + telemetry, Alerts |
| 7 | Self-improvement via agent notes; persistent environments | **Covered, by refusal.** Security, Memory: no store outside git; invariant 1; runtime: sandbox destroyed per run. The compatible form is context, "How context learns": lessons by pull request | Context, How context learns (triage lessons as a reviewed file) |
| 8 | Package worms | **Covered** (security, Supply chain, Packages: cooldown, install scripts off; S-349, S-351) | — |

- **(a) Pattern:** cheap deterministic sensor → agent triage on change only → human or quarantine PR.
- **(b) Lightest adoption:** no service change. A security add-on pack ships a client-CI workflow (cron, fetch, hash, diff, store baseline as an artifact) that posts to the factory's `alert` trigger with fixed fields (script name, old and new hash, artifact link); the lane's skill triages and either raises a private request or opens a quarantine PR that a human merges. Verdict "benign" is recorded in the digest count, not silently dropped.
- **(c) Values:** serves *borrow proven parts* (cron, curl, hashes), *autonomy inside bounds*, *protect human attention*. Strains *safe by structure* if "benign" auto-closes on a model's judgement or if the agent keeps unreviewed memory; our design keeps both out.
