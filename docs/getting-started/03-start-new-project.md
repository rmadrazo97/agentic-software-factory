# 03. Start a new project

> **In short**
> - **You get:** a new, empty-ish repository scaffolded by you, onboarded, and ready for its first spec.
> - **The one command:** `/factory-new-project` in Claude Code (pitch, scaffold, onboard), or the same steps by hand from `packs/new-product/skills/new-product/`.
> - **Next:** [02](02-onboard-existing-repo.md) to onboard it, then [04](04-first-request.md) with the skeleton as the first request.

Design: [new product](../new-product/README.md).

## What exists today

| Part of the design | `main` (v1.x, local mode) |
|---|---|
| Pitch interview, `pitch.md` template | Yes: `packs/new-product/skills/new-product/SKILL.md`, `templates/pitch.md` |
| Stack reference (Next.js, Postgres, Render) | Yes: `references/stack-nextjs.md` |
| Baseline and go-live checklists | Yes: `checklists/baseline.md`, `checklists/go-live.md` |
| Product `HANDOVER.md` template (accounts, plans, deploy, rollback, exit) | Yes: `templates/HANDOVER.md` |
| Onboarding a new repo (`factory onboard`) | Yes, levels 1 to 4; drafts an exit-check `HANDOVER.md` in the control repo |
| Spec and Program routes, parked questions | Yes |
| The skill loaded into every `spec` step | Yes, once you pin the new-product pack ([guide 07, NPR](07-optional-modules.md#npr-new-product-pack)) |

So a new project is **a repo you scaffold yourself, then onboard**. The pitch, checklists and handover come from the new-product pack's text, all on `main` under `packs/new-product/skills/new-product/`. You can follow them by hand from the start. Once the project is onboarded, pin the pack so every `spec` step reads them too.

## A practical path today

### 1. Write a one-page pitch (by hand, or with `/factory-new-project`)

**Why.** It fixes the problem, one user, the time budget and what the first slice is **not**, before any code.

Copy the template's lines (`packs/new-product/skills/new-product/templates/pitch.md`) into `pitch.md` (keep it outside the app repo, or commit it under `docs/` later):

- Problem, One user, Appetite, First slice, Not in scope (at least one item)
- Stack, Bought services, Data region
- Regulated data (yes/no), Mobile app (yes/no), Repo (public/private), Monthly hosting ceiling

If you cannot name **one user** and **one first slice**, stop and answer those first. If regulated data or a mobile app is `yes`, this path does not fit: decide by hand how to go on.

**Success:** every line answered in plain words, and you approved it.

### 2. Create the repo and the accounts

**Why.** You own every account. The factory never creates accounts, holds deploy keys or deploys.

```sh
gh repo create <you>/<name> --private --clone
```

Create the accounts the pitch names (hosting, database, auth, payments, error tracking) yourself, with the data region set when you create each one. Keep live keys out of the repo; test-mode keys only, set by you in the platform's settings.

**Success:** the empty repo exists and you are admin.

### 3. Scaffold, by hand

**Why.** The framework's own scaffolder writes the starting code. A person runs it once.

1. Run the official scaffolder at an exact version. For the v1.x stack reference that is, for example, `pnpm create next-app@<exact version> <name> --ts --app --eslint --use-pnpm`.
2. Push the raw output as **one commit** whose message names every command and version you ran.
3. Add CI from GitHub's starter workflows. Pin every action to a full commit SHA. Give each workflow a read-only `permissions` block. Trigger on `push` and `pull_request` only; no secrets, no `environment`, no self-hosted runner. The CI credential check refuses anything else on in-scope workflows (`docs/poc/plan.md` §11).
4. Optional: add Dependabot for your package manager and for actions.

**Success:** the default branch builds and its tests pass on your machine and in CI.

### 4. Onboard it

**Why.** No run touches a repo until it is listed as an app in the control repo's `.factory/factory.yaml`, and that listing comes only from onboarding.

Follow [02. Onboard an existing repo](02-onboard-existing-repo.md) from step 2: install the factory App, `--init-repo <url> --push`, merge `asf-init`, `factory onboard <url> --name <app>`, `factory accept <key>`, then review and merge the two pull requests.

A fresh scaffold usually reaches level 2. In the `AGENTS.md` pull request, add what the pitch says the app is and is **not**.

**Success:** `factory config --refresh` lists the app with `request`.

### 5. The skeleton as the first request

**Why.** The first change is the thinnest slice through every main part, behind an access gate, so it can be deployed and seen without being launched.

```sh
cd ~/src/<name>
factory request --wait "Skeleton for the first slice in pitch.md: <the first slice, in one sentence>. Not in scope: <copy the pitch line>. Behind an access gate, noindex header, a visible 'not launched' banner, one end-to-end test."
```

Triage picks the route. Larger work becomes a **Spec** or **Program** route: the run first writes `specs/<key>/SPEC.md`, may ask up to five questions (`factory answer <key>`), and may ask you to accept changed criteria. See [04](04-first-request.md).

**Success:** a merged skeleton pull request whose first commit is the spec.

### 6. Baseline, handover and go-live (by hand today)

- Work through the v1.x `checklists/baseline.md` as later requests, one item per request.
- Write the product's `HANDOVER.md` from the v1.x template yourself: accounts and owners, plans and prices, deploy, rollback and restore, exit. No keys in it.
- Go-live is yours: live keys in the platform's secret store, domain, paid database plan with one tested restore, spend caps, and the pull request that removes the access gate.
- Runs never deploy, never touch `.github/`, and never hold a live key. Your CI deploys on merge.

## Gaps today

- No pitch interview or stack reference is loaded by the factory; you (or `/factory-new-project`) do it by hand.
- No way to choose the route of a request: triage picks it.
- On v0.5, onboarding does not draft `HANDOVER.md` (v0.8 drafts only the exit-check version).
