# Declarative application management in Kubernetes

> **Source record**
> - **ID:** S-205
> - **Author / org:** Brian Grant (bgrant0607), Google / Kubernetes SIG Architecture; archived in `kubernetes/design-proposals-archive`
> - **Type:** article (design document / architecture proposal)
> - **Date:** 2017-08-02 (date of authorship stated in the document)
> - **URL:** https://github.com/kubernetes/design-proposals-archive/blob/main/architecture/declarative-application-management.md (original Google Doc: https://goo.gl/T66ZcD, not read)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: read the introduction, "Declarative configuration", "Parameterization pitfalls", "Pitfalls of configuration DSLs", "Configuration using REST API resource specifications", "Configuration customization", "What about parameterization?", "What about application configuration generation?" and the start of "What about package management and Helm?". Not read: the "Configuration customization and variant generation" survey section (lines 37 to 178), the improvement list for bespoke deployment, CD, Compose migration and reconciliation, and the closing FAQ items.
> - **Cited in:** —
> - **Agenda:** Q24
> - **Content policy:** notes plus short quotes. The `kubernetes/design-proposals-archive` repository is Apache-2.0 licensed.

## Summary
The design document that Kustomize's glossary cites as its guiding philosophy ("Declarative Application Management", S-204); it also explains the rationale of the existing `kubectl apply`. Grant argues that configuration should be **data**: literal API resource specifications, managed in version control and customized by **forking** (one-time) or **overlays/patches** (per variant), not by parameterized templates or configuration DSLs. Drawing on Google's experience with Borg configuration, he lists the pitfalls: parameterization starts easy but every value eventually becomes a parameter, producing an out-of-date shadow schema of the API; DSLs hide topology, mix code with data, make configuration unparsable by other tools and create "accidental pseudo-APIs". He credits packages (Helm) for adding structure, metadata and discovery, while separating that benefit from templating. The document is the clearest primary source for the "regret" side of declarative configuration.

## Detailed notes

### Declarative configuration requirements
- Intent is carried out by asynchronous control loops through the API, enabling self-healing and updates, in contrast to imperative operations or "flowchart-like orchestration".
- Requirements listed: **bulk** operations; **universal** (bespoke and off-the-shelf apps, dev and prod, also policy and component config); **expose** the full API and **teach** it, while bridging for those who need imperative tools; feel **native**; **integrate** with CD pipelines and **compose** with admission control, autoscaling and operators, which needs **separation of concerns** (multiple configuration sources, declarative intent preserved while automation sets other attributes); straightforward **version control** (reproducibility, reversibility, audit, human review); **customize** off-the-shelf configs and create **variants** without crossing into DSLs/PaaS; clear **conventions, examples and structure**.

### Parameterization pitfalls
- After forking, parameterization is the most common customization. Requirements discussed earlier: explicit parameter declaration for discovery, docs and validation (form generation); multiple parameter sets for variants under version control.
- Easy at small scale; templates become complex and hard to maintain. Syntax-oblivious substitution (sed, jinja, envsubst) is fragile; substitution sites must be found by hand.
- Erodes encapsulation: if enough people use a template, someone will want to override every value; parameterizing everything creates an alternative schema that is an out-of-date subset of the API, and the template plus parameters is less readable than the expanded output and less friendly to scripts.

### Pitfalls of configuration DSLs
- Inherit the parameterization problems; custom syntax hides topology; users must learn input language, transformations and output; custom languages lack refactoring, validation, testing and debugging tools; hostile to composition.
- Powerful languages mix computation and data, making config unparsable by other tools (extraction, injection, validation, diff, reconciliation, conversion). Excessive boilerplate reduction hurts readability. Nested/inherited templates are seductive but hard to make reusable. Templates create new abstractions and change defaults, producing "accidental pseudo-APIs"; if common needs can only be met in the config language, every client must run the transformer instead of using the API.
- Within Google this was "a mixed blessing": generating, manipulating, backporting and integrating automation with DSL templates was painful.
- JSON/YAML schemas without substitution syntax are not considered DSLs.

### Configuration as literal API resources
- Tooling should manipulate configuration data containing literal API resource specs. Reasons: simple (same representation as storage); one schema to learn, which transfers to all other clients; stays current with API versions and extensions and can be auto-converted; shares OpenAPI validation with other clients; declarative config is only one of many interfaces (CLI, UI, bots, controllers, pipelines); the API is a well-defined intermediate representation with a deprecation policy, on which transformations can be built (patch, label/annotate, set image, admission, autoscaling); inherently composable by adding more files, no embedded imports.
- Downsides admitted: users must learn API details; boilerplate; many concepts; no direct representation of generation steps (ConfigMaps from files); fixing API warts may break compatibility; YAML is error-prone.
- `kubectl apply` is a 3-way merge of previous config, new config and live state, so fields the user didn't specify can be set by automation.

### Customization strategy
- (1) **Fork/copy** and modify locally, with tooling for common edits (name prefixing, label injection), local `kubectl set`, branch management, structural diff and validation. (2) **Overlays** using strategic merge patch with the same structure as the base; the key missing piece in 2017 was automatic pairing of overlays with the resources they patch.
- Fork = one-time customization (most common); overlays = deploy-time; plus dynamic (admission controllers) and run-time customization.
- Benefits claimed: no special syntax; readable; handles cases the original author didn't envision or later broke; composition by adding resources; injection of operational concerns; canaries and multi-cluster.
- **Parameterization** remains frequently requested; a constrained OpenShift-derived template design was approved then abandoned. For click-to-deploy, the main input is a name prefix; otherwise choosing among a few alternatives beats free parameters; beyond that, use wizards, schema-aware IDEs or forks.
- **Packages (Helm and others):** add structure to freeform primitives (starter specs, topology labels, file organization and manifest, app metadata, lifecycle operations) and registries for discovery. Configurations are human-authored and belong in version control. Helm is the most-used config tool after kubectl but not suitable for all uses (e.g. add-on management).

## Key quotes
1. "Parameterizing every value in a template creates an alternative API schema that contains an out-of-date subset of the full API" (Parameterization pitfalls)
2. "Nested/inherited templates are seductive, for those languages that enable them, but very hard to make reusable and maintainable in practice." (Pitfalls of configuration DSLs)
3. "configuration tooling should manipulate configuration **data**, not convert configuration to code nor other marked-up syntax" (Configuration using REST API resource specifications)
4. "It is inherently composable: just add more resource manifests, in the same file or another file. No embedded imports required." (Configuration using REST API resource specifications)
5. "Fork provides one-time customization, which is the most common case. Overlay patches provide deploy-time customization." (Configuration customization)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Q24 brief: we want "templates that can be inherited or copied" | Grant warns that nested/inherited templates are hard to maintain and recommends copy (fork) plus additive overlays on plain data | ⚠️ supports copying and overlays; warns against inheritance chains |
| ADR-0003: the framework layer must stay thin; manifests declare, existing tools do the work | Matches the argument that config should be plain data that many clients and tools can read, with logic in controllers, not in the config language | ✅ supports |

## Relevance to our framework
**Design principles for the manifest language, Q24.**
- **Manifests are data, not programs.** No expressions, loops or conditionals in factory YAML. Logic lives in the service (controllers), in skills and in tools. This keeps manifests readable by every door (CLI, MCP, chat), by agents, and by reviewers.
- **The manifest is the API object.** The YAML a client writes should be exactly what the factory API accepts and returns (minus `status`), so there is one schema to learn and the same validation everywhere. Avoid a separate "config format" that compiles to a hidden internal model.
- **Customization ladder:** (1) pick among a few named presets/components; (2) additive overlays; (3) fork the pack. Do not offer free-form parameters for everything; each pack exposes a small, documented, schema-validated set of knobs.
- **Separation of concerns:** humans own intent in Git; the factory's automation (self-improvement, routing) may set other fields, tracked by field ownership (S-202), never by rewriting human-authored values silently.
- **Avoid accidental pseudo-APIs:** a pack must not change core defaults or invent behaviour only reachable through the pack format.
