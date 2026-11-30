# Agentic alert triage in production SOC products: Microsoft Defender "Security Copilot Phishing Triage Agent" + Google Security Operations "Triage Agent"

> **Source record**
> - **ID:** S-516
> - **Author / org:** Microsoft Learn (Defender XDR docs, page dated 2026-07-02, updated 2026-08-11) · Google Cloud (Google Security Operations docs)
> - **Type:** platform/repository (vendor product docs)
> - **Date:** Microsoft 2026-07-02; Google unknown (live docs)
> - **URL:** https://learn.microsoft.com/en-us/defender-xdr/phishing-triage-agent (+ https://docs.cloud.google.com/chronicle/docs/secops/triage-agent)
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** 🟡 partial: Microsoft page read in full; Google page read through a summarising fetch only (no quotes taken from it); Microsoft's "Security Alert Triage Agent" page and Google's IAM and playbook pages not read
> - **Cited in:** —
> - **Agenda:** Q28, Q17
> - **Content policy:** notes only (copyrighted)

## Summary
Two shipped products that do what S-510 hand-builds: an LLM agent wakes on a deterministic alert, investigates, issues a verdict with its reasoning, and lets humans focus on the rest. Both are deliberately narrow. Microsoft's agent may only **classify** user-reported phishing alerts: false positives are resolved, true positives stay open for an analyst. It runs under a dedicated least-privilege agent identity, and it "learns" only through **analyst feedback that an admin can review and reject**, translated into explicit lessons with a conflict check. Google's agent investigates SIEM alerts and returns a disposition, a confidence level and a timeline, and takes no action in the environment. Both answer S-510's "self-improvement" with a **reviewed, auditable lesson store** rather than free-form agent notes, which is close to our "learn by pull request".

## Detailed notes

### Microsoft Defender: Phishing Triage Agent (now part of the Security Alert Triage Agent, which extends it to some identity and cloud alerts in preview)
- **Trigger:** automatically when a user reports a suspicious email and an alert is created.
- **Tools:** email content analysis, file and URL detonation, screenshot analysis, threat-intelligence lookups, advanced hunting across data sources.
- **Action scope:** classifies each alert as True Positive or False Positive. **False positive → resolved**; **true positive → incident stays open and in progress for an analyst**. It assigns the alert to itself and tags the incident "Agent" so humans can filter its work. A natural-language rationale and a graphical decision tree accompany every verdict.
- **Identity:** a dedicated Microsoft Entra **Agent ID** (recommended) or a user account; least-privilege role. Required permissions: security data read, **alerts manage** (to classify), Security Copilot read, email metadata read, and email content read **only for emails associated with alerts**. The humans overseeing it should hold equal or higher permissions.
- **Learning from feedback:** an analyst who changes a classification explains why. By default this is **audit only**; it becomes a lesson only if the analyst ticks "Use this feedback to teach the agent", previews the lesson the agent derives ("Evaluate feedback"), and saves it. The evaluation runs basic safety checks and a **conflict check against earlier feedback**. One feedback per alert; it can only teach True/False Positive classification.
- **Lesson store governance:** a feedback management page lists each item with the original verdict, the change, the original text, the derived lesson, status (in use, not in use, conflict), author and IDs. **Rejecting a lesson needs the Security Administrator role**; rejected lessons stay for audit only. Removing the agent deletes all stored feedback.
- **Operations:** pause and run controls; performance tab with daily activity, mean time to triage and compute-unit consumption; all actions in Purview audit logs. Cost is metered in Security Compute Units, with a "cost per email processed" dashboard.
- Microsoft states each reported email can need up to 30 minutes of manual triage. It contrasts the agent with SOAR's static rule-based playbooks.

### Google Security Operations: Triage Agent ("Triage and Investigation Agent")
- Investigates alerts from data in the Google SecOps SIEM (not from SOAR connectors); auto-investigation can be filtered by rule name and log type.
- Tools: dynamic searches, threat-intelligence enrichment, command-line analysis, process-tree reconstruction, entity prevalence, case metadata.
- **Output:** a Gemini-written summary with **disposition (true or false positive), a confidence level** and an explanation; an investigation timeline (an alert judged low risk at the first stage stops there); suggested next steps.
- The page describes investigation and recommendations only, **no changes to the environment**.
- Starts 5 minutes after an alert by default (configurable up to 20); about 60 seconds typical, 20 minutes maximum. Alerts beyond a per-tenant limit are **not** analysed (no queue). Feedback is thumbs up or down, focused on the severity verdict. Audit logging available.

## Key quotes
1. (Microsoft, Agent trigger and flow) "If the alert is determined to be a false alarm, the agent classifies it as a False Positive and resolves it accordingly."
2. (Microsoft, Teach the agent) "The agent won't use this feedback to improve its decision-making until you explicitly select **Use this feedback to teach the agent**."
3. (Microsoft, Teach the agent) "the feedback evaluation performs basic safety checks to ensure that the applied feedback is relevant for the agent to use and doesn't conflict with previous feedback."
4. (Microsoft, Assign permissions) "This more limited permission provides the agent with access only to emails associated with alerts, rather than all emails."

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-510: an agent can triage alerts, closing benign ones and escalating the rest | Microsoft ships exactly this for phishing alerts: false positives resolved, true positives left to analysts | ✅ confirmed in a shipped product |
| S-510: the agent keeps notes on past decisions to learn | Microsoft's learning is human-initiated, previewed, conflict-checked and admin-rejectable; Google's is thumbs feedback. Neither lets the agent write its own memory | ⚠️ differs: products gate learning through people |
| S-510: worst case, the agent opens a quarantine PR | Neither product remediates on its own here: Microsoft classifies, Google recommends | ⚠️ products are narrower |
| Security design: Postgres run log is the audit record | Both products keep full decision traces and audit logs per verdict | ✅ same principle |

## Relevance to our framework
- **Verdict scope: partly covered.** An alert-triggered lane in our design can raise a request (agent-requests) or open a PR that a person merges (identity: no agent merges). That is *wider* than Microsoft's classify-only scope and should stay so only because merge is human. **Missing:** a rule for an agent closing an alert. Microsoft's split (benign closed, malicious left open) is the template; S-515 shows the risk sits in the closed pile, so our version should log and count, not delete (see S-515).
- **Learning: covered, and these products validate our choice.** Security, Memory: no store outside git. Context, How context learns: "A run corrected by a reviewer adds the lesson, one line, to the narrowest `AGENTS.md`, in the same pull request". Microsoft's lesson store is the same pattern in a SaaS: explicit lesson, human-approved, reviewable, revocable, with a conflict check. For a security lane, the lesson file (e.g. "HubSpot embed rebuilds are benign when the new hash equals a previous baseline") is a context path, so it never auto-merges (security, Files that agents load).
- **Identity: covered.** Identity, Identities: requester stamped for alert lanes; credentials per run through the proxy. Microsoft's "read only emails tied to alerts" equals our per-run mounts.
- **Rate limits: partly.** Google analyses nothing beyond its tenant limit; Factory caps webhook runs per hour (S-511). Our cost design lets `alert` runs start even at 80% budget (cost, the 80% row), so a noisy sensor needs a per-lane cap (agent-requests, Flood control, is the place).
- **(a) Pattern:** narrow verdict-only agent; dedicated least-privilege identity; human-gated lesson store; confidence-based routing (Google).
- **(b) Lightest adoption:** none in the service. The security add-on pack's triage skill outputs a fixed verdict field (benign, unclear, concerning) plus confidence into the run log; "concerning" opens a quarantine PR and raises a private request; lessons are proposed into a context file by PR.
- **(c) Values:** serves *borrow proven parts* (copy a shipped product's governance), *protect human attention*, *safe by structure* (learning cannot bypass review). Strains nothing as long as closing remains logged and counted.
