# Decider 1, round 2: simplicity and lightness first

> 2026-11-29 · Closes [open-items-2.md](open-items-2.md), items 16–22. Test: fewer concepts, components and fields; defaults a solo founder can run.

| # | Decision | Why | File change |
|---|---|---|---|
| 16 | **Accept: Line A is one VM per client (silo), operated by us.** No pooled tenancy in v1; renting waits for a provider that passes conformance | The cloud's VM is the tenant boundary, so the Core needs no tenancy code and both lines run the same Compose file (F-011). Silo is the simplest isolation to enforce and is manageable at tens of tenants [S-348] | ADR-0001: "multi-tenant" → "one instance per client, operated by us"; replace the "multi-tenancy is a first-class Core concern" consequence with "tenancy is the deployment boundary; pooling deferred". Runtime: question 1 → decisions |
| 17 | **Accept: no live preview in v1.** Reviewers get run evidence on the pull request, plus the client's CI preview where one exists | No port is opened, so runtime invariant 2 has no exception and `expose` stays unused (F-011) [S-275]. A factory-hosted preview is a new component outside the proxy | ADR-0003 consequence: "checked through previews" → "checked through run evidence on the pull request and the client's CI preview". Runtime: question 2 → decisions |
| 18 | **Accept: Solo autonomous lanes need one always-on Linux host with KVM.** Without it the run fails closed; `gvisor` only by a reviewed Policy, no nested Compose, the app's CI tests | One default (`vm`) and one floor (invariants 4, 5) instead of per-host exceptions [S-259, S-273]. Picking a KVM host is a checklist line, not a feature | Runtime: question 3 → decisions. Onboarding: add "KVM available" to the host check |
| 19 | **Accept `sbx` as the default local microVM. No E2B Embed spike first;** it is the named fallback if `sbx` fails spike 1 | Free for commercial use, nothing to operate, three operating systems [S-259]. Behind five adapter verbs a closed CLI is replaceable (ADR-0002). E2B Embed's host needs are not yet read [S-253] | Runtime: question 4 → decisions; spike 1 gains "if `sbx` cannot be locked to the proxy, spike E2B Embed" |
| 20 | **Keep the built-in pattern mask as the default.** Presidio stays opt-in | A fixed pattern list inside the service: no component, field or setting. Opt-in only would add a second mode and send raw emails to the model provider. It guarantees nothing, as stated [S-332, S-331] (F-014) | Signals: question 1 → decisions. No spec change |
| 21 | **Accept: cross-app items get comments only; a person completes them** | The release step stays a stateless, client-owned CI job per app [S-322, S-323]. Per-item release state would be a new store in a service that learns nothing about deploys (F-014) | Signals: question 2 → decisions |
| 22 | **No. The factory drafts no customer replies in v1.** Reopen only on a named client need | Drafting needs a support-tool credential and customer text inside a run; signals invariant 2 excludes both, and tokens are scoped per role, not per ticket [S-314]. The reply queue is the support tool's feature [S-328] | Signals: question 3 → decisions; add "reply drafting" to deferred |

## Net effect
- **Nothing added:** no component, field, adapter, store or spike.
- **Two ADRs edited** (0001, 0003) so they stop promising what v1 does not build.
- **Largest saving:** item 16 removes multi-tenancy from the Core.

## Residual risks
- 16: per-client patching grows linearly; revisit near 20 clients [S-348].
- 17: where the client has no CI preview, non-engineers judge from screenshots.
- 19: `sbx` terms can change; the adapter seam is the mitigation.
