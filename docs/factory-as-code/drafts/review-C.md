# Review C of draft v0 — people who live with it, and safety

**Verdict: not ready; 4 blockers.** The shape is right (envelope, lock, tighten-only). But today the policy protects itself with a line inside itself, "tighten-only" has no defined algebra, the security-relevant fields live in kinds where "closest wins", and a newcomer faces 8 kinds before the first run.

1. **Blocker — the policy guards itself from inside the PR.** `.factory/**: full-review` sits in the file a PR can edit; an agent (or injected prompt) deletes the line, or changes `metadata.owner` to reroute review, in the same PR. Fix, rule 9: "The service evaluates every PR against the Policy, owners and lock **at the merge base on the protected default branch, never the PR head**. `.factory/**`, `.github/**`, `CODEOWNERS` are built-in always-human paths that no file can remove. Agent credentials cannot approve or merge them. `factory apply` runs only in the service, from a merged commit; the CLI verb only requests it."

2. **Blocker — "tighten-only" is undefined, and the example breaks it.** `areas[].ship: {groups: [marketing]}` widens Ship. Fix: add a merge table to rule 4 (APM model): allow lists **intersect**; deny/require lists **union**; numeric limits take the **min**; hardening booleans **OR**; lanes take the **most-reviewed**; an unknown or unreachable parent **fails closed**. Split grants from limits: `areas[].grant` may widen *who* only within a ceiling set by a higher tier (`maxGrant: build|ship`), and never on built-in paths.

3. **Blocker — escalation through "settings" kinds.** `Lane.approvals.selfApprove`, `Runner.sandbox.egress`, `Runner.limits`, `Agent.tools.mcp` are overridable settings, so an overlay or pack preset can set `selfApprove: true` or open egress while no Policy is touched. Fix: Policy holds ceilings; validation fails any resolved value above them:
   ```yaml
   spec:
     ceilings:
       egress: [package-mirrors-only]
       tools: { mcp: [github, playwright] }
       selfApprove: false
       maxBudgetUsd: 6
   ```
   Overlays may not contain `kind: Policy` unless stricter by the table in 2. Delete "add-only": a patch is not add-only; say "overlays patch settings within ceilings".

4. **Blocker — pack trust has no anchor.** `source` is chosen in the editable manifest (dependency confusion on `asf/core`), the lock's `signer` is trust-on-first-use, and the git pack has no signature. Fix: expected identity lives in Policy, not the lock:
   ```yaml
   spec:
     packs:
       allow:
         - name: asf/*
           source: oci://registry.asf.dev/packs/*
           identity: https://github.com/asf-packs/*/.github/workflows/release.yml@refs/tags/*
           issuer: https://token.actions.githubusercontent.com
       unsigned: deny        # git packs need a named, counted exception
   ```
   `factory install` and the service both verify (cosign-style) and fail closed; CI re-resolves so a hand-edited lock fails. Transitive packs obey the same allowlist.

5. **Major — packs can ship code and policy.** A pack may contain skills with scripts, MCP server commands, hooks, or a `Policy`. Fix: pack Policies only tighten; anything executable is held back until approved by content fingerprint in `factory.lock` (`approvedExecutables: [{path, sha256, approvedBy}]`).

6. **Major — update PRs are unreviewable.** A lock bump shows two hashes while prompts and tools change underneath. Fix: `factory update` PRs must include `factory diff --effective` (rendered prompts, tools, permissions, egress before/after) and a "permissions changed: yes/no" line; "yes" forces full review.

7. **Major — secrets have no home.** `mcp: [github]` and Doors need tokens; people will paste them. Fix: one form only, `tokenFrom: { secret: github-app }`, resolved by the service; schema and CI reject literal-looking credentials and `${VAR}` interpolation; secrets never appear in the lock, `factory diff` or logs.

8. **Major — MCP servers are bare, unpinned names.** Add `spec.mcpServers` to Factory (or a pack export): `{ name, source, version, digest, tools: [allowlist] }`, recorded in the lock. Also lock `harness.version: "1.8.x"` and the sandbox image by digest.

9. **Major — Intake routes are model-judged prose** (`when: "trivial and low risk"`), and `direct` skips questions. State: "Routes are advisory. Shipping lanes are computed only from fixed checks (paths, size, CI); a model may raise a lane, never lower it (F-006)." Give `riskFlags` deterministic definitions (path globs, line counts).

10. **Major — identity is unspecified.** Where do `engineering`, `"*"` come from? Add `spec.identity: { provider: github-teams | oidc }`; unlinked or unresolvable users get Propose (F-004); `"*"` means linked members of the org, never anonymous chat users.

11. **Major — precedence is invisible.** Pack → `extends` → factory → overlay → policy is five layers. Add `factory explain agent/implementer`: each resolved field with its origin file and line and the ceiling that clamped it. Define how an Agent body combines with its `extends` preset (proposal: appended after it, never replaces). Error format: `file:line  rule-id  message  fix:`.

12. **Major — onboarding: too many files.** Make `source` optional (default registry with a built-in trust root) and let `asf/core` supply every other kind. Hello world, the only file:
    ```yaml
    # .factory/factory.yaml
    apiVersion: asf.dev/v1alpha1
    kind: Factory
    metadata: { name: hello, owner: "@acme/cto" }
    spec:
      packs:
        - { name: asf/core, version: "^1" }
    ```
    `factory init && factory validate && factory explain`. Safe defaults with no Policy file: everyone Propose, repo writers Build, nothing auto-merges, egress mirrors-only, shadow mode on. Fold `Door` into `Factory` and `Intake` into the core pack for v1: five kinds to learn.

13. **Minor — promotion can self-grant authority.** `minSamples: 30` is thin. Add `promotion.approve: human`; a promotion is a Policy PR (full review), never an automatic switch.

14. **Minor — rule 10 is not enforced.** The Lane and overlay examples lack `owner`. Make it schema-required, or state that it inherits from Factory.
