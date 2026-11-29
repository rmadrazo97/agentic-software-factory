# SCIP Code Intelligence Protocol (scip-code/scip): README, "Design rationale for SCIP", the `scip.proto` schema (Index, Symbol grammar, Relationship) and the `scip` CLI reference

> **Source record**
> - **ID:** S-245
> - **Author / org:** SCIP project, originally Sourcegraph (repository now at github.com/scip-code/scip)
> - **Type:** platform/repository: open protocol and tooling (folder: `platforms/`)
> - **Date:** living documents, undated; current as retrieved (CLI reference shows `v0.10.0`)
> - **URL:** https://github.com/scip-code/scip (README, `docs/DESIGN.md`, `scip.proto`, `docs/CLI.md`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: README and the design rationale (goals, non-goals, core design decisions) read in full; `scip.proto` read for `Index`, `Metadata`, the `Symbol` grammar and `Relationship`; CLI reference read for the command list. The Sourcegraph announcement post and the indexer-writing guide linked from the README were not read
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (Apache License 2.0)

## Summary
SCIP is a language-agnostic Protobuf format for **precise code-navigation indexes** (go to definition, find references, find implementations), produced by per-language indexers (scip-java for Java/Scala/Kotlin, scip-typescript, rust-analyzer, scip-clang, scip-python, scip-ruby, scip-dotnet, scip-dart, scip-php, and more) and consumed by tools such as Sourcegraph. It was designed to replace LSIF, whose graph encoding and integer IDs caused velocity, debugging and performance problems; Sourcegraph has since removed LSIF support. Its key properties for multi-repo work: **symbols are global strings** that include the package manager, package name and version, so references can be resolved **across repositories and package ecosystems**; indexes are per-workspace **documents** that can be streamed, merged by concatenation and produced incrementally and in parallel for large monorepos; and a CLI supports linting, printing, statistics and golden-snapshot tests of indexes. SCIP is a transmission format, not a query engine.

## Detailed notes

### What the repo contains (README)
- Protobuf schema, Go and Rust bindings, generated TypeScript and Haskell bindings, and the `scip` CLI.
- Indexers listed: scip-java (Java, Scala, Kotlin), scip-typescript (TypeScript, JavaScript), rust-analyzer (Rust), scip-clang (C++, C), scip-ruby, scip-python, scip-dotnet (C#, Visual Basic), scip-dart, scip-php, debian-lsp. Consumers: the Sourcegraph CLI and the SCIP CLI.

### Design rationale (docs/DESIGN.md)
- Motivating use case: IDE-like navigation in Sourcegraph without the editor; also fixing LSIF pain points. LSIF "support has since been fully deprecated and removed".
- SCIP is a **transmission** format from producers to consumers, "not meant as a _storage_ format for querying".
- **Primary goals:** IDE-fidelity navigation; ease of writing indexers, including easy **cross-repo navigation** (for customers with code across many repos and for package ecosystems), easy **file-level incrementality** and **parallel** indexing (for large monorepos), indexers writable in any language; robustness so a bug in one entity has a limited blast radius; ease of debugging.
- **Non-goals:** supporting code modification (refactoring tools could use the data but are not the focus); ease of writing consumers (producers outnumber consumers); compactness before compression (gzip/zstd handle it; typical compression ratio cited around 10 to 20%); efficient navigation by itself (bidirectional lookups need a query engine).
- **Decisions:** Protobuf (compact, codegen in many languages, streaming, merge by concatenation, clear compatibility rules); **string IDs** instead of integer IDs (LSIF off-by-one bugs broke navigation repo-wide; strings are inspectable); **no direct graph encoding** (graphs push indexers to hold everything in memory and merge wholesale; documents and arrays allow streaming and parallelism).

### Schema (scip.proto)
- `Index` = `metadata` (protocol version, tool name/version/arguments, `project_root`, text encoding) + `documents` + optional `external_symbols` (hover docs for symbols defined in packages that will not be indexed separately). Designed to be emitted and consumed one field at a time.
- **Symbol grammar:** `<scheme> <manager> <package-name> <version> <descriptors>` or `local <id>`; descriptors encode namespaces (`/`), types (`#`), terms (`.`), methods (`name().`), type parameters, parameters, meta and macros, forming a fully qualified name unique across the package. `Package` corresponds to a module in Go/JVM terms.
- **Relationship** records links such as `is_implementation` and `is_reference`, so "find references" on an interface method can include implementations and vice versa (a TypeScript `Animal`/`Dog` example is given).

### CLI (docs/CLI.md, v0.10.0)
- `lint` (flag issues in an index), `print` (debug output), `snapshot` (golden-test files with caret-marked occurrences, to diff with git), `stats`, `test` (validate an index against human-readable test files), and experimental `expt-convert` to a SQLite database.

## Key quotes
1. "SCIP (pronunciation: "skip") is a language-agnostic protocol for indexing source code" (README)
2. "SCIP is meant to be a _transmission_ format for sending data from some producers to some consumers -- it is not meant as a _storage_ format for querying." (DESIGN.md)
3. "Adding cross-repo navigation support should be easy." (DESIGN.md, Primary goals)
4. "With LSIF, we've had off-by-one bugs in indexers cause code navigation to fail repo-wide." (DESIGN.md, Avoiding integer IDs)
5. "Robustness against indexer bugs: Incorrect code nav data for a certain entity should have a limited blast radius." (DESIGN.md, Primary goals)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Uber grounds agents in a graph of code and knowledge (S-029) | SCIP deliberately does *not* store a graph; it ships per-document facts with global symbol strings and leaves graph queries to the consumer | ⚠️ differs in design (complementary: SCIP can feed such a graph) |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase.** For large, complex codebases, running the off-the-shelf SCIP indexer for each detected language at onboarding gives a precise, compiler-grade inventory (definitions, references, implementations) that `scip stats` can summarise for the assessment; it scales to monorepos via incremental and parallel indexing, unlike reading files.
- **(b) Declaring stacks and apps as code.** Indexer choice follows from the detected stack (S-240/S-241 style detection), so the factory only needs a per-language mapping in a pack (`typescript → scip-typescript`), not per-app configuration.
- **(c) Sharing context across apps.** This is the strongest pattern in this batch for **centralised context across apps**: because a symbol string carries manager + package + version, an index of a client app and an index of the server or shared library it depends on can be joined to answer "who calls this API across all our apps?" before an agent changes it. A factory-level code-intelligence service could keep one SCIP index per app (rebuilt in CI) and expose cross-app references to agents through a tool; this is shared, derived context, not something written into `.factory/`.
- **(d) Staying stack-agnostic.** One schema, many independent indexers written in each language's own ecosystem; the factory consumes a neutral format and never parses languages itself. Fallbacks for languages with no indexer: LSP (S-244) and tree-sitter maps (S-243).
- **Fit with `.factory/`:** treat indexes as service-side derived data (our rule: no `status` in files), produced by a CI step or a core-pack skill; agents get a read-only `code-intel` tool name in `tools`. The CLI's snapshot/golden tests are a model for testing our own detectors and packs.
