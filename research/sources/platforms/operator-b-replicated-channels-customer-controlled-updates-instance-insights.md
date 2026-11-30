# Replicated docs: "About channels and releases", "Updating applications" (Admin Console) and "About instance and event data"

> **Source record**
> - **ID:** S-459
> - **Author / org:** Replicated
> - **Type:** platform/repository (official documentation)
> - **Date:** unknown (living docs; read 2026-11-30)
> - **URL:** https://docs.replicated.com/vendor/releases-about (+ https://docs.replicated.com/enterprise/updating-apps, https://docs.replicated.com/vendor/instance-insights-event-data)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the three pages were read through a summarising fetch, not line by line. The Data Transmission Policy, the Enterprise Portal docs and the support-bundle docs were not read; a search snippet about support bundles (Sev 1 issues "resolved up to three times faster" with a bundle) was not verified on the page and is not used.
> - **Cited in:** —
> - **Agenda:** Q32
> - **Content policy:** notes only (copyrighted documentation), short quotes

## Summary
Replicated is the common toolkit for vendors who ship software into **customer-run** environments (self-hosted, air-gapped). Its model is the opposite end from GitLab Dedicated: the vendor controls *what* is offered, the customer controls *when* it is applied. A release is immutable once promoted to a **channel** (Unstable → Beta → Stable); each customer is assigned to one channel; releases can be marked "required" so they cannot be skipped. On the customer side the Admin Console checks for updates every four hours but **deploys nothing automatically by default**, and when auto-deploy is turned on it runs only if preflight checks pass. Instances report version and status back to the vendor so it can see adoption per channel.

## Detailed notes

### Channels and releases
- A release bundles the app's Helm charts or manifests plus installer manifests. It **cannot be edited after promotion**.
- Default channels: **Unstable** (internal testing), **Beta** (release candidates, early adopters), **Stable** (GA). Most customers should sit on Stable. Vendors can create more channels.
- Each customer is assigned a channel and sees only releases promoted to it. Recommended flow: test on a channel with no real customers, then promote.
- Semantic versioning can be enforced per channel; the console uses it for precedence.
- **Required releases** ("prevent this release from being skipped") must be installed before later ones; enforced by the cluster installers, not by plain Helm.
- **Demotion** removes a release from availability but does not remove it where installed; after a required release is deployed, rollback below it is blocked.
- The Channels page shows **adoption rate** of a channel's releases among its customers, and active/inactive customer counts.

### Customer-side updates (Admin Console)
- The console checks for new versions on a schedule, default **every four hours**; options hourly, daily, weekly, never or a cron.
- Auto-deploy is opt-in: for semver channels the customer chooses which version types deploy automatically (e.g. patch and minor only).
- Auto-deploy happens only if preflight checks pass. Not supported in air-gapped installs or the Embedded Cluster installer.

### Instance data sent to the vendor
- Online instances send current version, status, cluster info, component versions, app status (ready/degraded) and optional vendor-defined custom metrics.
- Triggers: every four hours, on update checks, on status change, after a deploy; installer lifecycle events in real time.
- **Air-gapped** instances store telemetry in a Kubernetes Secret; it reaches the vendor only when a **support bundle** is generated and uploaded.
- Customers can change or disable automatic update checks, which changes reporting frequency. The page does not describe a customer switch to turn off SDK reporting.

## Key quotes
1. "A release cannot be edited after it is promoted to a channel." (releases-about)
2. "Replicated recommends that you assign most of your customers to the Stable channel." (releases-about)
3. "By default, the Admin Console does not automatically deploy any version of an application." (updating-apps)
4. "The Admin Console only deploys new versions automatically if preflight checks pass." (updating-apps)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Security: "updates are pinned pull requests the client merges" | Replicated's default is the same split: vendor publishes immutable releases to channels, customer decides when to deploy, auto-deploy is opt-in and gated by preflights | ✅ consistent with a proven vendor model |
| Runtime (Solo): "Client pulls the new image" | Matches the customer-pull model with an update check and preflights | ✅ consistent |

## Relevance to our framework
- **Fits:** runtime "Upgrades: client pulls the new image (Solo) / we do (Line A) / client's platform team (SMB)"; agents "Upgrades" (pins, `runners.next`); security "patch.stale" (14 days); telemetry (no text leaves).
- **(a) Pattern.** Immutable releases on channels; each client is assigned a channel; "required" releases cannot be skipped; customer-controlled deploy, auto-deploy opt-in and gated on preflight checks; vendor sees version adoption per channel.
- **(b) Lightest adoption.** Use git tags of our pack and service image as the immutable releases and two channels only, `stable` and `early` (the "ring" in S-458 is the same idea). The update bot opens the pinned PR in each client's `.factory/` from the client's channel. Preflight = the client's own CI on that PR plus the runtime health endpoint. Adoption view: the service already reports its image digest and pack version in telemetry fixed fields, so our fleet sheet can be the list of clients × running version, read from the per-client Langfuse orgs where we are Viewers (no new collector). Mark security releases "required" by having the bot label them and the `patch.stale` warning count from them.
- **(c) Values.** Serves *the client owns it* and *borrow proven parts* (tags, PRs, CI as preflight). Serves *thin* if we stop at two channels. Strain: client-paced updates leave old versions in the field; `patch.stale` and a "required" label are the counterweight.
