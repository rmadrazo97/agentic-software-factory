# Review C: real world and safety, agents draft v0

> 2026-11-29 · Verdict: **change before accepting**. Seven blockers, each with a thin fix. Values failed as drafted: 5, 8, 9.

## Blockers

| # | Scenario | Thinnest fix |
|---|---|---|
| 1 | **Replay re-triggers side effects.** The draft PR carries the work-item key: the tracker moves the item, code owners are pinged, previews build, and a person can merge it, so the deploy step comments "released". | Replay PRs carry no key and request no reviewer; the service sets a permanently failing required status on `factory/replay/**`. |
| 2 | **Replay leaks data.** A candidate on another provider sends private code and old briefs to terms nobody accepted. Copied briefs restart the 30-day expiry; cancelled or deleted items return. | `replay` refuses a runner outside the model map (invariant 6). Replay rows expire with the original; cancelled items are not replayable. |
| 3 | **The score promotes a worse runner.** The set is merged items only, so the incumbent passed all by construction and the rule reduces to "cheaper wins". "Checks green" includes tests the candidate wrote. Zero regressions in 10 still allows roughly a 25% true rate. | Include the incumbent's failed and abandoned items; print sample size and that bound in the table. **Probation:** the first N live items after promotion take the human-merge tier. |
| 4 | **Replay cost is invisible.** 10 to 30 full runs plus client CI minutes per upgrade, hidden under `pilot`, "never enters the digest", uncapped. | One deployment cap per replay set; replays queue behind live work; one digest line for replay spend. |
| 5 | **Short-notice deprecation stops the factory.** Pin plus no fallback queues every lane, security updates included, while the founder is away. A digest line is not an alert. | Warn at 30 days, page at 7. The bot opens the `next` PR and starts the five-item replay itself; a person only merges. Say plainly: past the date, runs queue. |
| 6 | **A harness update phones home or ignores our config.** Version tags are mutable; new calls to an allowed host pass the proxy. | Pin the harness by digest (as invariant 7), auto-update off. The score lists new denied hosts against the incumbent; a pilot never adds `allowHosts`. |
| 7 | **Reviewer fails open.** Day one it shares the implementer's model and harness, and the diff can inject it. The draft does not say what happens when the review run fails or queues. | A missing, failed or limit-stopped review raises to the human tier. State that same-runner review is advisory. |

## Non-blocking
- **One provider or local model:** tiers may share a model; pin local weights by digest; with no price, score tokens and time.
- **Outage:** queued event and schedule runs need expiry and dedupe, or recovery brings a stale burst.
- **Role cards:** make 40 lines a lint in pack CI, counting `extends` lists; `AGENTS.md` is where bloat will move.

## Defaults per size

| | Solo | Startup | SMB |
|---|---|---|---|
| Replay set | 5, bot-started; fewer means keep the pin | 15 | 30 across apps |
| Probation | 5 items | 10 | 10 per lane |
| Upgrade work | One PR, one table, monthly | Two people | Change calendar |
| Replay cap | One day's run budget | One week's | Per lane |
| Providers | One | One, two tiers | A second only with the compliance sheet |
