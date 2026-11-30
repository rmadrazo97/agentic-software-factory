# Review A — Phase 2 draft v0 (correctness, alignment, real-world use)

> 2026-11-30 · Checked against the designs, decision log (Rounds 1–8) and `architecture/model.md`. Most rows match their sources: levels, size table, J5, J7, J8, J9, J10. Issues below.

## Issues

| # | Sev | Issue | Evidence | Fix |
|---|---|---|---|---|
| 1 | High | **Decision 47 is missing.** The owner's PoC runs unattended lanes on the owner's subscription. The Summary ("sandbox holds no credentials") and the Model providers row are untrue there | Decision 47; model-access "Personal mode"; cost line 63 | Add one actor note: owner is the only level-holder and requester, own machine, route `seat`, no dollar cap, ends at first client. Never a client |
| 2 | High | **The non-technical founder cannot walk any journey.** Buyer 2 (rescue, then Operate) is Solo: founder is the reviewer, auto-merge off, and level 1 fixes go through `session`, which needs a local agent | Vision §2; business M4, P10; security "Honest limit"; onboarding §4 | Add a rescue journey, or state the dead end and tie it to gap 4 |
| 3 | Medium | **J1 steps 4–5 are in the wrong journey.** The service opens the value pull request, and the sheet lives under `.factory/`; neither exists before J2 step 5. Finance (Propose) cannot merge an always-human path. Unmerged criteria block nothing | Value lines 17–22; model flow (h) 3; compliance 28 | Move both into J2 before step 6. Actor: a `.factory/**` code owner. Gate: "unmerged means cannot tell" |
| 4 | Medium | **J3 never installs a factory.** Step 2 lists product accounts only; step 4 needs host, GitHub App, model account and cap | J2 step 1; decision 18 (KVM host) | Add J2 step 1 as a J3 step before step 4 |
| 5 | Medium | **Readiness precondition missing** in J4, J6, J7, J9 step 6. `request` needs level 2; raises route under `request` | Onboarding §4; agent-requests Routing 1; model §4 state 4 | Add gate "app trigger allowed" to the first run step |
| 6 | Medium | **No unhappy paths.** At 100% of the cap nothing starts, and the fix is a human-merged line: a non-engineer requester has no stated handoff. Also absent: `limit` failure, parked questions, full `maxOpenPRs`, rollback, requester losing their level | Cost 51–53; model §4 terminal outcomes; identity 8 | One "when it stops" table: cause, who is told, who unblocks |
| 7 | Medium | **J8 reads as universal.** The security pack is off at Solo and an add-on at Startup (48 hours log-only). A Propose-level security contact never sees private raises | Security defaults; agent-requests "Security privacy" | Add a "Security pack" row to §3; say the client lists the contact at Ship or relies on the page |
| 8 | Low | `--agent` list omits `gemini` | Model-access 49 | Add it |
| 9 | Low | J1 omits the rescue price ($5,000) and the K1 gate (counsel and broker before the first paid install); the operator row omits that we may pull the kill switch | P11, K1; operator model "Urgent stop" | Add three phrases |

## Proposed answers for "Gaps"

1. **Startup digest cadence.** No decision exists. Lightest option: weekly, as Solo. Decision 5, security and telemetry already assume a weekly digest; pages cover urgency. Record it in agent-requests, not here.
2. **Finance and security as actors.** Overstated. F-005 names finance and support at Propose; compliance names the security contact; shadowing names the DPO. Record "not needed: no new role".
3. **External agent visibility.** Fail closed: Propose, text is data, `ask` gives nothing (identity 66; context 42). Record "sees only the result of its own `request`"; status stays in the client's tracker.
4. **Our level on app code.** Partly decided: we are invited members (new-product step 2), and the built-in default makes repository writers Build. So Build at most; Ship only by a client-merged Policy naming our team, on the delegated-merge pattern. Still open: operator model's intake unit ("changes we review") assumes we review, which issue 2 depends on. Phase 3 must decide.
