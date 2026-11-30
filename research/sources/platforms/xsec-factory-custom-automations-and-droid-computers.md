# Factory docs: "Custom Automations" (schedule, Slack, GitHub and webhook triggers) + "Droid Computers" overview

> **Source record**
> - **ID:** S-511
> - **Author / org:** Factory (factory.ai) product documentation
> - **Type:** platform/repository (vendor docs)
> - **Date:** unknown (live docs, read 2026-11-30)
> - **URL:** https://docs.factory.com/automations/custom (+ https://docs.factory.com/droid-computers/overview), read via their `.md` versions
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read for both pages (linked pages on service accounts, environments and Remote Control not followed)
> - **Cited in:** —
> - **Agenda:** Q28, Q17
> - **Content policy:** notes only (copyrighted)

## Summary
The two pages S-510 links as the building blocks of Factory's self-defending security workstream. **Custom automations** pair a trigger (schedule, Slack message, GitHub event or inbound webhook) with standing instructions and start an agent session when the trigger fires; webhook automations are authenticated by a shared secret header, capped per hour, deduplicated, and can only run on cloud compute. **Droid Computers** are persistent, Factory-hosted VMs that keep packages, files, services and configuration between sessions. Together they show the vendor's model for an always-on agent lane: event-driven, cloud-hosted, and **stateful across runs**, with a per-automation `memory/` folder that runs read and write. That last part is the opposite of our "nothing a run writes is read by a later run" invariant.

## Detailed notes

### Custom automations
- **Parts of an automation:** trigger; instructions (prompt, optional model and reasoning level); run identity (yourself, or a shared service account); run target (a Droid Computer, your own machine through the desktop app, or GitHub Actions for GitHub automations); visibility (private or shared, and who can open the sessions it creates).
- **Triggers:** scheduled (plain-language frequency or five-field cron, in UTC); Slack (top-level channel messages, with keyword, sender and bot filters); GitHub (runs inside GitHub Actions on PR, comment, push, label and check events, or a schedule; creating one opens a setup PR that must be merged first); **webhook** (HTTP POST to an automation-specific URL).
- **Webhook delivery:** URL of the form `https://api.factory.ai/api/webhooks/automations/<id>`. The receiver answers immediately, before the run starts. **The raw request body is passed to the run** so the agent can read the triggering event. An optional payload filter (a JavaScript regex over the raw body) decides which deliveries start a run.
- **Outcomes logged per delivery:** Dispatched, Filtered, Deduped (identical body within 10 minutes), Rate-capped, Skipped, Failed. Records kept 30 days and hold outcomes, not payloads.
- **Webhook authentication:** a secret sent in an `X-Webhook-Secret` header (preferred) or as a `secret` query parameter for senders that cannot set headers (the docs warn a URL secret can leak into sender logs). Factory stores only a hash of the secret; rotation keeps the URL and invalidates the old secret at once.
- **Limits:** `401` wrong secret, `404` unknown URL, `413` body over 200 KiB, `429` over 60 accepted requests per minute. **Runs per hour capped at 10 by default**, settable 1 to 60.
- **Where runs execute:** webhook automations cannot run on your own machine (Droid Computer or an Environment only). Scheduled and Slack automations may run on your machine; if a scheduled run has not started within 15 minutes, Factory records a miss and alerts; after 10 days of misses the automation pauses. Environment-backed runs start on a fresh computer each time.
- **Identity:** runs as yourself use your connector access and post to Slack as you; runs as a service account use its access and billing (Manager or Owner role required).
- **Agent-managed automations:** a Droid can create, edit and run automations from a session; whether it asks first depends on the autonomy level. Listing is read-only; creating, editing or running is medium risk; deleting, or creating a service-account automation, is high risk.
- **Standing state:** a scheduled automation's instructions live in `HEARTBEAT.md` (up to 256 KiB). Its folder also holds `VISUAL.html` (a dashboard the agent updates), **`memory/` ("state and notes carried between runs")**, `reports/` and `skills/`. Runs are told not to edit `HEARTBEAT.md` unless instructed, "because anything written there becomes an instruction for every later run".
- **Alerts on failure:** the owner gets an email on the first failure, then a daily digest; automations owned by a service account send none. Five consecutive scheduled failures pause the automation.

### Droid Computers
- Persistent compute environments hosted and managed by Factory; they **retain state**: installed packages, files, running services and configuration persist between sessions. Auto-pause when idle, auto-resume on a new session. Can be created from a clean image or from an Environment snapshot; later Environment rebuilds do not update an existing computer.
- Bring-your-own machines connect through a separate Remote Control feature.
- **Isolation:** platform-managed computers block all public inbound traffic at the provider network level; all access (sessions, SSH, IDE, port forwarding) goes through the daemon's outbound relay. `factory-user` has passwordless `sudo` "by design"; kernel isolation confines it to the guest VM.
- **Credentials:** a Factory-generated SSH key pair; **Git credentials are added automatically** for users with a personal GitHub integration and refresh as access changes. Commit signing is not managed.
- **Pools:** delegations with Persistent compute run on a pool of computers owned by an Agent Profile's service account; 1 to 50 parallel workers per machine (default 3).

## Key quotes
1. (Custom Automations, Webhook) "Factory passes the raw request body to the run, so Droid can read the event it was triggered by."
2. (Custom Automations, Prompt size limit) "Runs are told not to edit `HEARTBEAT.md` unless its instructions say to, because anything written there becomes an instruction for every later run."
3. (Droid Computers) "They **retain state**: installed packages, files, running services, and configuration all persist between sessions."
4. (Droid Computers, Security) "Platform-managed Droid Computers block all public inbound traffic at the provider network level."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-510: the defensive workstream runs on a cloud Droid Computer, not a laptop | Webhook automations cannot run on your own machine; they need a Droid Computer or Environment | ✅ confirmed |
| S-510: the agent keeps notes about past triage decisions | Each automation folder has a `memory/` directory for state and notes carried between runs | ✅ the mechanism exists |
| Security design: a run starts from the brief stored at accept; nothing a run writes is read later except through git (invariant 1) | Factory's design carries agent-written `memory/` and an agent-editable `HEARTBEAT.md` between runs, and passes the raw webhook body | ⚠️ opposite design choice |

## Relevance to our framework
- **Triggers: covered.** Our lane `triggers` already include `schedule` and `alert` (factory-as-code, Lane), and webhooks into the service are signature-checked (security, Beyond one run). Factory's delivery controls are worth copying as **defaults on the `alert` trigger**: dedupe identical bodies within a window, a per-lane hourly run cap, a body size limit, and a delivery log that stores outcomes, not payloads. Our cost and raise caps (agent-requests, Flood control) are the right place; nothing new is needed beyond a per-lane alert cap.
- **Raw body to the run: partly covered, and we are stricter.** Signals, The acceptance gate: event triggers start from *fixed event fields*. For a script monitor the fixed fields are script name, old hash, new hash and a link to the CI artifact; the diff itself is fetched inside the sandbox as untrusted data (security invariant 2).
- **Persistent memory and computers: covered by refusal.** Security, Memory, caches and resume, and invariant 1; runtime, What survives a crash ("Only Postgres and the run's git branch are durable"). Factory's own docs show why: a file that "becomes an instruction for every later run" is exactly the poisoning channel S-339 describes. The compatible version is context, How context learns: a triage lesson goes into a reviewed file by pull request.
- **Git credentials auto-added to the agent computer: our identity design forbids it** (identity: the sandbox holds no forge credential).
- **(a) Pattern:** event-driven automation with delivery hygiene (secret header, dedupe, rate cap, outcome-only log). **(b) Lightest adoption:** state these as defaults for the `alert` trigger in the security add-on pack's documentation; no new service field. **(c) Values:** serves *borrow proven parts* and *autonomy inside bounds*; Factory's persistent memory strains *safe by structure*, which is why we keep learning in git.
