# Review C: red team and real world

> Of [draft v0](v0.md), 2026-11-29. The draft contains one compromised *run* well. It does not yet contain a compromised *service, CI, operator or reviewer*. Fixes below are invariants or onboarding checks; none adds a component.

## Blockers
| # | Scenario | Thinnest fix |
|---|---|---|
| 1 | **Human review is the only memory wall, and it tires.** An injected run hides instructions in an `AGENTS.md` or skill diff (HTML comment, invisible Unicode, line 380 of 400). A solo founder merges on a phone. Every later run obeys it [S-339, S-353]. | Context and skill changes: own PR, never mixed with code, never auto-merged, counted in the review budget. The service refuses hidden characters and comments in those files and shows the raw diff. |
| 2 | **Unreviewed things later runs trust.** The devcontainer image is built in a sandbox and cached by digest; the "generated" cache is written by skills (onboarding §7); a resume reads its own branch, CI logs and PR comments. All three break principle 4. | Cache images and generated context only from protected-branch commits, built by fixed tools. A run's own branch, CI output and review comments are untrusted input, stated as such. |
| 3 | **Auto-merge makes code memory.** At level 4 a merged comment, `devcontainer.json`, lockfile or CI workflow reaches all future runs and production with no human. | Auto-merge never touches paths agents or CI load (context, skills, environment, manifests, lockfiles, workflows). One fixed path list in the service. |
| 4 | **The service is the crown jewel and is missing from §2.** It holds the App key, model key, test credentials, Postgres and the root-equivalent runtime channel, and it parses hostile sandbox output (commits, files) and webhooks. At Solo it shares a host with every sandbox. | Add a second table, "if the service or host is compromised". Limits: the forge's branch protection, which the App cannot bypass, is the final merge gate; the service rebuilds commits from files and never runs git inside sandbox-written state; webhooks are signature-checked; dumps are encrypted. |
| 5 | **CI is outside the proxy.** Agent code runs in the client's CI with open egress, so the Rule of Two's "C is cut" is false there: a test posts the repo out. Client CI previews run agent code on a public URL; persistent self-hosted runners give a foothold in the client network. | Extend the identity CI check (level 3): factory branches get no secrets, a read-only token, no persistent runners, and previews only behind a protected environment. Name the residual: code can leave through CI unless the client restricts runner egress. |
| 6 | **We are an insider across every client.** One poisoned pack, service image or operator laptop reaches all silos; Line A gives us standing access to each VM. | One App and one model key per client. Packs and images pinned by digest; an update is a PR the client merges, after the same 7-day age. No fleet-wide push. Operator access to Line A is time-limited and written to the client's run log. |
| 7 | **The approved brief launders the injection.** Triage writes the brief from attacker text; accept is one click in a digest; the tracker item can be edited after accept. A Slack account is not a forge identity. | Brief: fixed fields, length caps, shown in full. Accept needs a forge-authenticated session. The run starts from the brief snapshot stored at accept; later edits are data. |
| 8 | **`egress: open` with a private repo** is all three of A, B, C. Mirrors that accept uploads are an exit [S-333]. | Invariant: `open` is refused for a run that mounts a private repo. Mirrors are GET-only. |
| 9 | **Model provider.** Outage: a fallback to another provider or tier silently breaks the pinned terms [S-358]. Leaked key: unbounded spend. | Fail closed: runs queue. A spend cap on each client's key at the provider. An agent's review never counts as a gate. |

## Cut or soften
- **Falco at Solo**: nobody reads the alerts. Use what exists: denied-egress counts from the proxy, shown in the digest. Answers open question 2.
- **SMT off**: moot under the silo.
- **Security lane**: add-on, not default [S-344].
- **"Auto-rebuilt hardened images"** names no owner. The health endpoint should report host and image patch age, and autonomous lanes should stop when it passes 14 days [S-343].

## Defaults per size
| | Solo (1–5) | Startup (5–30) | SMB (50–150) |
|---|---|---|---|
| Honest limit | One person is requester, reviewer and operator: no second pair of eyes | Two-person review on always-human paths | Code owners |
| Auto-merge | Off | Level 4 apps, fix 3 applied | The same |
| Context and skill PRs | Capped per week, in the review budget | The same | Owners per area |
| Host | Dedicated always-on KVM host, unattended patching; not the founder's laptop for autonomous lanes | Line A VM, we patch; access logged | Client's cluster and monitoring |
| Detection | Proxy denials in the digest; kill switch | Add Falco on Line A (we watch) | Client's SOC |
| CI | Hosted runners, fix 5 | The same | Runner egress restricted |
| Security lane | Off | Add-on | Add-on |
