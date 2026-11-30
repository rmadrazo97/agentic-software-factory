# Starting a New Product

> Final design, 2026-11-29, from draft v0 and reviews A, B, C in `drafts/`. Research: Q29 (S-368 to S-387). Fits F-008, [onboarding](../onboarding/README.md), [factory-as-code](../factory-as-code/README.md), [identity](../identity/README.md), [security](../security/README.md), [runtime](../runtime/README.md) and the [decision log](../decisions/README.md).

## Summary
A new product is an ordinary app that starts empty. People decide and own things first: a one-page **pitch**, client-owned accounts, and a scaffold commit made with the framework's own scaffolder. Then `core:onboard` lists the app, and only then do runs work on it. The first two specs are a **walking skeleton** (the thinnest end-to-end slice, deployed by the client's CI behind an access gate) and a **baseline** (one checklist). **Go-live** is a human gate. New surface: one skill, `core:new-product`, holding the pitch questions, one stack reference and two checklists. No pack type, no schema field, no service code.

## Service vs skill
**The service enforces nothing new.** The existing rules already close the path:
- No run touches an app without a `Policy.apps` entry (onboarding §4).
- `.github/**` and `CODEOWNERS` are always-human; the App has no `workflows` permission, so it cannot push them at all (identity).
- Runs never receive a `production` credential. Deploy is the client's CI.
- `AGENTS.md`, Dockerfiles, skill folders and package-manager config never auto-merge ([security](../security/README.md) 3 holds the full list); auto-merge needs level 4.
- Run cost is bounded by `ceilings.maxBudgetUsd`, `maxTurns`, `timeoutMinutes` and `maxOpenPRs`.

**The `core:new-product` skill** holds the judgement: the pitch interview, the stack reference, the baseline and go-live checklists, and the `HANDOVER.md` template.

## The path
| Step | Who | What happens | Output | Human gate |
|---|---|---|---|---|
| **1. Pitch** | Skill + owner | F-008 Program interview with fixed extra lines (below). It reads no code, so it needs no app. If it cannot name one user and one first slice, it returns questions, not a pitch [S-368, S-370, S-373] | `pitch.md` | Owner approves |
| **2. Accounts** | Person | Client-owned organisations on the client's card for forge, platform, database, auth, payments and error tracking; we are invited members. Data region is set explicitly at creation [S-383, S-385]. Branch protection and a protected deploy environment are switched on | Accounts, empty repo | Accounts exist, or work stops |
| **3. Scaffold** | Person | Runs the official scaffolder and the platform's own config generator (it needs the account), and pushes the raw output as one commit that names the commands. Adds CI and Dependabot from starter workflows, re-pinned to commit SHAs [S-377, S-379, S-382, S-383] | Repo with CI | The push itself |
| **4. Onboard** | `core:onboard` | The normal skill; the history step is skipped. It drafts `AGENTS.md` and `verify-<app>` and proposes one root `CODEOWNERS` line | `Policy.apps` entry, level 2 | Merge onboarding PRs |
| **5. Skeleton** | Runs | Spec 1 of the Program split: one slice through every main part, bought auth and payments in **test mode**, one end-to-end test, behind an access gate with `noindex` and a "not launched" banner [S-369, S-384] | Live test-mode URL | Merge; CI deploys |
| **6. Baseline** | Runs | Spec 2 cites the baseline checklist. Evidence per item sits in its pull requests. Re-running `core:onboard` step 4 then proposes level 3; level 4 once the end-to-end test is a required check | Checklist met, `HANDOVER.md` | Merge; merge the level change |
| **7. Go live** | Person | The go-live checklist (below) | Launched product | Founder signs off |

**Who scaffolds.** Step 3 needs a toolchain, once. An engineer at the client does it; for a founder without one, one of us does it in the guided session of step 2, pushing to the client's repo as an invited member. From step 4 on nobody needs local setup (everyone builds vs safe: no run works before `Policy.apps` exists, and no run pushes workflows).

After step 4 the product is a normal app in the normal lanes. Scope then moves only by swap: a new item replaces one in scope or joins "later". When the appetite is spent, work stops and a person decides.

## Human gates
- **Pitch.** Approves the problem, the appetite and what the skeleton is **not**.
- **Screening.** Two yes/no pitch lines: regulated data (health, finance) and mobile app. A yes leaves the standard path and a person decides. v1 is web only.
- **Accounts, ownership and region**, chosen before any vendor init. Sentry's region cannot change later, and `fly launch` otherwise picks a region for you [S-385, S-383].
- **Workflow files.** A run that needs a change under `.github/**` attaches a patch; a person commits it. Same rule as factory-change proposals in [agent-requests](../agent-requests/README.md).
- **Deploy.** Only the client's CI, on merge to the protected branch, with its own OIDC or secret. The CI credential check (identity) passes before the deploy secret is set. No run deploys, runs a platform CLI with a token, or runs a restore.
- **Go live.** The founder completes the vendors' go-live checklists and enters live keys in the host's secret store [S-384]; sets domain and DNS; moves to a paid database plan and tests one restore to a new instance [S-386]; turns vendor spend caps on; merges the PR that removes the access gate. Runs check what they can: no keys in code, idempotent webhooks, pinned API versions.

## The pitch
One file in the app repo. It is called a pitch because F-008's "Brief" route is a different, smaller thing. Lines: problem, one user, **appetite** (a time budget), first slice, not in scope, stack, bought services, data region, regulated (y/n), mobile (y/n), repo public or private, monthly hosting ceiling. Appetite is a line of text, not a schema field.

## Stack
v1 ships **no stack packs**: one **replaceable reference file** in the skill, for **Next.js with TypeScript and Postgres**. The skill's instructions name no framework or platform; they follow the pitch's `stack` line and load the matching reference. Swapping the stack or the platform is one file and one pitch line: no service, manifest or Policy change (seams vs thin: one seam, one reference; [decision 29](../decisions/README.md)). Its scaffolder is the only one that writes agent files itself [S-379], and the app builders use the same family [S-380]. A second reference is added when a client needs it; it becomes a pack when two clients share it.
- The rule is boring, one monolith, a fast test command and an official scaffolder [S-374, S-375]. "Typed" is a preference: the evidence is one practitioner and a correlation [S-375, S-376].
- Default platform in the reference: Render, with a committed Dockerfile and `render.yaml`, expiring previews, and app and database in one account [S-383]. The client's own platform wins.
- Off-list stack: a person scaffolds by hand, then `core:onboard` as for any codebase. We promise no fixed appetite.
- Vendor knowledge: `AGENTS.md` links version-matched vendor docs. A vendor agent skill may be copied into the app repo at a pinned commit by a human-merged PR. No run executes a vendor installer (`stripe agent setup`, `npx skills`), and no vendor MCP server is registered in v1 [S-384].
- Test-mode keys are `test`-class credentials and vendor hosts are `allowHosts` entries, both set by a person in `Policy`.

## Artefacts
| File | Written by | Note |
|---|---|---|
| `pitch.md` | Skill; owner approves | Replaces draft's `brief.md` and `product.md` |
| `AGENTS.md` | `core:onboard`, once | Outside the framework's own block where one exists. No `tech.md` or `structure.md` |
| Specs 1 and 2 | F-008 spec skill | Skeleton, baseline |
| `HANDOVER.md` | Spec 2 | Accounts and owners; plans and prices against the hosting ceiling; rollback and restore commands (a rollback pauses auto-deploy on Render and Vercel [S-383]); one exit line per bought service (user export, `pg_dump`); the exit section of [delivery](../delivery/README.md) |

## Baseline checklist
A file in the skill, not a readiness gate. Items: SHA-pinned CI with a `permissions` block; Dependabot; error tracking with a test error and `dataCollection` set [S-385]; health check; JSON logs and OpenTelemetry export; scheduled `pg_dump` until go-live [S-386]; a dependency licence check ([compliance](../compliance/README.md)); a forked ASVS Level 1 list [S-381, S-387]. Bought auth covers most of the 28 auth, session, token and OAuth items among the 70 at Level 1, about 40%. The rest (headers, server-side authorisation, uploads) are checked in the app. ASVS excludes backups, so they are separate items. Secret scanning and CodeQL are free only on public repos [S-382].

## Apps started in app builders
An app from v0, Bolt, Lovable or Replit joins through Git and `core:onboard` like any existing codebase. Spec 2 then applies the same checklist, and accounts move to client-owned organisations before go-live [S-380].

## Defaults
| | Solo founder | Startup | SMB |
|---|---|---|---|
| Stack | The reference | The reference; off-list by agreement | Theirs |
| Accounts | Founder's own, one guided session | Company organisations | The same, with SSO |
| Platform | Render | Render or theirs | Their cloud |
| Before go-live | Free tiers, `pg_dump` | Paid database | Paid, with staging |
| Region | Asked once | Asked once | Their policy |
| Regulated or mobile | Off the standard path | A person decides | A person decides |
| Handover | `HANDOVER.md` | Plus a walkthrough | Plus a walkthrough |

## Decisions from review
| Issue | Reviewer | Decision | Why |
|---|---|---|---|
| Runs before the app is listed | A, B, C | Person scaffolds, then onboard, then runs | `Policy.apps` must exist; no second way to run |
| `.github/**`, CI, deploy workflows | A | A person pushes them; runs attach patches | Always-human; the App cannot push workflows |
| Deploy from a run | A | Client CI only; the person runs the platform generator | Runs hold no production credential |
| No go-live step | C | Step 7, a human gate; access gate until then | Real users on test instances; safety |
| Accounts, region | C | Step 2, before any init; client-owned | Region is permanent; the client can leave |
| Vendor skills and MCP | A, B, C | Doc links; pinned copy by human PR; no MCP, no installers | Lock is packs-only; MCP is service config |
| "Brief" vs F-008 | A | `pitch.md`; Program split; appetite is text | Brief is already a route |
| Readiness PR, `ship-baseline` | A, B | Cut; a checklist cited by spec 2; levels via onboarding | No second readiness gate |
| `product.md`, `tech.md`, `structure.md` | A, B | Cut | Duplicates of the pitch and `AGENTS.md` |
| Stack packs | B | None in v1; one reference file | Thinnest; promote on reuse |
| "Typed", "one Python" | A | Preference only | Sources do not support a rule |
| ASVS "mostly met" | A | 28 of 70, about 40% | Matches S-381 |
| "Hardened base images" | A | Removed | App images are the app's own |
| Regulated, mobile | C | Two pitch lines; off-path on yes | Wrong baseline is a safety gap |
| Skeleton read as product | C | "Is not" line, banner, swap rule | Thin; no new process |
| Handover, lock-in | C | `HANDOVER.md`; committed Dockerfile | One file closes it |
| Cost | C | Existing run ceilings; hosting ceiling as a pitch line | No new schema |
| Paid restore before launch | A, C | `pg_dump` until go-live; restore test at go-live | Free tiers have no recovery |
| Previews | A | The platform's own, expiring; the factory opens none | Decision 17 |
| Agent files per framework | A | Kept only where the scaffolder writes them | Rails writes none; Boost is a separate install |
| Bought email | A | Named in the pitch; no default | No source record |

## Owner question
One, a business one: [01-vision](../01-vision.md) sells A1 Build as "fixed-scope milestones". This design and its sources fix time and let scope vary [S-368, S-370]. Reword the offer?
