# Factory issue drafts: autonomy release rollout (2026-12-06)

These are for rmadrazo97/agentic-software-factory and were found while following guide 08 on the local PoC.
The owner files them.

---

## 1. `factory explain` crashes when a pack uses `path:`

**Seen:** in a control repo whose `factory.yaml` pins
`core: { git: …, ref: 74ab84eb…, path: packs/core }` (as guide 08 step 2 writes it):

```
$ factory validate .
valid · 2 apps: asf-gui, getrusty; harness 2.1.336
$ factory explain policy.autopilot
factory: unexpected error: explain: no row for pack.path
```

Because of this, guide 08 step 2's check (`factory explain policy.autopilot`, where "missing" must not list mergeTiers
or reviews) can't be run.

**Cause:** in `core/packages/spec/src/explain/build.ts`:
- `addPackRows` adds rows only for `pack.{git,ref,commit,contentHash}` and `lock.<alias>.{git,ref,commit,contentHash}`;
- the manifest loop adds only `packs.<alias>.{git,ref}`.

`EffectiveConfig.pack` now carries `path`, so `effectiveRows` (`explain/index.ts:140`) finds a leaf without a row
and throws.

**Fix:**
- add `path` to the three key lists, written only when it is set;
- add an explain test with a `path:` pack (core and a second pack such as `visual`).

**Workaround:** none. `factory validate .` still works.

---

## 2. Guide 08 step 1: after `git pull` and `poc.sh restart`, the service answers "internal error" (no DB migration)

**Seen:** after step 1 (`git pull`, `pnpm install`, `pnpm build`) and step 4 (`scripts/poc.sh restart`), every
`factory status` call and every intake tick failed with `internal error`. The autonomy release needs seven new migrations,
`20261209000000000_accept` … `20261209000000014_explain`, and only `poc-setup.sh` runs migrations (`asf_pg_migrate`).
`poc.sh restart` doesn't run them, and guide 08 doesn't mention them.

**Fix:** one of these, in order of preference:
- `poc.sh restart` (or service start) runs the pending migrations itself, or refuses to start with one line such as
  `7 database migrations pending: run scripts/poc.sh migrate`;
- otherwise, guide 08 step 1 gets a migrate line.

Either way, the status error should name the cause; a bare "internal error" doesn't.

---

## 3. Guide 08 step 3: the Rust variant assumes the crate is at the repo root

**Seen:** getrusty's root is a Node site (`package.json`, `node --test tests/*.test.mjs`), and each Rust app is
its own crate in `rewrites/<slug>/`. As written, the variant (`cargo fmt --all --check`, `cargo llvm-cov --workspace`
at the root) fails on main, which has no `Cargo.toml` at the root.

**Fix (docs):** say that the commands assume a root crate. For a crate elsewhere, use `--manifest-path`, and for a mixed
repo, merge the Node lcov and the Rust lcov into the one file `config.json` names. getrusty#10 is a working example.

**Also note in step 3:** the PR that *adds* `diff-coverage` is red on its own `diff-coverage-tests`
(`fatal: path '.github/diff-coverage/config.json' exists on disk, but not in '<base>'`). That's by design (fail
closed until the merge base holds the rule), but the guide should say so, so that nobody "fixes" it by weakening the job.

---

## 4. Guide 08 step 3 and setup: the `asf-default-branch` ruleset has more review settings than the guide names

**Seen:** the getrusty ruleset that setup wrote also had `require_last_push_approval: true` and
`require_extra_approval_for_unattributed_changes: true`. On GitHub, "approval of the most recent reviewable push" can still ask for
one approval with the count at 0. The factory's branch-rules check (`forge-github/src/mapping.ts` `mapBranchRules`)
reads only `required_approving_review_count` and `require_code_owner_review`, so `factory status` would say
everything is ready while GitHub still refuses the merge.

**Fix:** guide 08 step 3 also says to untick "Require approval of the most recent reviewable push", and
`mapBranchRules` treats `require_last_push_approval: true` as needing an approval. Setup's label
step also creates the `factory` label on every app with `tracker: issues`. getrusty had none, so a phone
issue could not be labelled; guide 08 §3 assumes the label exists.

## 5. The VM's runner isn't updated by guide 08's upgrade, so `factory status` says `toolchains unknown (vm-unavailable)`

**Seen:** after `factory vm toolchain sync` reported ok (`rustc 1.91.1` and `node v24.23.0` are in the VM, and `/etc/asf/toolchains`
was written on 2026-12-06), `factory status -v` still says `toolchains unknown (vm-unavailable) wanted node 24, rust 1.91.1; found -`.

**Cause:** the probe (`service/src/health.ts` `probeToolchains`) calls the VM runner's new `toolchains` verb
(`sandbox-poc/src/poc-vm.ts:175`). The installed `/usr/local/lib/asf/asf-runner` is from the first provisioning (Dec 3)
and has no such verb. Only `poc-setup.sh` re-provisions the VM (copies `vm/asf-runner`). `git pull`, `pnpm build`
and `poc.sh restart` (guide 08 step 1 and step 4) don't, so every runner change in a release stays off the VM.

**Fix:** `poc.sh restart` (or a `poc.sh vm-update`) compares the VM runner's hash with `vm/asf-runner` and reinstalls it
when they differ (or, at the least, `factory status` says `VM runner is older than the service: run …`).
Guide 08 step 1 names that step.
