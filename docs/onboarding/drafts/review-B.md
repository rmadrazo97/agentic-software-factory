# Review B — thinness

**Verdict: revise.** The flow is right; too much lands in schema and service code. Test for every field: *does the service itself read it?* If only agents read it, it is Markdown or a skill. By that test `App` shrinks from seven fields to three, the lock stays packs-only, and onboarding is one skill in the `core` pack producing one PR.

## Cuts

**1. Blocker — cut `apps.*.minReadiness` and readiness-gated lanes.**
A model-produced score gating lanes needs a scoring engine in the service. Lanes are already enabled by a human merging `factory.yaml`.
- Spec, App row: delete "`minReadiness` (per-lane overrides of the readiness level, F-010)".
- Design, replace "Lanes are then enabled by readiness level…" with: "Readiness is advice. The onboarding PR proposes which lanes to enable; a human merging `factory.yaml` is the gate."
- Summary: "and that score gates which lanes may run" → "and the report recommends which lanes to enable". Delete open question 1.

**2. Blocker — no runtime detection, no `apps` in `factory.lock`.**
"Detected when omitted" means detectors in framework code, a second lock purpose and origin tracking in `explain`.
- Spec, replace from "Every field except `repo`…" to the end of the App paragraph with: "Nothing is detected at run time: the onboarding skill writes values into `factory.yaml` in the onboarding PR."
- Design §2: delete "anything left out is **detected**, and `factory explain` shows…", the "Detected, then corrected" rule, and "`factory.lock` pins the repos' onboarding commits…".

**3. Major — cut `tasks`, `provides`, `consumes`.**
Only agents read tasks: they belong in each app's `AGENTS.md` and verify skill (F-007). The app graph is context. Contract checks are ordinary CI status checks, already expressible in `mergeTiers.*.require`. Merge ordering "enforced by a fixed check" is new service code: defer.
- Spec, App becomes: "**App:** `repo` (required: HTTPS git URL, or `.`), `path` (subfolder in a monorepo), `environment` (path to the app's `devcontainer.json`, if not at a standard location)."
- Design §2 YAML: keep only `repo`, `path`, `environment`.
- Design §3, replace bullets 2–4 with: "**Order and contracts:** the plan skill orders the linked PRs (consumers first). Contract checks (Pact, OpenAPI diff) are the client's CI checks, named in `Policy.mergeTiers.*.require`. No ordering engine in v1alpha1." Add "merge-order enforcement; app graph fields" to spec Deferred.

**4. Major — `.factory/context/` layers are a pack convention, not spec.**
The spec's file layout has no `context/`. Replace the §4 table with:
"Context is Markdown in the repos: `AGENTS.md` per app and area (agents draft, owners certify by merging), plus a root `AGENTS.md` in the control repo for shared system context (system map, glossary). Generated maps are rebuilt by a `core` skill and not committed. Where files live is the pack's convention, not schema." Answers open question 2. Lessons with usage counters (I-027): defer.

**5. Major — steps 2 and 2b merge into one skill; §1b shrinks.**
Both are "assess": one skill, one Markdown report. Replace both rows with: "**2. Assess** | Readiness (build, tests, docs, CI, security) and history (conventions, hotspots, coupling, ownership, baseline numbers) | `onboarding-report.md`; draft conventions skill; proposed `Policy.areas` and `CODEOWNERS` edits". §1b becomes one sentence: "Every finding becomes a reviewed file change in the onboarding PR or a proposed fix PR; nothing is applied silently."

**6. Minor — code intelligence and data context: optional packs, out of the design.**
Replace both §4 bullets with: "Code intelligence (tree-sitter, LSP, SCIP) and data context are optional packs; the default is the harness's own search tools." Delete open question 3.

**7. Minor — move §5 and "Canary first" to a migration pack.** Replace §5 with: "Large migrations: see the `migrate` skill (sample, tune, sweep; throttled by `maxOpenPRs`)."

**8. Minor — "Fixed detectors" → "scripts shipped in the `core:onboard` skill"** (summary, step 1).

## Smallest design
- Schema delta: `apps.<name>: {repo, path, environment}`. Nothing else.
- One skill, `core:onboard` (detect → assess → context → verify), for new and existing repos alike.
- One onboarding PR per repo; multi-repo adds a control repo holding `.factory/` and the shared `AGENTS.md`.
- Service code added: clone the listed repos.
- Still covered: existing and new code, any stack, many apps with shared context, history analysis.
