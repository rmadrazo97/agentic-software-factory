# Decider 2, round 2: client and safe-operator lens (2026-11-29)

Rule used: the lightest option that is still safe to run and easy to sell. Closes items 16 to 22 of [open-items-2.md](open-items-2.md).

| # | Decision | Why | File change |
|---|---|---|---|
| 16 | **Accept: Line A is one VM per client, operated by us.** "Multi-tenant" means we operate many clients, not that they share a host. Reopen pooling only when patching per client hurts. | Silo has the smallest blast radius and is the easiest isolation to explain; about 20 silos stay manageable [S-348]. The cloud's VM is the tenant boundary, so no tenancy code (F-011). | ADR-0001: Line A becomes "we operate one factory per client"; "multi-tenancy" consequence becomes "per-client isolation". Runtime: question 1 to decisions. |
| 17 | **Accept: no live preview in v1.** Reviewers get run evidence on the pull request plus the client's own CI preview, which onboarding offers to switch on. Reopen `expose` on a named client need. | An open port puts the app outside the proxy (runtime invariant 2). Evidence lets a non-engineer say yes or no; preview belongs to the client's hosting [S-275, S-276]. | ADR-0003 consequence: "checked through previews" → "checked through run evidence and the client's CI preview". Onboarding: one checklist line. Runtime: question 2 to decisions. |
| 18 | **Accept: Solo autonomous lanes need an always-on host with KVM.** Without it the run fails closed; `gvisor` only by a reviewed Policy, with the app's CI as test bed. A laptop stays the way to try it. | The isolation floor is why runs need no human stops (runtime invariants 4, 5; F-011). A KVM host is a purchase choice we name before the sale [S-259]. | Runtime: question 3 to decisions. Onboarding: "host has KVM" prerequisite, checked by the health endpoint. |
| 19 | **Accept `sbx` as default, conditional on spike 1.** Do not spike E2B Embed first; it is the named fallback if `sbx` cannot be locked to our Envoy or its terms change. Record `sbx` licence terms before the first paid install. | `sbx` gives each sandbox its own kernel and Docker daemon [S-259]; E2B Embed is newer, host needs unread [S-253]. Five verbs confine the lock-in; invariant 9 blocks shipping it unproven. | Runtime: question 4 to decisions; licence check added to spike 1; E2B Embed marked as fallback. |
| 20 | **Keep the built-in pattern mask as default.** Presidio stays opt-in. | Opt-in only sends raw customer emails and card-like numbers to the model provider, which the client's DPA must answer for. The mask is no component to operate, and its limits are stated [S-331, S-332]. | Signals: question 1 to decisions. |
| 21 | **Accept: cross-app items get comments only; a person completes them.** No per-item release state. | The step's failure is safe, while a wrong automatic "released" tells a customer something false [S-328]. Solo and most startups have one app. | Signals: question 2 to decisions. |
| 22 | **No. The factory drafts no customer replies and sends nothing to customers.** Drafting belongs to the client's support tool. | A draft needs the factory to read support threads: that breaks signals invariant 2 and needs a role-wide support credential [S-314]. The reply queue already exists in the tool [S-328]. | Signals: question 3 to decisions. |

## Notes for the consolidator
- Items 16 and 17 reword accepted ADRs; no design changes.
- Item 19 is the only conditional one: the default holds if spike 1 passes.
- No item adds a component, field or store.
