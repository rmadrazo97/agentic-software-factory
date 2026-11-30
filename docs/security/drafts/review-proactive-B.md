# Review B (thinness): proactive defence v0

> 2026-11-30, of [proactive-v0](proactive-v0.md). Verdict: the idea fits, but the draft adds more than it counts. With the fixes below it needs no service change except one page.

## Issues

**1. Blocker: surface is under-counted (value 1 fails).** The summary lists a clause, a page and a digest line. Not counted: a service mount of a CI artifact (check 1), a service rule that knows a pack's path (`script-monitor/`), a pack policy, a defaults row, a compliance sheet line, and edits to six closed designs. Fix: apply 2 to 5, then recount.

**2. Blocker: an `alert` run cannot open a pull request today.** Event triggers "start from fixed event fields, not items" (signals, acceptance gate), and "a run with no work item publishes nothing" (signals 3; `publish.refused`). Check 2 names only the agents decision. Fix, with no reopening: the run's only output is `raise`, which already accepts an alert event ID as evidence (agent requests; decision 26). *Unclear* and *malicious* are both one private raise; the quarantine pull request is the accepted item's normal fix. Cost: one accept click before the quarantine exists.

**3. Major: the sensor, not a model, should open the baseline pull request.** The workflow already opens tracker issues itself. Let it also push the fetched copy and keep one baseline pull request open. The diff is the evidence, the run reads it as an ordinary mounted repo file, and *benign* means "no raise". This removes check 1, the mounted-artifact half of the Rule of Two bullet, and the model's hand on the baseline.

**4. Major: put inventory and baseline under `.github/script-monitor/`.** `.github/**` is a built-in always-human path, and code health set the precedent (`.github/code-health/`, "no new path rule" in the spec). This removes the pack policy, check 3 and the factory-as-code pointer.

**5. Major: the invariant 3 clause becomes a restatement.** After 2 to 4, the baseline is always-human and the quarantine is an agent-raised fix, which "never auto-merges" (signals 1). Cut it. Spec delta: none.

**6. Major: the page puts a pack path in the service and reopens telemetry's "three service pages" decision.** Urgency is a real gap [S-512], so thin vs safe allows one page, but make it generic: "a private raise from an `alert`-lane run pages operator chat". Record it as a telemetry decision row, not a pointer.

**7. Minor: restated pointers, cut.**
- Memory append: `context/**` is already never-auto-merge and learnings already move by pull request (onboarding §7); "no agent notes" is invariant 1. The lesson file is skill content.
- Model-access: invariant 1 there already says no lane runs on `seat`.
- Runtime: "one always-on host for autonomous lanes" is already there.
- Signals: fixed event fields are already there.

**8. Minor: configuration, not design.** Ten minutes, six per hour and the inventory columns are inputs of the workflow template. The README needs one sentence: client CI hashes, no model, client-owned.

**9. Minor: one defaults row.** Rename "Security lane" to "Security pack"; do not add "Script monitor". "Solo: off; the audit only" contradicts itself: the audit is the pack's skill. Say "Solo: one audit at onboarding".

**10. Minor: built before a named client.** The pack is "built when a client with a web app asks". The compliance line (PCI) and the digest line should wait in the pack's notes until then.

**11. Minor:** `research/sources/README.md` lists S-514 to S-516 as never assigned; the records exist.

## What remains (the whole amendment)
- **Supply chain:** the browser-scripts bullet, two sentences.
- **Detection and response:** "Security pack" replaces "Security lane": sensor in client CI under `.github/script-monitor/`; an `alert` lane whose skill raises privately or stays silent.
- **Telemetry:** one page.
- **Defaults:** one renamed row.

## Invariants
| Draft item | New or restated |
|---|---|
| Alert payload is data | Restated: security 2, signals |
| Baseline moves only by human merge | Restated once under `.github/**` |
| `alert` pull requests never auto-merge | Restated: signals 1 |
| No agent notes | Restated: security 1 |
| Page on a private `alert` raise | New, one |

## Spec delta
None. No field, kind, event, policy or mount.
