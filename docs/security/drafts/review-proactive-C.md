# Review C: proactive defence, red team and real world

> Of [proactive-v0](proactive-v0.md), 2026-11-30. Values: test 5 fails as written (1, 2, 4); test 8 is weak (4). No fix adds a component, kind or field.

## Blockers
| # | Scenario | Thinnest fix |
|---|---|---|
| 1 | **The baseline is guarded by lane, not path.** An injected `backlog` run adds the attacker's hash or an inventory line to `script-monitor/` inside a feature pull request; at level 4 it can auto-merge, and the sensor then trusts it. The guard is a pack policy whose field is still "assumed" (check 3). | Reword the invariant-3 clause: "pull requests touching `script-monitor/**`, from any lane, and all `alert`-lane pull requests, never auto-merge." The sensor reads the baseline from the protected branch only. |
| 2 | **Floods, by accident or design.** Until a person merges the baseline, the hash differs on every 10-minute fetch. Tag managers and A/B snippets differ on *every* fetch. Result: six runs an hour for ever, started even past the 80% budget line (cost). The seventh alert, the real one, is dropped silently; so is any alert after a leaked sensor secret fills the cap. | Sensor alerts once per (script, new hash): it skips when an open issue or pull request already names that hash. Cap per script; over the cap the workflow opens an issue, no model. Install starts with 48 hours log-only; scripts that change on every fetch are marked "not hash-monitored" by a person and listed in the digest. |
| 3 | **Quarantine breaks checkout.** A vendor ships an obfuscated update to the payment or 3DS script; verdict malicious; a paged founder merges from a phone at 03:00; sales stop. | Inventory `reason` states what breaks if removed. For such scripts the outcome is page plus `raise`, not a removal pull request. Every quarantine pull request states the user-visible effect and the revert. |
| 4 | **"Benign" lulls [S-515].** One rolling pull request, titled benign by a model, holding ten minified diffs nobody can read; one merge blesses all, with no deadline while the script stays live. An attacker times the change after a real release and adds a reassuring comment. | Title "unverified script change"; the model's reasons shown as claims. One commit per script, the script's owner requested as reviewer. Past 7 days (ours) the workflow opens an issue. |

## Major
5. **The attacker controls what the sensor sees.** Serving the clean file to CI address ranges and `curl` defeats it; scripts loaded by scripts are never inventoried. Only a restrictive `script-src` blocked the payload [S-512]. Fix: say the CSP is the control and the monitor the backstop. For card-taking apps default to the client's own browser-based monitor posting to `alert`, and cut "tamper alerts (11.6.1)" from the sheet: the requirement is content "as received by the consumer browser" [S-514].
6. **The sensor is a dependency holding two secrets and parsing hostile bytes.** Fix, in the template: no third-party actions; `permissions` minimal; hosted runners only (the inventory is otherwise a fetch list inside the client's network); size and time limits; output file names from the inventory, never the response. A failed fetch is an issue, not silence. A dead or disabled schedule is silent today: state it as a residual, or show "sensor last ran" in the digest. Cost: 144 runs a day is roughly 4,300 billed minutes a month on a private repo; make the interval inventory configuration.
7. **No CSP.** An enforcing CSP pull request breaks inline scripts; headers often live in the CDN console, outside git. Fix: propose `Content-Security-Policy-Report-Only` first; where headers are not in the repo, a `raise` with the header text. The baseline records "no CSP" explicitly, and the digest repeats it.
8. **Pages.** One page per script while its pull request is open; fixed fields only, no model text. No acknowledgement exists: say so.

## Minor
9. The sources index lists S-514 to S-516 as "never assigned".
10. Summary should say plainly: visitors stay exposed until a person merges and the deploy finishes.

## Defaults per size
| | Solo | Startup | SMB |
|---|---|---|---|
| Structural | SRI on static files; CSP report-only | The same; enforce after clean reports | Client's CSP owner |
| Monitor | Off; a card-taking app uses a hosted monitor | Add-on, hourly, after log-only | Client's browser-based monitor to `alert` |
| Critical scripts | — | Page and `raise` | The same |
| Honest limit | One sleeping responder | Nobody acknowledges at night | `curl` is not a browser |
