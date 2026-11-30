# Amendment draft v0: proactive defence (browser scripts)

> Draft, 2026-11-30, for [security](../README.md). Source: Kyle Mistele, "Proactive Defense" [S-510]; evidence S-511 to S-516. Nothing here is applied yet.

## Summary
A vendor's browser script can turn hostile without any change to the client's code: Optimizely's CDN served skimmers to 178 organisations for about 17 hours [S-512]. A fixed job in the client's CI hashes each third-party script against a known-safe copy in the client's repo. Only a change wakes an agent, which sorts it three ways; a person merges every fix. Unlike the post, a model's "benign" never updates the known-safe copy, and the agent keeps no notes. New surface: no component, kind, field or event; one never-auto-merge clause, one page, one digest line. An add-on pack, built when a client with a web app asks.

## Changes to `docs/security/README.md`

**1. Rule of Two**, new bullet:
- An `alert` payload and the script it points to are attacker-written text (A). The run gets fixed fields (script name, old and new hash, sensor run ID) and the changed file, mounted read-only as data. Script hosts never enter `allowHosts`, so C stays the run's branch and pull request.

**2. Supply chain**, new bullet:
- **Browser scripts.** Scripts the client's pages load by URL sit outside every lockfile and cooldown [S-512]. Static files get `integrity`; `Integrity-Policy-Report-Only` reports unpinned loads [S-513]. Limits: a script the vendor reconfigures cannot be pinned, and SRI fails silently for the site owner [S-514]. Those are monitored, below. The pack proposes both, and a narrow CSP, by human-merged pull request.

**3. Detection and response**, replace the "Security lane" bullet:
- **Security pack:** an add-on, not a default. A `schedule` lane whose skill raises private requests [S-355], and the script monitor below.
- **Sensor.** A workflow template a person copies into the client's `.github/**`. Every 10 minutes (ours) it fetches each inventoried script and security header and hashes it against the baseline, executing nothing. Inventory (URL, owner, reason) and baseline sit in `script-monitor/` in the app repo. On a change it posts the fixed fields to the `alert` trigger, at most six times an hour. A new or removed script, a changed security header, or no answer from the factory also opens a tracker issue for the owner from the workflow itself: no model involved.
- **Triage**, one skill, three outcomes:
  - *Benign:* the run updates the one open baseline pull request, with the diff. Closed and counted, never deleted: analysts missed 46% of wrong benign verdicts [S-515].
  - *Unclear:* one private `raise` to the script's owner (agent requests).
  - *Malicious:* a quarantine pull request that removes or disables the tag. A person merges it.
- **Counted from actions, not verdicts:** in a week with alerts, one digest line: alerts, raised, quarantined, the rest benign, and the baseline pull request's age.
- **Page.** When an `alert`-lane run opens a pull request touching files outside `script-monitor/`, the service pages operator chat, naming the code owners and the lane's requester, with hashes and links.
- **Residual:** a fooled "benign" waits for the baseline review; the sensor sees what `curl` sees, not a personalised page.

**4. Memory, caches and resume**, append to the first bullet: "Triage lessons too: a reviewer's correction becomes one line in `context/script-triage.md`, in that pull request [S-516]. No agent notes, no persistent machine [S-511]."

**5. Service invariants**, invariant 3, append: "Pull requests from `alert`-lane runs never auto-merge."

**6. Defaults per size**, new row "Script monitor": Solo: off; the one-time SRI and CSP audit only. Startup: add-on. SMB: add-on, or the client's own monitor posting to `alert`.

## Pointers elsewhere (one line each)
- **Factory-as-code:** the pack is one skill, its workflow template as a skill file, and one policy putting `script-monitor/**` at the reviewed tier.
- **Runtime:** `alert` lanes need the always-on host, never a laptop [S-510].
- **Model-access**, Personal mode bounds: "`alert` lanes are refused on route `seat`."
- **Telemetry**, Alerts: the fourth page, above.
- **Signals**, **context:** the fixed fields; the lesson file.
- **Compliance**, sheet: one line for apps taking card payments: "Script inventory (PCI DSS 6.4.3) and tamper alerts (11.6.1): pack installed, responder named. Supports the requirements; does not by itself meet them" [S-514].

## Values review
| # | Test | Answer |
|---|---|---|
| 1 | Surface counted | Yes: see summary |
| 2 | Own tool | Yes: forge, tracker, chat; no new door action |
| 3 | Swap by configuration | Yes: any monitor can post to `alert` |
| 4 | Borrowed | Yes: cron, `curl`, hashes, SRI, CSP |
| 5 | Holds if fooled | Yes: baseline moves by human merge; high-risk changes reach a person from CI |
| 6 | Finishes alone | Yes: runs never wait; nothing merges itself |
| 7 | Non-engineer | Yes: digest, page, browser merge |
| 8 | Evidence | Yes: hashes, diff and sensor run link |
| 9 | Client keeps it | Yes: sensor and baseline are theirs and alert without us |

## Checks before merge
1. **How the changed file reaches the run.** Assumed: the service mounts the sensor's CI artifact as it passes CI output on `ci-failure`. If not, that is one service change.
2. **Agents, "Maintenance events: brief items only in v1."** A pull request before any accept may conflict: reopen it, or route malicious through `raise`.
3. **Pack policy field** for the reviewed tier (`mergeTiers.*.paths` assumed).
