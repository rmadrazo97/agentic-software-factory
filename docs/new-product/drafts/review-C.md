# Review C (real world and safety) of new-product v0

> 2026-11-29 · Verdict: the path is right and light, but it has no go-live gate and no account owner. Each fix is a brief line, a pack default or a moved gate; no new component.

## Blockers

| # | Scenario | Thinnest fix |
|---|---|---|
| 1 | **No go-live step.** The path ends in test mode. The founder shares the day-one URL; real users sign up on a development auth instance ("not secure" [S-384]) and a free database with no recovery [S-386] | Add step 7, **Go live**, a human gate: vendor checklists, founder enters live keys in the host's store, paid backups, one restore tested. Until then: "not launched" banner, `noindex`, access gate |
| 2 | **Accounts come after the deploy.** Step 4 needs platform, database, auth and error-tracking accounts; §2 says neither whose nor when. We use ours and the client can never leave | Move §2 before step 3 as an **accounts gate**: client-owned organisations, client's card, we are invited members. Without them the run raises |
| 3 | **Region is permanent.** Sentry's cannot change [S-385]; `fly launch` picks "the fastest region for you" [S-383]. An EU client lands in the US | Brief line `data region`, set before any vendor init; the pack passes it explicitly and sets Sentry `dataCollection` |
| 4 | **Skeleton read as product; scope creep.** A1 is sold "fixed-scope"; the founder brings a feature list and adds weekly | Reword A1: fixed time, variable scope. The brief says what the skeleton is not. A new item swaps with one in scope or joins "later"; at budget end work stops |
| 5 | **Regulated or mobile.** A health or finance founder gets ASVS L1 and vendors without the needed agreements; store accounts take weeks | Two yes/no brief lines. Yes → off the standard path, a person decides. v1 is web only |
| 6 | **Agent code deploys before any check.** Steps 3 to 5 merge to a deploying `main` before onboarding's CI checks (step 6) | The pack sets branch protection, a protected deploy environment and the four CI checks at scaffold; merges are human until step 6 |
| 7 | **Handover and lock-in.** We leave; nobody knows the accounts, rollback or how to leave the auth vendor | The readiness PR adds `HANDOVER.md`: accounts and owners, rollback and restore commands, one exit line per bought service (user export, `pg_dump`). Deploy from a committed Dockerfile by default |
| 8 | **Cost surprises.** Previews per PR, recovery add-ons, auth priced per user, event quotas | Brief line: monthly run-cost ceiling; the readiness PR lists real plans and prices against it; previews expire; vendor spend caps on |

## Should fix

- **Vague idea:** if intake cannot name one user and one first slice, it returns questions, not a brief.
- **Off-list stack:** no baseline skill or verify recipe exists, so no fixed time budget; scaffold by hand, then `core:onboard` as in §4.
- **Vendor skills** are fetched instructions: pin them in the pack lockfile [S-384].
- **Auth.js** is now part of Better Auth [S-384]: check before a pack names it.
- Step 5's tested restore needs a paid plan [S-386]: approve it, or schedule `pg_dump` until go-live.

## Defaults per client size

| | Solo founder | Startup | SMB |
|---|---|---|---|
| Stack | Default pack only | Listed pack; off-list at day rate | Their stack if listed |
| Accounts | Founder's own, one guided session | Company organisations | The same, with SSO |
| Platform | Pack default | Pack default or theirs | Their cloud if any |
| Before go-live | Free tiers, `pg_dump` | Paid database | Paid, with staging |
| Region | Asked once | Asked once | Their policy |
| Regulated, mobile | Declined | Person decides | Person decides |
| Handover | `HANDOVER.md` | Plus a walkthrough | Plus A4 Operate offer |
