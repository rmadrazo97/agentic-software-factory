# Baseline checklist

Spec 2 cites each item as a criterion, or says why it does not apply. Evidence for each item sits in spec 2's pull requests. This is a checklist, not a readiness gate: the autonomy level changes only through onboarding, as for any app.

## Build and supply chain
- [ ] CI runs the test command on every pull request. Every action is pinned to a full commit SHA, and every workflow has a `permissions` block that grants the least it needs. A person commits workflow files; a run attaches a patch.
- [ ] Dependency updates are on for the app's packages and for the CI actions (Dependabot on GitHub, or the forge's equivalent).
- [ ] A dependency licence check runs in CI and fails on a licence outside the client's allowed list.
- [ ] Secret scanning and CodeQL are on where they are free (public repos on GitHub). On a private repo, say which equivalent runs, or that none does and why.

## Operations
- [ ] Error tracking is set up with its data collection setting (`dataCollection` or the vendor's equivalent) chosen on purpose, and one test error from the deployed app is linked as evidence.
- [ ] A health check route answers whether the app can serve, and the platform uses it.
- [ ] Logs are JSON, one object per line, with a request id.
- [ ] Traces and metrics export over OpenTelemetry to a place the client owns or has chosen.

## Data
- [ ] Until go-live, a scheduled `pg_dump` (or the stack's equivalent backup) runs and stores its file where the client owns it. ASVS excludes backups, so this item stands apart from the security list.
- [ ] The restore command for that backup is written in `HANDOVER.md`. Only a person runs it.

## Security
- [ ] A forked ASVS Level 1 list is in the repo, each item marked met, met by a bought service, or not met with a reason. Bought auth covers most of the 28 auth, session, token and OAuth items among the 70 at Level 1, about 40%.
- [ ] The rest is checked in the app: security headers, server-side authorisation on every route and action, and upload limits and types where the app takes uploads.
- [ ] No key, token or password is in the code, the history or the build output.

## Handover
- [ ] `HANDOVER.md` exists, with every section of the template filled.
