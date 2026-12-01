# Review A: agentic defence (safety)

Scope: [Agentic defence](../../security/README.md#agentic-defence) and [plan-v0.8-security](../plan-v0.8-security.md), against decisions 49, 50, 59, 62, 68, 72, 74, 75.

**Verdict: ready with fixes.** Decision 74 is covered; fixed fields, no credential and people-merge hold. Each fix is small.

## Issues

**1. Blocker: a token holder can fill the private raise cap.** Nothing checks that `rule` names a real rule (Log watch, Flow 2; the plan's "rule missing from the file" golden). With the key `log:<app>:<rule>`, every new rule ID makes a new private raise. These never expire, count against `maxOpenRaised` (agent requests, Flood control), and, with run-log evidence, count as checked and take "Needs you" slots. A leaked token can block all security raises, the script monitor's included. *Fix:* at the hook, reject a `rule` missing from `rules.yaml` at the protected commit, and cap `perHour` per source and rule.

**2. Major: spend is bounded only by the provider's limit.** Six an hour is 144 alert runs a day per source. Decision 59 never stops work, so a leaked token can exhaust the provider's limit, and that halts all work. *Fix:* a daily cap per source (24 *(ours)*). Beyond it, alerts are counted and not run.

**3. Major: the attacker controls `link`.** `linkHosts` checks only the host. A shared host such as `app.datadoghq.com` also serves the attacker's own organisation and its redirects. Queries carry PII; the link is stored, paged, unfurled. *Fix:* drop `link` from the payload. Each rule in `rules.yaml` names its dashboard URL, merged by a person, and the page links to that. This removes a field kind.

**4. Major: pages leak private items to us.** Every page goes to both destinations, ours and the client's (plan v0.8 inv-83; exit check 10). Suspected-attack and `security.fix` pages would reach us, against the rule that only Ship-level members see private items (agent requests, Security privacy) and against decision 62. *Fix:* our destination gets a content-free count. Unfurling is off.

**5. Major: the cooldown exception trusts the newest release, which is exactly what an account takeover produces.** A non-technical reviewer (decision 49) cannot judge a lockfile line. When advisories merge into one item, including community-submitted OSV sources, the exception covers the union of their fixed versions. *Fix:* except one version: the lowest fixed version above the current one, named by a reviewed source (GHSA reviewed, or the forge alert). Check OSV for a `MAL-` record on that exact version first, and show its publish time in the pull request.

**6. Major: "used the exception" is not reliable.** An injected agent can override the sandbox's package config (Supply chain). Lockfiles auto-merge on `security-update` runs (decisions 68 and 75). A fast-lane run could pull in another package's fresh release and still auto-merge. *Fix:* set `cooldown-exception` whenever the service wrote an exception. Owner call: should every watch-opened pull request in v0.8 carry it?

**7. Major: nothing limits the fast lane's volume.** Watch items are opened by the service, outside the raise caps (decision 50). Each starts an `sre` run with no accept, and every severity jumps ahead of accepted work. One monorepo advisory batch can starve the queue. *Fix:* the fast lane takes only `critical`, `high` and `MAL-` items. Runs the watch starts are capped per app and day (3 *(ours)*). The rest queue normally and appear in the digest.

**8. Major: a `MAL-` item installs the malware.** The `sre` run installs the lockfile and runs tests with the proxy's test credentials. *Fix:* until the fix merges, every run of the app has that exact version denied in its config. The item is private, and its page says "possible compromise: rotate CI secrets".

**9. Minor: the full SBOM goes to OSV by default**, internal package names included (Watch, Egress; call 3). *Fix:* query public-registry packages only, and name OSV in the compliance sheet and `dataBoundaries`.

**10. Minor: the public ingress is not specified.** v0.8 has no public listener (§3.1), but SaaS monitoring tools need one. *Fix:* exact paths, POST only, a body-size cap, and the token checked before parsing. Bad tokens become one `tamper.signal` per source and hour. State how long the replay ledger keeps entries. Add token rotation to `SETUP.md`.

**11. Minor: hostile strings.** The name pattern admits text such as `ignore-previous-instructions`. Lockfile paths reach the digest unchecked, and rows that fail the shape check go uncounted (inv-88). *Fix:* count rejected rows under "not watched", shape-check paths, and quote names as data in the brief.

**12. Minor: alert-run egress.** An alert run needs only the model. *Fix:* model-only egress, never `allowHosts`.

**13. Minor: scope.** The plan ships three tool examples and spikes LW-1 on all three, but the owner asked for something simple. *Fix:* ship and spike only the pilot's tool. With fix 3, log watch is fixed fields, a token and `rules.yaml`.
