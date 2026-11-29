# Review C: red team and real world

> Of [draft v0](v0.md), 2026-11-29. The draft contains a compromised *run*, not yet a compromised *service, CI, operator or reviewer*. No fix adds a component.

## Blockers
| # | Scenario | Thinnest fix |
|---|---|---|
| 1 | **Human review is the only memory wall, and it tires.** An injected run hides instructions in an `AGENTS.md` or skill diff (HTML comment, invisible Unicode); a founder merges on a phone [S-339, S-353]. | Context and skill changes get their own PR, never auto-merged, counted in the review budget. The service refuses hidden characters and comments in those files. |
| 2 | **Unreviewed things later runs trust.** The sandbox-built image cache; the skill-written "generated" cache; a resume reading its branch, CI logs and PR comments. | Cache only from protected-branch commits, built by fixed tools. Branch, CI output and comments are untrusted input. |
| 3 | **Auto-merge makes code memory.** At level 4 a merged `devcontainer.json`, lockfile or workflow reaches all future runs and production unseen. | Auto-merge never touches paths that agents or CI load. One fixed list in the service. |
| 4 | **The service is the crown jewel and §2 omits it.** It holds the App key, model key, Postgres and the root-equivalent runtime channel, and parses hostile sandbox output and webhooks. | Add a table, "if the service is compromised". The forge's branch protection, which the App cannot bypass, is the final gate; the service rebuilds commits from files and runs no git on sandbox-written state; webhooks are signature-checked; dumps are encrypted. |
| 5 | **CI is outside the proxy.** Agent code runs in client CI with open egress, so "C is cut" is false there: a test posts the repo out. Previews expose agent code; persistent runners give a foothold. | Extend the level-3 CI check: factory branches get no secrets, a read-only token, no persistent runners, previews only behind a protected environment. State the residual: code can leave through CI. |
| 6 | **We are an insider across all clients.** One poisoned pack, service image or operator laptop reaches every silo; Line A gives us standing access. | One App and one model key per client. Pack and image updates arrive as a digest-pinned PR the client merges, after the same 7-day age. Operator access is time-limited and logged where the client can read it. |
| 7 | **The approved brief launders the injection.** Triage writes it from attacker text; accept is one click; the item can change afterwards; Slack is not a forge identity. | Fixed fields, length caps, shown in full. Accept needs a forge-authenticated session. The run starts from the snapshot stored at accept. |
| 8 | **`egress: open` with a private repo** is A, B and C together. Mirrors that accept uploads are an exit [S-333]. | Invariant: `open` is refused when a private repo is mounted. Mirrors are GET-only. |
| 9 | **Model provider.** A fallback during an outage silently breaks pinned terms [S-358]; a leaked key spends without limit. | Fail closed: runs queue. Spend cap per client key. An agent's review never counts as a gate. |

## Cut or soften
- **Falco at Solo**: nobody reads the alerts. Show the proxy's denied-egress count in the digest instead.
- **Security lane**: add-on [S-344].
- **"Auto-rebuilt images"** names no owner. The health endpoint reports host and image patch age; autonomous lanes stop past 14 days [S-343].

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Honest limit | Requester, reviewer and operator are one person | Two people on always-human paths | Code owners |
| Auto-merge | Off | Level 4 apps, with fix 3 | The same |
| Host | Dedicated KVM host with unattended patching; laptop for sessions only | Line A VM; we patch, access logged | Client's cluster |
| Detection | Proxy denials in the digest; kill switch | Falco on Line A, watched by us | Client's SOC |
| CI | Hosted runners, fix 5 | The same | Runner egress restricted |
