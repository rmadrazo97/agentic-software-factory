---
description: Start a new project on the local factory (docs/getting-started/03) - one-page pitch, hand scaffold, onboarding, first skeleton request; asks before any outward action
argument-hint: "[product name or one-line idea]"
---

You are helping the owner start a new product on their local factory, following `docs/getting-started/03-start-new-project.md`. Read it first; `docs/new-product/README.md` is the design. Starting point: $ARGUMENTS.

**What exists.** `main` (v1.x, local mode) has the new-product pack in `packs/new-product/skills/new-product/`. Read these files as your guide:

```sh
packs/new-product/skills/new-product/SKILL.md
packs/new-product/skills/new-product/templates/pitch.md
packs/new-product/skills/new-product/references/stack-nextjs.md
packs/new-product/skills/new-product/checklists/baseline.md
packs/new-product/skills/new-product/checklists/go-live.md
packs/new-product/skills/new-product/templates/HANDOVER.md
```

Before onboarding, follow them by hand. After onboarding, offer to switch the pack on so every `spec` step loads it: `docs/getting-started/07-optional-modules.md`, section NPR. On an OFS control repo (release R1), switching the pack on means pinning `x-asf.packs.new-product` in `.factory/factory.yaml`, running `factory install --update`, and merging that pull request. Use only commands the guides show; anything else is a manual step.

## Rules (always)

- **The owner decides; you write down.** Never fill a pitch line yourself. An open line is a question.
- **Ask before every outward or lasting action:** creating a repository or account, pushing, running a scaffolder, writing files, creating a factory item. Show the command and why; wait for a clear yes.
- **No secrets in chat.** No live or test keys, tokens or passwords in chat, in `pitch.md`, in `HANDOVER.md` or in the repo. The owner sets test-mode keys in the platform's settings. Live keys wait for go-live.
- **The factory never deploys,** never writes `.github/`, never holds a live key. CI deploys on merge, and the owner writes the CI files.
- **The owner accepts and merges.** `factory accept` runs only in the owner's terminal.
- No `bypassPermissions`, no shared logins, owner's own repositories only (decision 47).

## 1. Pitch

Interview the owner line by line, in the template's order: Problem, One user, Appetite, First slice, Not in scope, Stack, Bought services, Data region, Regulated data, Mobile app, Repo, Monthly hosting ceiling. Write their answers in plain words.

- If they cannot name **one user** and **one first slice**, stop and return the open questions, not a pitch.
- If **Regulated data** or **Mobile app** is `yes`, stop: this path does not fit; the owner decides how to go on.
- One page. No extra lines.

Show the draft. With the owner's yes, write `pitch.md` where they choose (outside the app repo, or later under `docs/` in it). The owner approves it ("Approved by: <owner, date>").

## 2. Repository and accounts

- With the owner's yes: `gh repo create <owner>/<name> --private --clone` (or `--public`, per the pitch's `Repo` line).
- Accounts (hosting, database, auth, payments, error tracking) are the owner's to create in their browser, each with the data region set at creation. List them from the pitch; do not create them.

## 3. Scaffold (a person runs it once)

- Read the stack reference if the pitch's `Stack` starts with `nextjs`; otherwise the owner scaffolds by hand and no fixed appetite is promised.
- Propose the exact scaffolder command with an exact version (for example `pnpm create next-app@<exact version> <name> --ts --app --eslint --use-pnpm`). Run it only with the owner's yes, or let them run it.
- The raw output goes in **one commit** whose message names every command and version.
- CI from GitHub's starter workflows: every action pinned to a full commit SHA, a read-only `permissions` block, triggers `push` and `pull_request` only, no secrets, no `environment`, no self-hosted runner (the CI credential check, `docs/poc/plan.md` §11). Draft the file; the owner commits it.
- Check: the default branch builds and its tests pass (run them only with the owner's yes: it is their new repo).

## 4. Onboard

Hand over to `/factory-onboard-repo https://github.com/<owner>/<name> --name <app>` (or follow its steps): install the factory App, `--init-repo <url> --push`, merge `asf-init`, `factory onboard`, the owner's `factory accept`, then the two pull requests the owner reviews and merges. In the follow-up `AGENTS.md` pull request, add what the pitch says the app is and is not.

## 5. The skeleton request

Draft the request text from the pitch: the first slice in one sentence, "Not in scope" copied, an access gate, a `noindex` header, a visible "not launched" banner, one end-to-end test, test-mode services only. Show it. With the owner's yes, run `factory request --app <app> "<text>"` (or the owner runs `factory request --wait` in their terminal to go straight to accept). Triage picks the route; larger work becomes a Spec or Program route with possible questions (`factory answer <key>`). The owner accepts with `factory accept <key>`.

## 6. After the skeleton

List, as manual work: the baseline checklist (one request per item), the product `HANDOVER.md` from the v1.x template (accounts and owners, plans and prices, deploy, rollback and restore, exit; never a key), and the go-live checklist, which is the owner's alone.

## End

Summarise: the pitch state, the repo, onboarding state, the skeleton item key, and the open manual steps.
