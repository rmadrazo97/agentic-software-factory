# Microsoft Entra "Manage emergency access admin accounts" (+ AWS Well-Architected "SEC03-BP03 Establish emergency access process")

> **Source record**
> - **ID:** S-463
> - **Author / org:** Microsoft (Entra ID docs); Amazon Web Services (Well-Architected Framework, Security Pillar)
> - **Type:** platform/repository (official documentation)
> - **Date:** Entra page updated 2026-06-04 (per page metadata); AWS page is the 2024-06-27 framework version, marked "for historical reference only" (the current-version URL returned 404)
> - **URL:** https://learn.microsoft.com/en-us/entra/identity/role-based-access-control/security-emergency-access (+ https://docs.aws.amazon.com/wellarchitected/2024-06-27/framework/sec_permissions_emergency_process.html)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ full content read (both pages returned in full)
> - **Cited in:** —
> - **Agenda:** Q16, Q32
> - **Content policy:** notes only (copyrighted documentation), short quotes

## Summary
Two cloud vendors' standard designs for "break glass": a path to admin access that works when the normal path (SSO, MFA device, approver) is down. Both agree on the shape: **pre-created** accounts or roles that **do not depend on the normal identity provider**; **at least two** for redundancy; strong, phishing-resistant credentials stored separately; **every use alerts** and is **reviewed afterwards**; the process is **documented, specific to a failure mode and drilled** (Microsoft: at least every 90 days). AWS adds two anti-patterns that matter for a tiny operator: an emergency path that depends on the same system as the normal one, and an emergency path used for convenience because it is easier than the pipeline.

## Detailed notes

### Microsoft Entra emergency access accounts
- Why: federation or identity-provider outage; all MFA devices unavailable (e.g. a cell-network outage); the last global admin leaves; disaster; or every admin role requires approval and no approver is left.
- Create **two or more** cloud-only accounts on the tenant's own domain, not federated or synced, not tied to any individual, not linked to employee phones.
- Passwordless, phishing-resistant auth (FIDO2 passkey recommended, or certificates), **different** from the methods normal admins use.
- Credentials must not expire or be cleaned up for inactivity; the admin role is **permanently active**, not "eligible" through just-in-time activation (so no approval is needed in the emergency).
- Exclude from conditional-access policies that block sign-in, so the account works in exactly the emergency it is for.
- Store keys in **separate, secure, fireproof locations** reachable by the authorised people; use a privileged access workstation.
- **Alert on every sign-in** (log query with threshold > 0, severity critical, email/SMS to admins) and run a **post-mortem review of every use**: drill, real emergency or misuse.
- **Validate at least every 90 days** and after staff changes: confirm sign-in and admin tasks work, alerts fire, the authorised list is current, people are trained, the process doc is current; change safe combinations when someone with access leaves.
- An alternative is one emergency account per admin, which improves accountability.

### AWS SEC03-BP03 (2024-06-27 version)
- Define which **failure modes** count as an emergency and how to confirm one (e.g. both primary and standby identity providers down); write a separate, simple process for each, and say when *not* to use it.
- **Anti-patterns**: untested processes and improvisation; an emergency path that **depends on the same systems** as normal access; **emergency access used in non-emergencies** because it is easier than the pipeline; insufficient logs or no alerting on misuse.
- Common guidance: pre-create everything (a dedicated emergency access account, roles in every workload account) so recovery needs no control-plane calls; put the process in incident plans; track requests in the normal ticket system tied to an incident; require **peer or management approval that works outside business hours**, with secondary approvers and escalation; log success and failure; alert on any use outside a declared incident; test in game days and DR tests.
- Two credential options: **one IAM user per emergency admin** (accountable, more credentials to maintain) or a **root user** in a vaulted credential store with several hardware MFA devices (one credential set, shared use audited via vault logs).
- Guardrails: service control policies that forbid deleting or changing the emergency roles; centralised CloudTrail; event rules that alert on any emergency-role activity.
- Identity Center outage: **emergency groups in the IdP with no members**, populated only when an emergency is declared.
- Level of risk if not done: Medium.

## Key quotes
1. "Use emergency access accounts only for emergency or "break glass" scenarios where normal administrative accounts can't be used." (Entra)
2. "Validate account functionality at least every 90 days." (Entra, guardrails summary)
3. "Your emergency access processes are used in non-emergency situations." (AWS, listed as an anti-pattern)
4. "The approval process should operate effectively both inside and outside business hours." (AWS)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Security: "operator access is time-limited and logged" | Both vendors add: a separate emergency path that skips normal approval, alerting on every use and a post-use review | ✅ consistent; our design lacks the emergency variant and the drill |
| Security: kill switch "pulled at run, app or factory level" by people | A kill switch is only useful if the person can still sign in when SSO or their phone is down; both docs design for that case | ⚠️ not covered in our design |

## Relevance to our framework
- **Fits:** security (`operator.access` event, kill switch, per-client keys), identity (one GitHub App per client), runtime Line A (we hold per-client VM access), Q16 continuity for a solo operator.
- **(a) Pattern.** Two paths into each client factory: the **normal** one (time-limited grant, logged, approved by a second person when one exists) and a **break-glass** one that works when the normal one cannot (approver asleep, SSO down, operator's phone lost, operator unavailable). Break-glass is pre-created, independent of the normal identity provider, alerts on every use and is reviewed; it is drilled on a schedule.
- **(b) Lightest adoption.** Per client: (1) the **client** holds the break-glass, not us: a sealed credential to their own factory VM or cluster and the GitHub App's admin, stored in their vault, so that if our firm disappears they still hold everything (value 9); (2) our operators' normal access is a time-limited grant logged as `operator.access`; (3) for a solo operator, a second named person (a partner firm or the client's tech lead) holds a sealed emergency key and the runbook, which is the continuity answer to Q16; (4) a 90-day drill: someone other than the usual operator signs in with the emergency path, the `operator.access` alert reaches the client, and the result goes in the digest. No new component: SSH keys or cloud roles plus the existing event.
- **(c) Values.** Serves *the client owns it* (they can always get in without us) and *safe by structure* (the emergency path is separate and loud). Strains *thin* (a quarterly drill and sealed keys per client). For a 1–3 person firm the drill is the real cost: about an hour per client per quarter.
