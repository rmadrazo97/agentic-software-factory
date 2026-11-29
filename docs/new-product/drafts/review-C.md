# Review C (real world and safety) of new-product v0

> 2026-11-29 · Reviewer C · Verdict: the path is right and light; it misses the go-live gate and account ownership. Every fix below is a line in the brief, a pack default or a reordered gate. No new component.

## Blockers

| # | Scenario | Thinnest fix |
|---|---|---|
| 1 | **No go-live step.** The path ends in test mode and never says when live keys, the production auth instance or a paid database arrive. A founder shares the day-one URL; real users sign up on a development auth instance (shared OAuth credentials, "not secure" [S-384]) and a free database with no recovery [S-386] | Add step 7, **Go live**, a human gate: vendor checklists, founder enters live keys in the host's store, paid backup plan, one restore tested. Until then the skeleton carries a "not launched" banner, `noindex` and an access gate |
| 2 | **Accounts come after the deploy.** Step 4 needs platform, database, auth and error-tracking accounts, but §2 does not say whose or when. We use ours to keep moving; the client can never leave | Move §2 before step 3 as an **accounts gate**: client-owned organisations, client's card, we are invited members. No accounts, no scaffold; the run raises |
| 3 | **Region is permanent.** Sentry's region cannot change [S-385]; `fly launch` picks "the fastest region for you" [S-383]. An EU client lands in the US | One brief line, `data region`, set before any vendor init; the pack passes it explicitly and fixes Sentry `dataCollection` |
| 4 | **Skeleton read as product; scope creep.** A1 is sold as "fixed-scope" (01-vision); the founder brings a feature list and adds to it weekly | Reword A1: fixed time, variable scope. The brief says what the skeleton is not. A new item swaps with one in scope or joins "later". At appetite end, work stops; an extension is a new brief |
| 5 | **Regulated or mobile.** A health or finance founder gets ASVS L1 and vendors without the needed agreements; a mobile founder waits weeks for store accounts | Two yes/no lines in the brief. Yes → off the standard path, a person decides. v1 is web only |
| 6 | **Agent code deploys before any check.** Steps 3 to 5 merge to a deploying `main` before onboarding's CI checks (step 6) | The pack sets branch protection, a protected deploy environment and the four CI checks at scaffold; every merge is human until step 6 |
| 7 | **Handover and lock-in.** We leave; nobody knows the accounts, costs, rollback or how to move off the auth vendor | The readiness PR adds `HANDOVER.md`: accounts and owners, plan and monthly price per service, rollback and restore commands, one exit line per bought service (user export, `pg_dump`). Default deploy from a committed Dockerfile |
| 8 | **Cost surprises.** Previews per PR, recovery add-ons, auth priced per user, event quotas | Brief line: monthly run-cost ceiling. The readiness PR lists it against real plans; previews expire; vendor spend caps on |

## Should fix

- **Vague idea:** the intake has no "not ready" exit. If it cannot name one user and one first slice, the result is a question list, not a brief.
- **Off-list stack:** "one approved line" hides that no baseline skill or verify recipe exists. Off-list means no fixed time budget; scaffold by hand, then `core:onboard` as in §4.
- **Vendor skills** are fetched instructions: pin them in the pack lockfile [S-384]; never auto-update.
- **Auth.js** is now part of Better Auth [S-384]: check before a pack names it.
- Step 5 "backups with a tested restore" needs a paid plan [S-386]: a human approval, or a scheduled `pg_dump` until go-live.

## Defaults per client size

| | Solo founder | Startup | SMB |
|---|---|---|---|
| Stack | One default pack; no off-list | A listed pack; off-list at day rate | Their existing stack if listed |
| Accounts | Founder's own, created in one guided session | Company organisations | Company organisations, their SSO |
| Platform | Pack default | Pack default or theirs | Their cloud if one exists |
| Before go-live | Free tiers, `pg_dump` | Paid database from day one | Paid, with staging |
| Region | Asked once | Asked once | From their policy |
| Regulated, mobile | Declined | Person decides | Person decides, likely Line B |
| Handover | `HANDOVER.md` | Plus one walkthrough | Plus A4 Operate offer |
