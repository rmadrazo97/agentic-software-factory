# Review A — declarative-config correctness

**Verdict: not ready.** §2's rules match the research, but the examples break them, and merge, tighten-only and references are slogans, not specifications. 3 blockers, 6 majors, 2 minors.

## Issues

**1. Blocker — overlay patches are not valid resources.** `overlays/prod/runner-patch.yaml` is `kind: Runner` without required `harness`, duplicates `(Runner, default)` and breaks the name-equals-file rule. `spec.overlays: [prod]` hard-codes prod everywhere.
Fix: a patch kind; validate the patch as deep-partial, then the **merged result** against the full schema [S-203]; a missing target is an error.
```yaml
kind: Overlay
metadata: { name: prod }
spec:
  patches:
    - target: { kind: Runner, name: default }
      patch: { spec: { limits: { maxBudgetUsd: 3 } } }
```
In `Factory`: `environments: [{ name: prod, overlays: [prod] }]`; a deployment binds to one environment, so config is a pure function of (commit, environment) [S-204].

**2. Blocker — no merge semantics.** Nothing covers lists, `extends` or the prompt body; S-190, S-191 and S-206 all demand a per-field table.
Fix: one algorithm for both:
- Order: pack preset → local file → overlays in listed order. `extends` is single-parent, depth 1, same kind; cycles are errors.
- Maps merge recursively; scalars replace; `null` and removal are invalid (fork instead) [S-204].
- Lists default to **replace**. Schema annotation `x-asf-merge: append-unique | by-key(<field>)` opts out: e.g. `Agent.skills` append-unique, `Intake.routes` by-key(name).
- Markdown body replaces; `spec.prompt.mode: append` adds.

**3. Blocker — settings/policy split is not structural.** Policy-grade fields sit in settings kinds (`Runner.sandbox.egress`, `Agent.tools`, `Lane.approvals.selfApprove`), so a "closest wins" overlay can set `selfApprove: true`. "Strictest wins" is undefined for groups, paths and enums, and `defaults.policy` makes a policy an overridable default.
Fix: settings *request*, policies *bound*; grants are **checked, never merged** [S-191]: a setting beyond the bound fails validation. Replace `defaults.policy` with `spec.policies: [acme-baseline]`, all applied together with pack policies. Per-field combine rule in the Policy schema (`x-asf-tighten`): allow-lists intersect, deny-lists and `require` union, `max*` take min, `min*` take max, enums by declared order, booleans to the restrictive value; an unresolvable parent fails closed [S-198]. State that `areas[].ship` replaces the level's groups for those paths (today it reads as loosening). Make "`.factory/**` needs human review" a service built-in, not a client-editable line.

**4. Major — references have no grammar and several dangle.** `asf/core:verify`, `local:x`, bare `default`, `agent: sre` (not defined), `lane: full-review` (a shipping lane, not a `Lane`), `mcp: [github]` (no declaring kind), `egress: package-mirrors-only`, `capability: coding-mid` (ADR-0002 uses `tier/reasoning-high`).
Fix: `ref := [<pack-name>:]<name>`; bare means local; drop `local:`. Kind comes from the field (`x-asf-ref: Skill`). Only packs listed in `factory.yaml` are visible; no shadowing; dangling refs are errors. Rename `shippingLanes` to `mergeTiers`. Declare MCP servers once in `Factory.spec.mcpServers` as `ref: io.github.acme/x@1.4.2` [S-212], and egress sets in `Policy`.

**5. Major — pack dependency rule is wrong.** "No ranges in a published pack's dependencies [S-212]" misreads S-212 (which is about registry records) and contradicts S-207/S-192; with exact pins, packs needing `core` 1.2.3 and 1.2.4 cannot resolve.
Fix: packs declare ranges plus `requires: { api: asf.dev/v1alpha1, cli: ">=0.3" }`; one version per pack per factory, conflicts are errors. One range syntax everywhere (`"1.8.x"` in Runner is a third dialect).

**6. Major — lock is incomplete and asymmetric.** No transitive packs, constraint, signer issuer [S-216], or harness/MCP/rule-bundle pins; OCI has no content hash, git has no signer.
```yaml
lockVersion: 1
packs:
  asf/core:
    constraint: "^1.2.0"
    version: 1.2.3
    source: oci://registry.asf.dev/packs/core
    resolved: sha256:9f2c…          # OCI digest or git commit
    contentHash: h1:77aa…           # tree hash, source-independent [S-214, S-211]
    signer: { identity: "…/release.yml@refs/tags/v1.2.3", issuer: "https://token.actions.githubusercontent.com" }
harnesses: { opencode: { version: 1.8.4, contentHash: h1:… } }
mcpServers: {}   # and ruleBundles
```
Trusted identities live in `Policy.trust`.

**7. Major — versioning is one line.** Add: kinds graduate independently, mixed `apiVersion`s in one tree are legal; the service converts losslessly to one hub version [S-201]; alpha may break per release but always ships `factory migrate`; beta served 3 minor releases after deprecation, v1 for 12 months; warnings name the removal release; tightened rules ratchet [S-202]. The modeline must agree with `apiVersion`.

**8. Major — validation layers are mis-assigned.** "A Lane's agent exists" and "name matches file" cannot be in-schema CEL; S-202 puts cross-manifest checks in a separate pass. Layer 3's "policy" collides with `kind: Policy`.
Fix, in order: (0) parse: YAML 1.2, no anchors, duplicate keys or multi-doc [S-198]; (1) schema per file; (2) per-resource CEL; (3) resolve and merge; (4) schema + CEL on the effective tree; (5) graph: refs, name/path, tighten bounds; (6) org **rule bundle**, pinned in the lock.

**9. Major — apply is under-specified.** Add: only the service applies, from a merged commit [S-200]; `.factory/` at that commit is the whole desired state, so deleted files prune; generation = commit SHA + lock hash; in-flight runs finish on their starting generation; a rejected apply keeps last-good **and** raises status plus an alert; an unlocked or drifted tree is rejected.

**10. Minor — naming.** State: names are DNS labels, unique per `(kind, name)`; pack names are `<org>/<label>` and equal `pack.yaml`'s name. `intake.yaml` named `default` breaks the path rule: name it `intake`; `Factory` and `Intake` are singletons. `owner` is missing in the Lane and Intake examples: require it or inherit from `Factory`.

**11. Minor — `extends` "typed parameters" never appear.** Add `parameters` (JSON Schema) to presets and `with:` at the call site [S-191], or drop the claim.

## Open questions
Keep `extends` (depth 1) and overlays under one merge algorithm. Ship git-only first, with the lock format above so OCI adds no schema change.
