# Moderne Source Available License (MSAL) and the licence of every OpenRewrite module: what it allows, what it forbids for paid consulting, and which recipe modules are Apache-2.0

> **Source record**
> - **ID:** S-560
> - **Author / org:** Moderne, Inc. (licence text and docs); OpenRewrite project (maintained by Moderne)
> - **Type:** platform/repository (licence texts + project docs + repositories) (folder: `platforms/`)
> - **Date:** MSAL agreement on docs.moderne.io "Last Update: December 13, 2024"; repositories and docs as of retrieval (openrewrite/rewrite last commit 2026-11-30; rewrite-docs 2026-11-30; moderne-docs 2026-11-30). Module table at OpenRewrite `rewrite-bom` 8.120.0 / `rewrite-recipe-bom` 3.68.0
> - **URL:** https://docs.moderne.io/licensing/moderne-source-available-license ; https://docs.openrewrite.org/licensing/openrewrite-licensing ; https://docs.moderne.io/user-documentation/recipes/lists/latest-versions-of-every-openrewrite-module ; https://docs.moderne.io/user-documentation/recipes/accessing-the-code-genome-project ; https://github.com/openrewrite/rewrite (root `LICENSE`, per-module `LICENSE.md`); https://github.com/openrewrite/rewrite-all (`build.gradle.kts`). All read from shallow clones of `openrewrite/rewrite`, `openrewrite/rewrite-docs`, `moderneinc/moderne-docs` and `openrewrite/rewrite-all`
> - **Retrieved:** 2026-11-30
> - **Retrieval status:** ✅ both MSAL texts (docs version and the in-repo `LICENSE.md` variant), the OpenRewrite licensing page with FAQ, the full module/licence table (105 rows), the Code Genome Project access page and `rewrite-all`'s dependency list read. Not read: the Moderne Proprietary License (`licensing/overview`), any Moderne partner or reseller terms, any court or lawyer commentary on MSAL.
> - **Cited in:** —
> - **Agenda:** Q7
> - **Content policy:** notes plus short quotes (rewrite-docs Apache-2.0; MSAL text and moderne-docs treated as copyrighted)

## Summary
OpenRewrite is split three ways. The **core framework, the original language modules (Java, Groovy, Kotlin, XML, YAML, Properties, HCL, JSON, TOML, Protobuf, Docker), the building-block recipes, the build plugins, and a handful of recipe modules are Apache-2.0**. **29 modules are under the Moderne Source Available License**, including the ones most useful for code health: `rewrite-static-analysis`, `rewrite-migrate-java`, `rewrite-testing-frameworks`, `rewrite-logging-frameworks`, `rewrite-spring` and the newer language parsers (JavaScript/TypeScript, Python, C#, Go, Ruby, Scala, Android). Another 47 are Moderne Proprietary. MSAL lets a company use, copy, modify and internally distribute the software **for its own code**, but forbids making its functionality available to third parties as a service or offering any product or service whose value derives from it. Moderne's own docs say this plainly: **you cannot provide paid consulting or professional services in which you run these recipes**, unless you negotiate with Moderne. Separately, distribution has moved to Moderne's authenticated Code Genome Project repository, where (per an interim page) MSAL recipe artifacts are available to Moderne customers only.

## Detailed notes
**MSAL, docs.moderne.io version (last update 13 Dec 2024)**
- Acceptance: installing, downloading, copying, accessing, using, creating derivative works of or distributing the Software means agreeing; the Licensor may update the Agreement from time to time.
- Grant: non-exclusive, royalty-free, worldwide, non-sublicensable, non-transferable licence to use, copy, **distribute internally**, and prepare derivative works, conditional on the limitations.
- Limitation: you may not make the functionality available to third parties **as a service**, or distribute it so its functionality is directly or indirectly available to third parties. "Making available" includes letting third parties interact with it in distributed form or over a network, **offering a product or service whose value derives "to any extent" from the Software**, or offering a product or service that accomplishes any purpose of the Software. Named examples of prohibited third parties: Sourcegraph Batch Changes, Amazon Q Code Transformer, Broadcom Application Advisor.
- Notices must be kept; modified copies must say so. Patent licence ends if you sue. Violation ends the licence automatically; a 30-day cure after notice reinstates it once, a second violation ends it permanently. Delaware law and courts.
- "Your Company" includes affiliates under common control, so the grant covers a client's group, not its suppliers.

**MSAL, in-repo variant (`rewrite-*/LICENSE.md` in openrewrite/rewrite)**
- Same structure, with a slightly broader grant wording ("use, copy, distribute, make available, and prepare derivative works") and the same limitations, listed as: no making functionality available to third parties as a service; no distribution that makes functionality available to third parties; prohibited actions include offering products or services "whose value derives from the Software" and providing a product or service that performs its functions. Identical in `rewrite-android`, `-csharp`, `-go`, `-javascript`, `-python`, `-ruby`, `-scala` (only an apostrophe differs).

**OpenRewrite licensing page (rewrite-docs, Apache-2.0)**
- Core framework "fully open and Apache licensed, and it will continue to be going forward." Recipe modules with significant community involvement are Apache; those with significant Moderne and third-party contributions are MSAL.
- Two primary MSAL limitations: no commercialising or providing as a managed service; no removing notices. Plain-language gloss: you can't sell these recipes, and you "can't provide consulting/professional services where you charge people and run these recipes"; a company running them on its own code is free to do so.
- FAQ: individual companies may run both Apache and MSAL recipes on private code; open-source projects may run them on their own code (the Moderne CLI needs no licence for open-source repositories). MSAL recipes "can't be used by consultancies who want to take the recipes and sell the results to customers" (concert-ticket analogy), but "it's possible for places to reach out and negotiate this".
- Moderne Proprietary recipes cover more languages, newest Spring Boot/Hibernate upgrades, security remediation, Prethink agent context (S-225) and org-wide analysis.

**Module licences (autogenerated table, 105 rows): 29 Apache-2.0, 29 MSAL, 47 Moderne Proprietary**
- **Apache-2.0:** `rewrite-bom`, `rewrite-maven-plugin`, `rewrite-gradle-plugin`, `rewrite-recipe-bom`; core and language modules `rewrite-core`, `-docker`, `-gradle`, `-groovy`, `-hcl`, `-java`, `-json`, `-kotlin`, `-maven`, `-polyglot`, `-properties`, `-protobuf`, `-templating`, `-toml`, `-xml`, `-yaml`; recipe modules `rewrite-all`, `rewrite-jackson`, `rewrite-java-dependencies`, `rewrite-liberty`, `rewrite-micronaut`, `rewrite-netty`, `rewrite-openapi`, `rewrite-quarkus`, `rewrite-third-party`. The building-block recipes (`ChangeType`, `ChangeMethodName`, dependency and Maven/Gradle edits) live in the Apache core modules.
- **MSAL:** language modules `rewrite-android`, `-coldfusion`, `-csharp`, `-go`, `-javascript`, `-mainframe`, `-python`, `-ruby`, `-scala`; recipe modules `rewrite-apache`, `-cucumber-jvm`, `-github-actions`, `-gitlab`, `-hibernate`, `-jenkins`, `-joda`, `-logging-frameworks`, `-micrometer`, `-migrate-gradle`, `-migrate-java`, `-okhttp`, `-pmd`, `-prethink`, `-rewrite`, `-spring`, `-spring-to-quarkus`, `-static-analysis`, `-testing-frameworks`; plus `io.moderne.recipe:rewrite-devcenter`.
- **Trap:** `rewrite-all` is itself Apache-2.0, but its build depends on MSAL modules (`rewrite-python`, `rewrite-mainframe`, `rewrite-csharp`, `rewrite-javascript`), so pulling it pulls MSAL code.

**Distribution (Code Genome Project, interim page)**
- Recipes and the Moderne CLI now come from `artifacts.codegenomeproject.org/maven`, with authentication on every download; Moderne gives Sonatype's new publishing limits as the reason.
- Apache-2.0 recipes, the Moderne CLI and the Moderne Connector: any authenticated user. MSAL and proprietary recipes: "available to customers only". The licensing page separately links instructions for building OpenRewrite from source.

## Key quotes
1. "you can't provide consulting/professional services where you charge people and run these recipes." (OpenRewrite Licensing, MSAL section)
2. "These recipes also can't be used by consultancies who want to take the recipes and sell the results to customers." (OpenRewrite Licensing, FAQ)
3. "it's possible for places to reach out and negotiate this" (OpenRewrite Licensing, FAQ)
4. "offering a product or service, the value of which derives to any extent from the value of the Software or Modified version" (MSAL, Limitations, docs version)
5. "Moderne Source Available License (MSAL) recipes: available to customers only." (Accessing the Code Genome Project)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| S-407 / docs/code-health: core and build plugins Apache-2.0; many recipes and newer language modules MSAL, which "forbids paid services that run them" | Confirmed by the licence text, the licensing page and the module table | ✅ confirmed |
| docs/code-health: "A client may run them in its own CI under its own name" | Companies may run MSAL recipes on their own code; but MSAL artifacts in the Code Genome Project are now customer-only, so a non-customer client would build from source | ⚠️ allowed in licence; access now gated |
| docs/code-health: "We run none of those recipes ... until the legal read" | The text bars any service whose value derives "to any extent" from MSAL software; Moderne's FAQ names consultancies; negotiation is offered | ✅ the cautious stance matches the text |

## Relevance to our framework
**docs/code-health (OpenRewrite recipes as deterministic cleanup engines).** For our paid lines, treat MSAL recipes as **off-limits** without a Moderne agreement: Line A (we operate the factory for a fee) is squarely the "consulting/professional services where you charge people and run these recipes" case, and the broad "value derives to any extent" wording also reaches a factory product we sell that ships or invokes them. Apache-2.0 modules are fine everywhere.
- **(a) Pattern:** split the recipe catalogue by licence and let only permissively licensed engines into packs we ship or run; leave source-available tools to the client's own name and pipeline.
- **(b) Lightest adoption:** the `core` code-health pack references only the Apache-2.0 modules listed above (core building blocks, Maven/Gradle/dependency recipes, Jackson, OpenAPI, Quarkus, Micronaut, Netty, Liberty, third-party), pins them by artifact name, and never uses `rewrite-all`. A licence check in pack CI rejects any `org.openrewrite.recipe` artifact not on that allowlist. If a client wants `rewrite-static-analysis` or `rewrite-migrate-java`, it adds them to its own build as its own change; whether our agent may then trigger that build in Line A is the question for the legal read, or for a negotiated Moderne licence.
- **(c) Values:** serves *safe by structure* (licence rule enforced in CI, not by memory) and *the client owns it*. Strains *borrow proven parts*: the most valuable Java cleanup recipes (static analysis, Java migration, test-framework upgrades) are exactly the MSAL ones, so the Apache-only pack is noticeably thinner; Knip, Vulture and jscpd (S-407, S-398) cover other languages without this problem.
