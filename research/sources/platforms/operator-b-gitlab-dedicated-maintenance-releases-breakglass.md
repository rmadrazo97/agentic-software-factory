# GitLab Dedicated: "Maintenance operations", "Releases and versioning", "Access controls" (+ GitLab runbook "Breakglass" for Cells)

> **Source record**
> - **ID:** S-457
> - **Author / org:** GitLab (product docs; Infrastructure/SRE runbooks)
> - **Type:** platform/repository (official documentation and public operations runbook)
> - **Date:** unknown (living docs; read 2026-11-30)
> - **URL:** https://docs.gitlab.com/administration/dedicated/maintenance/ (+ https://docs.gitlab.com/administration/dedicated/releases/, https://docs.gitlab.com/subscriptions/gitlab_dedicated/ read as Markdown source `doc/subscriptions/gitlab_dedicated/_index.md` in gitlab-org/gitlab, https://runbooks.gitlab.com/cells/breakglass/)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: the maintenance and releases pages, the "Access controls" and "Monitoring" sections of the Dedicated overview, and the Cells break-glass runbook (overview, access paths, "When to escalate", "Levels of access") were read. The internal Dedicated break-glass procedure linked from the docs (gitlab.com/gitlab-com/gl-infra/gitlab-dedicated/incident-management, `procedures/break-glass.md`) sits behind a bot challenge and was **not read**. The runbook describes GitLab Cells (GCP), which the runbook says is the Cells version of the Dedicated process; Dedicated itself runs on AWS.
> - **Cited in:** —
> - **Agenda:** Q32, Q16
> - **Content policy:** notes only (GitLab docs are CC BY-SA 4.0; paraphrased here), short quotes

## Summary
GitLab Dedicated is GitLab's single-tenant SaaS: one isolated AWS account per customer, operated by GitLab. It is the closest large-scale model of "one vendor operates many separate client installs". Three practices stand out. **Upgrades are boring by policy**: every tenant runs the previous minor version (N-1), upgrades land in a weekly maintenance window the customer picks once, and waves are staggered by region (T+5, T+6, T+10 days after a release). **Engineers have no standing access** to tenant environments: emergency access goes through a single Hub account, an approval process and a temporary role, all logged. **Holidays stop change**: a "production change lock" pauses deploys, config changes and automated maintenance when the team is thin.

## Detailed notes

### Maintenance windows (maintenance page)
- Maintenance runs in a **weekly window chosen at onboarding**, which cannot be changed after the instance is created. Windows (UTC): EMEA Tuesday 01:00–05:00; Americas option 1 Tuesday 07:00–11:00; APAC Wednesday 13:00–17:00; Americas option 2 Sunday–Monday 21:00–01:00. The Government offering uses fixed Tuesday–Thursday windows, with Monday reserved for internal validation.
- Work in the window: application and OS patches and upgrades, OS restarts, infrastructure upgrades, security and availability enhancements, feature enhancements.
- Expected impact: no downtime for the whole window; a restart blip of under one minute is possible; long-running connections may drop. Degradation inside the window **does not count against the SLA**.
- **Zero-downtime upgrades** rely on backward-compatible changes, content-hashed static assets and sticky routing per browser.
- Resizing the reference architecture makes the instance read-only, one size step per hour at most.
- **Emergency maintenance** (for example an S1 security fix) can happen outside the window and cannot be postponed; changes still go through internal review and approval; notices go to the customer's operational contacts in Switchboard (the tenant portal).
- **Production change lock (PCL)**: during periods of reduced team availability, such as major holidays, GitLab pauses Switchboard config changes, deployments, infrastructure changes, automated maintenance and new onboarding. An upgrade that falls in a PCL moves to the first window after it.

### Releases and versioning (releases page)
- **N-1 policy**: tenants run the minor version before the current public release, so new features arrive roughly a month after release. Stated reasons: more testing time, security patches still arrive via emergency maintenance, and a predictable cadence.
- **Staggered waves** after a minor release on day T: EMEA and Americas 1 at T+5, APAC at T+6, Americas 2 at T+10, each inside the customer's window. Government upgrades follow internal validation.
- Cadence: per month one minor and two patch releases, plus critical patches. Critical fixes must be merged two business days before the patch date, are validated in staging within 0–24 hours, then deployed by emergency maintenance. Private "internal releases" fix critical vulnerabilities before public disclosure.
- Customer control is narrow: choose the window at onboarding, and request a specific backport by ticket (reviewed case by case).

### Access controls (Dedicated overview, "Compliance")
- Least privilege; access to the AWS organisation limited to select team members; a **single Hub account for automated actions and emergency access**; Dedicated engineers have no direct access to customer environments.
- In emergencies engineers must use the Hub account, request access through an approval process, and assume a temporary IAM role. All actions in Hub and tenant accounts go to CloudTrail.
- Tenant accounts run AWS GuardDuty; the security incident response team watches infrastructure logs. Customers can read their application logs.
- Optional customer-managed KMS key for data at rest.

### Break-glass runbook for Cells (runbooks.gitlab.com)
- Rationale: SREs have **no default read/write access** to Cells infrastructure, to limit blast radius from security incidents or from scripts run locally against production.
- Access is through SSO into a hub account, then a per-tenant operator role. The break-glass CLI flow grants cloud-account access only, not Kubernetes; cluster access goes through a time-limited "operator shell" pod whose proxy closes when the pod's timeout elapses. VM access (via the cloud's session manager) should be read-only; state changes go through change management.
- **Four entitlement levels via the cloud's privileged access manager**, each requested per tenant project for **1800 seconds (30 minutes)** with an issue link as justification:
  - `org_read`: list resources across the organisation, for discovery.
  - `project_read`: view one tenant's resources.
  - `project_admin`: read/write operations on one tenant; **requires an approver** from the SRE/infra managers group and normally an issue.
  - `project_breakglass`: the same rights as admin, **no approver**, intended for incident response "when there is low team member availability", as a last resort.
- A decision tree picks the level: not in an incident and know the tenant → read; need a change → prefer infrastructure-as-code; in an incident and need to write → admin if teammates are available to approve, break-glass if not; sync IaC afterwards.

## Key quotes
1. "Maintenance is performed during scheduled weekly windows outside standard working hours." (maintenance page)
2. "If a PCL is active during your scheduled upgrade, the upgrade is deferred to the first maintenance window after the PCL ends." (maintenance page)
3. "GitLab Dedicated engineers do not have direct access to customer environments." (overview, Access controls)
4. "This access does not require an approver." (runbook, `project_breakglass`)
5. "We should use breakglass as a last resort when we need to make an emergency change to speed up incident response." (runbook)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Security: "operator access is time-limited and logged" | GitLab does exactly this: per-tenant 30-minute grants with an issue link, approval for write access, CloudTrail logging | ✅ confirmed as industry practice |
| Security: "Auto-rebuilt images; patch age reported and warned, no stop… A stop would tie clients to our release rhythm" | GitLab, as operator, does impose its rhythm (N-1, fixed windows, emergency maintenance that cannot be postponed); customers choose only the window | ⚠️ differs: a managed operator usually owns the rhythm; our "client merges the update PR" is stricter on client control |

## Relevance to our framework
- **Fits:** runtime "Line A: one VM per client, operated by us" and security "us as cross-client insider". GitLab's per-tenant cloud account is our per-client VM; its Hub account is our operator workstation.
- **(a) Patterns.** (1) No standing operator access; per-client, time-boxed grants with an issue link; write access needs a second person; a break-glass level skips approval only when nobody else is available, and is reviewed after. (2) N-1 version policy plus a fixed weekly window per client. (3) A change lock when the team is thin (holidays, the solo operator's vacation).
- **(b) Lightest adoption.** Line A: operator SSH/console access is off by default; opening it is a `factory` action that writes `operator.access` (already in security and telemetry) with an expiry of 30–60 minutes and a work-item link. Two-person firms: write access needs the other person's ack in chat; solo: break-glass only, every use listed in the client's weekly digest. Clients get one weekly maintenance window in deployment config (not the manifest), and image upgrades go out N-1 behind our own factory. A "change lock" is one date range in our fleet config that pauses all Line A upgrade PRs.
- **(c) Values.** Serves *safe by structure* (no standing access) and *the client owns it* (logs land in the client's telemetry). Strains *thin by default* slightly (an access-grant path); GitLab's operator-owned rhythm strains *the client owns it*, so keep our client-merged update PRs and borrow only the window and N-1.
