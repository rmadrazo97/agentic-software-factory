# Review C — real world and safety (telemetry v0)

> 2026-11-29 · *(unsourced)* = no source record; verify.

## Blockers

**B1. The sandbox OTLP route is an open exfiltration channel.** Masking is a denylist of known content keys. A fooled agent puts source or customer rows in span names, tool names, status messages, events or invented attributes, which reach a SaaS past the egress allowlist.
*Fix:* for `origin: sandbox`, an **allowlist**: fixed keys, numeric or enum values, short pattern-matched names; drop events and links. Cap spans per run at the proxy.

**B2. Sandbox input can silence security events.** One pipeline: a malformed span drops the batch (invariant 5); a flood trips the memory limiter or plan quota. `tamper.signal` then never reaches Langfuse, where the Tamper alert lives.
*Fix:* separate Collector pipelines and queues for service and sandbox. The service itself sends `ERROR` events to operator chat; Langfuse is the backup.

**B3. The brief leaves by default with no DPA.** Traces are personal data, yet a DPA is required only for `content`. On Hobby, data outside the 30-day view window still exists [S-364]. Patterns miss names.
*Fix:* default exports **no brief**: run ID and a link to the run log. Brief and content are one opt-in, DPA first. Retention: take 30 days. *(Spike: deleting beyond the view window; DPA on Hobby.)*

**B4. Our cross-client access is undesigned.** With one organisation of ours holding every client's project, one phished operator reads all; project-level roles are paid, read access is unlogged [S-364], isolation is logical [S-365].
*Fix:* answer open question 1 now: **the client owns the organisation**. Our people are invited by name as Viewers with 2FA; each grant is an `operator.access` event.

**B5. "A leak writes noise" understates the ingest key.** It forges security spans, burns paid quota, and plants text that the later learning-loop skill or sweep agent reads: stored prompt injection.
*Fix:* key expiry and rotation [S-364]; trace readers treat traces as untrusted input and hold no write rights; narrowest key for the delete job *(spike)*.

## Should fix
- **Trust.** A compromised service forges everything; say so. Name who can write the proxy log.
- **Alert fatigue.** Denied egress is normal agent behaviour; a bad webhook signature is internet background noise yet pages "at once" as `tamper.signal`. Count both in the digest; page only on proxy stopped, orphan and `isolation.unavailable`. Thresholds after two weeks of baseline.
- **Volume.** A 24/7 agent emits thousands of tool spans a day; plans bill per observation *(unsourced)*. Harness spans off by default; add a monthly estimate per size.
- **Outage.** No backfill: state that gaps are permanent.
- **Region.** Fixed at onboarding. The US parent (ClickHouse, Inc.) belongs in the compliance sheet.
- **Existing Datadog or Grafana.** `exporter` is single-valued but SMB needs two. Make it a list, define alerts on neutral attributes, and skip Langfuse where the client's backend takes OTLP.

## Defaults per size
| | Solo | Startup | SMB |
|---|---|---|---|
| Backend | Langfuse Cloud EU, client-owned | Cloud Pro, client-owned | Client's own OTLP backend first; self-hosted Langfuse second |
| Exported | Run, step, security events; no brief, no harness spans | Same; harness spans per run | Client's choice |
| Text | None | Brief and content with DPA | Self-hosted only |
| Retention | 30 days, delete job | 30 days, project setting | Client policy |
| Paging | Service to chat: three tamper cases | Plus blocked-actions after baseline | Client's SOC |
| Our access | None standing | Named Viewers | Client's SSO |
