# Review A (correctness) — new-product draft v0

The shape is right and light. The blockers are about who may write or deploy what.

## Blockers

1. **Scaffold and baseline write always-human paths with no gate.** Steps 3 and 5 create `.github/**` (CI, Dependabot) and need `CODEOWNERS`; the App has no `workflows` permission (identity), so it cannot push them at all. Dockerfile, devcontainer and `AGENTS.md` are never-auto-merge. Step 3 gate is "—". **Fix:** a person creates the repo and pushes the scaffold commit; gate = merge.

2. **Step 4 deploys from a run.** "Deployed with the platform's own generator" (`fly launch`) needs a platform token, a production credential. Identity: runs never receive `production`; deploy is CI after the gates. **Fix:** the run generates config only (`fly launch --no-deploy`, S-383); a person creates the account and sets the CI secret; CI deploys on merge. Gate = human. Same for "tested restore" (S-386): a CI job or a person, not a run.

3. **Steps 3–5 run before the app exists in the factory.** No `apps` entry, no `Policy.apps`, no credentials list (default none), no CI credential check. Level 1 allows `session` only. **Fix:** onboard right after the scaffold merge (level 1), run skeleton and baseline in `session`. S-368 agrees: senior people stay in the loop on new products.

4. **Vendor agent skills break the pack and tool rules.** `stripe agent setup` installs an MCP server and self-updating skills (S-384). Security: a person registers MCP; skill folders never auto-merge; packs cannot depend on packs. **Fix:** vendor skills copied into the app repo, pinned, by a human-merged PR; no vendor MCP.

## Major

5. **F-008 names.** "Brief" is already a route (small, 0–3 questions). Program yields "several small specs", not a brief. "No new spec field" hides appetite, which S-368's own record says F-008 lacks. **Fix:** call it `pitch.md`; Program interview writes it, then splits into specs, the first being the skeleton. Say appetite is a line in that file, not schema.

6. **"Readiness PR" collides with onboarding's readiness levels**, and steps 5–6 overlap (`AGENTS.md` written twice; onboarding already turns gaps into fix PRs). **Fix:** merge them: baseline items are onboarding gaps. Add one root `CODEOWNERS` line and say the target: level 3; level 4 when the e2e test is a required check.

7. **"Keeps the framework's own agent files" is true only for Next.js** (S-379). `rails new` writes none (S-377); Laravel needs Boost, a separate install whose files may be git-ignored (S-378).

8. **"Boring, typed" vs the examples.** Rails and Laravel are not typed. S-375 recommends Go and argues against Python (the draft floats "one Python"). S-376 is correlational; its 94% figure is unverified. **Fix:** make "typed" a preference.

9. **"ASVS L1 mostly met by bought auth"**: 28 of 70 items (S-381), about 40%.

10. **§5 "hardened base images"** applies to factory containers; sandbox and app images are the app's own (security §63).

## Minor

11. Pack shape: scaffolder command, templates and default platform must live inside `skills/`. `ship-baseline` per stack pack duplicates; put it in `core`.
12. S-382: starter workflows use major tags and must be re-pinned; secret scanning and CodeQL are paid on private repos, so add public/private to §2.
13. Free database tiers have no recovery (S-386); the "tested restore" forces a paid plan.
14. `product.md`, `tech.md`, `structure.md` are Kiro's files (S-371, uncited in step 1). Lighter: `AGENTS.md` sections.
15. Previews: say the platform's per-PR previews run in the client's CI as review evidence [S-372, S-383]; the factory opens none (decision 17).

Open question 3 is accurate (01-vision line 89). "Email" as a bought service has no source record.
