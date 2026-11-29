# Policy-as-code for config files: Conftest (OPA/Rego) and the Kyverno CLI

> **Source record**
> - **ID:** S-219
> - **Author / org:** Open Policy Agent project (Conftest); Kyverno project (CNCF)
> - **Type:** platform/repository (project docs)
> - **Date:** unknown (Conftest docs at repository HEAD; Kyverno docs current as retrieved)
> - **URL:** https://github.com/open-policy-agent/conftest (README.md, docs/index.md, docs/options.md, docs/exceptions.md, docs/sharing.md, docs/pre_commit.md; site https://www.conftest.dev/) (+ https://kyverno.io/docs/subprojects/kyverno-cli, https://kyverno.io/docs/testing-policies/)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: Conftest README and the listed docs read from a shallow clone (output-format details and plugin docs skimmed); Kyverno pages read via WebFetch summaries only (no verbatim quotes taken from Kyverno, and the full `kyverno test` field reference was not read)
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes only (Conftest repository Apache-2.0; Kyverno docs licence not checked, treated as copyrighted); short Rego/YAML snippets from Conftest reproduced with attribution

## Summary
Schema validation (S-218) checks the shape of a file; **policy-as-code** checks organisational rules across fields and files ("Deployments must not run as root", "every agent with write access must have a human gate"). **Conftest** evaluates any structured config (YAML, JSON, HCL, TOML, CUE, Jsonnet, and more) against Rego rules named `deny`/`violation` (fail) and `warn` (advisory), supports **targeted exceptions** that are counted in the output, unit tests for the policies themselves (`conftest verify`), CI-friendly outputs (JUnit, GitHub, SARIF, JSON), pre-commit hooks, and **policy bundles pulled from git or OCI** so many repos share one rulebook. The **Kyverno CLI** applies Kubernetes-style YAML policies (now CEL-based `ValidatingPolicy` etc., plus native ValidatingAdmissionPolicy) to local manifests before they reach a cluster, and runs declarative test suites (`kyverno-test.yaml`) with expected results.

## Detailed notes

### Conftest
- Rules: `deny contains msg if { ... }` / `violation` = failure; `warn` = warning. Default policy dir `policy/` (`--policy`), default Rego package `main` (`--namespace`, `--all-namespaces`).
- Example from the README (Apache-2.0):
  ```rego
  package main
  deny contains msg if {
    input.kind == "Deployment"
    not input.spec.template.spec.securityContext.runAsNonRoot
    msg := "Containers must not run as root"
  }
  ```
  Output: `FAIL - deployment.yaml - Containers must not run as root` and a tally `2 tests, 0 passed, 0 warnings, 2 failures, 0 exceptions`.
- Not Kubernetes-specific: tests Tekton, Terraform, Serverless and other config; directories scanned recursively (`--ignore` regex).
- `--combine` merges several files into one `input`, enabling **cross-file rules** (e.g. a Service must match a Deployment). `--data` adds external data files.
- Exit codes: default 1 only on failure; `--fail-on-warn` gives 0 (clean) / 1 (warnings only) / 2 (failures).
- **Exceptions:** `exception contains rules if { input.metadata.name == "can-run-as-root"; rules := ["run_as_root"] }` exempts `deny_run_as_root`; exceptions appear as a separate tally so they stay visible; naming rules with identifiers allows targeted exceptions.
- Outputs: stdout, JSON, TAP, table, JUnit, GitHub, AzureDevOps, SARIF.
- Testing the policies: `*_test.rego` files run with `conftest verify`.
- **Sharing:** `conftest pull` from HTTPS, `git::https://...//sub/folder`, or `oci://` registries (bundles use the OPA bundle format; push via ORAS, see S-217); `conftest test --update <url>` refreshes policies before testing.
- Pre-commit: hooks `conftest-test`, `conftest-verify` (policy unit tests), `conftest-doc` (keeps generated policy docs in sync), with the hook repo pinned by `rev`.

### Kyverno CLI
- Purpose: validate and test policy behaviour on resources **before** adding them to a cluster; runs in CI or as a `kubectl` plugin. `apply` evaluates CEL policies and native ValidatingAdmissionPolicy/MutatingAdmissionPolicy against manifest files (`--resource`) or, with `--cluster`, the live context; options include `--policy-report`, `--exception`, `--explain` (alpha). Offline lookups use mock context/values files.
- `test` runs a `kyverno-test.yaml` (`apiVersion: cli.kyverno.io/v1alpha1`, `kind: Test`, `policies`, `resources`, `results` with expected outcome per policy/resource, optional `variables`, `exceptions`, `apiCallResponses`).
- Policy types named on the CLI page: ValidatingPolicy, MutatingPolicy, GeneratingPolicy, DeletingPolicy, ImageValidatingPolicy (CEL-based) and CEL PolicyExceptions.
- CI pattern from the testing page: install CLI (`kyverno/action-install-cli`), `kyverno apply policies/ -r resources/`, `kyverno test tests/`; any failing step fails the run.

## Key quotes
- "Conftest helps you write tests against structured configuration data." (Conftest README)
- "Exceptions are reported as a separate tally in Conftest's output, so you can detect when exceptions are being made." (docs/exceptions.md)
- "Policies are often reusable between different projects, and Conftest supports a mechanism to specify dependent policies as well as download them." (docs/sharing.md)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| F-003: approvals tiered by risk, enforced server-side | Policy-as-code tools evaluate such rules over declarative files in CI and pre-commit; runtime enforcement still has to be server-side (admission-style) | ✅ consistent (CI checks complement, not replace, server enforcement) |

## Relevance to our framework
- **Three validation layers, in order:** (1) JSON Schema for shape (S-218, editor + CI), (2) in-schema cross-field rules (CEL, S-202) for invariants of a single resource, (3) **org policy bundle** (Conftest/Rego or Kyverno-style CEL) for rules that depend on the client's context: risk tiers, allowed model providers, which packs may be installed, mandatory human gates.
- **Deny vs warn + visible exceptions** maps cleanly onto our risk tiers: `deny` blocks merge, `warn` flags for review, and every exception is named and counted in the report (auditable waivers rather than silent overrides).
- **Policies are a package too:** distribute the client's rulebook as a versioned bundle (git or OCI), pinned in `factory.lock`, with `conftest verify`-style unit tests and a fixture set; run with `--combine` so a rule can see `factory.yaml` + all agent and gate manifests at once.
- **Kyverno's declarative test file** is a good template for our own `kind: PolicyTest` (policies + resources + expected results) so policy changes are regression-tested in CI.
- **Output to the PR:** emit SARIF/GitHub annotations so failures show inline in the manifest diff; same checks in pre-commit and server-side on apply (ADR-0003: gates enforced server-side whatever client tool is used).
