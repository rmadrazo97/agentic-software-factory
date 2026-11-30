# Review C: proactive defence, red team and real world

> Of [proactive-v0](proactive-v0.md), 2026-11-30. Values: test 5 fails as written (1, 2, 4). No fix adds a component, kind or field.

## Blockers
| # | Scenario | Thinnest fix |
|---|---|---|
| 1 | **The baseline is guarded by lane, not path.** An injected `backlog` run adds the attacker's hash to `script-monitor/` inside a feature pull request; at level 4 it can auto-merge. The only guard is a pack policy whose field is "assumed" (check 3). | Invariant 3: "pull requests touching `script-monitor/**`, from any lane, and all `alert`-lane pull requests, never auto-merge." The sensor reads the baseline from the protected branch. |
| 2 | **Floods.** Until a person merges the baseline, every 10-minute fetch differs; tag managers and A/B snippets differ on *every* fetch. Six runs an hour for ever, started even past the 80% budget line (cost). The seventh alert, the real one, is dropped silently; a leaked sensor secret fills the cap too. | Alert once per (script, new hash): skip when an open issue or pull request names that hash. Cap per script; overflow opens an issue from the workflow. Install runs 48 hours log-only; a person marks ever-changing scripts "not hash-monitored", listed in the digest. |
| 3 | **Quarantine breaks checkout.** A vendor obfuscates its payment or 3DS script; verdict malicious; a paged founder merges from a phone at 03:00; sales stop. | Inventory `reason` says what breaks if removed. For those scripts: page plus `raise`, no removal pull request. Every quarantine pull request states the visible effect and the revert. |
| 4 | **"Benign" lulls [S-515].** One rolling pull request, labelled benign by a model, with minified diffs nobody can read; one merge blesses all; no deadline while the script stays live. | Title "unverified script change"; model reasons shown as claims. One commit per script, its owner as reviewer. Past 7 days (ours) the workflow opens an issue. |

## Major
5. **The attacker chooses what the sensor sees.** Serving a clean file to CI address ranges defeats it; scripts loaded by scripts are never inventoried. Only a restrictive `script-src` blocked the payload [S-512]. Fix: name the CSP as the control, the monitor as backstop. Card-taking apps default to the client's browser-based monitor posting to `alert`; cut "tamper alerts (11.6.1)" from the sheet: that means content "as received by the consumer browser" [S-514].
6. **The sensor is a dependency holding two secrets and parsing hostile bytes.** Template rules: no third-party actions, minimal `permissions`, hosted runners only, size and time limits, file names from the inventory. A failed fetch opens an issue. A dead schedule is silent: state the residual. 144 runs a day is roughly 4,300 billed minutes a month; make the interval inventory configuration.
7. **No CSP.** An enforcing CSP breaks inline scripts; headers often live in a CDN console, outside git. Fix: `Content-Security-Policy-Report-Only` first; a `raise` with the header text where no file exists; the baseline records "no CSP" and the digest repeats it.
8. **Pages.** One per script while its pull request is open; fixed fields only. No acknowledgement exists: say so.

## Minor
9. The sources index lists S-514 to S-516 as "never assigned".
10. Summary: visitors stay exposed until a person merges and the deploy finishes.

## Defaults per size
| | Solo | Startup | SMB |
|---|---|---|---|
| Structural | SRI; CSP report-only | Enforce after clean reports | Client's CSP owner |
| Monitor | Off; card-taking apps use a hosted monitor | Add-on, hourly, after log-only | Client's browser monitor to `alert` |
| Critical scripts | — | Page and `raise` | The same |
| Honest limit | One sleeping responder | Nobody acknowledges at night | `curl` is not a browser |
