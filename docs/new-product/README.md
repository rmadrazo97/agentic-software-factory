# Starting a New Product — Design Draft v0

> Status: **draft for review** · 2026-11-29 · Research: Q29 (S-368 to S-387) · Builds on: F-008 (intent to spec), [onboarding](../onboarding/README.md), [factory-as-code](../factory-as-code/README.md) (packs), [identity](../identity/README.md), [runtime](../runtime/README.md), [security](../security/README.md)

## In one paragraph
A new product follows the same path as any work, with three extra pieces, all in skills and packs: a **one-page brief** with a fixed time budget, a **stack pack** that wraps the framework's own scaffolder, and a **walking skeleton** deployed on day one. The skeleton is the thinnest end-to-end slice, live with green CI and one end-to-end test, built on bought services for auth, payments and email [S-369, S-372, S-383, S-384]. A **readiness pull request** with evidence per item hands the app to `core:onboard`, and from then on it is a normal app in the normal lanes. No framework code and no new spec field.

## 1. The path
| Step | What happens | Output | Human gate |
|---|---|---|---|
| **1. Brief** | The intake skill's Program route (F-008) writes a one-page brief: problem, user, appetite (time budget), first slice, out of scope. A cut pass keeps only what a first user needs [S-368, S-370, S-373] | `brief.md`, `product.md` | Approve brief and appetite |
| **2. Stack** | Pick one of a few stack packs: boring, typed, one monolith [S-374, S-375, S-376]. A departure is one approved line in the brief | Stack choice | Approve if off-list |
| **3. Scaffold** | The pack runs the official scaffolder (`create-next-app`, `rails new`, `laravel new`) and keeps the framework's own agent files; it adds a factory block to `AGENTS.md`, `tech.md`, `structure.md` and one verify recipe (e.g. `bin/ci`) [S-377, S-378, S-379, S-371] | Repo with CI | — |
| **4. Skeleton** | Thinnest slice through every main part, deployed with the platform's own generator; bought auth, payments and email in **test mode** via the vendors' agent skills [S-369, S-383, S-384] | Live URL, one e2e test | — |
| **5. Baseline** | The pack's `ship-baseline` skill adds: pinned CI, Dependabot, error tracking with a test error, health check, JSON logs, backups with a tested restore, ASVS Level 1 checklist [S-381, S-382, S-385, S-386, S-387] | Readiness PR with evidence per item | Merge the PR |
| **6. Onboard** | `core:onboard` runs (history step skipped); the app gets a readiness level and `Policy.apps` entry | Onboarding PRs | Merge |

After step 6 the product evolves through normal lanes and specs (F-008).

## 2. Human-only decisions
Domain, accounts, billing, live keys, data region and plan level stay with a person [S-384, S-385]. Runs never hold live keys (identity: no production credentials); deploys run in the client's CI with its own OIDC.

## 3. Stack packs
A stack pack is: the scaffolder command, an `AGENTS.md` block outside the framework's markers, `tech.md` and `structure.md` templates, one verify recipe, a `ship-baseline` skill, and a default platform. Version-matched framework docs stay referenced from `AGENTS.md`; skills only for multi-step workflows [S-379]. v1 ships a small set (see questions).

## 4. Apps started elsewhere
Apps from v0, Bolt, Lovable or Replit join through git and `core:onboard`, like any existing codebase; the baseline skill then fills the gaps [S-380].

## 5. Fits
- Security: hardened base images, pinned actions, ASVS L1 mostly met by bought auth [S-381].
- Telemetry: the skeleton emits OpenTelemetry; error tracking can receive it [S-385].
- Runtime: the app boots in the sandbox from its Compose or devcontainer file.

## 6. Spec delta
None: one intake route already exists (Program), packs and skills carry the rest.

## 7. Open questions
- Which stack packs in v1 (e.g. Next.js/TypeScript, Rails, one Python)?
- Default platform per pack (Fly, Render, Vercel), or the client's choice?
- Line A "Build" is sold as fixed-scope in 01-vision; the sources fix time and let scope vary [S-368, S-370]. Change the offer wording?
