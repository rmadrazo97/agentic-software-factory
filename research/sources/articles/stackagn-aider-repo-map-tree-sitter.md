# Building a better repository map with tree sitter (+ aider docs: "Repository map" and "Supported languages")

> **Source record**
> - **ID:** S-243
> - **Author / org:** Paul Gauthier, aider (Aider-AI/aider)
> - **Type:** article (project blog post) + project documentation (folder: `articles/`)
> - **Date:** 2023-10-22 (blog post, per its file name `2023-10-22-repomap.md`); docs living, undated
> - **URL:** https://aider.chat/2023/10/22/repomap.html ; https://aider.chat/docs/repomap.html ; https://aider.chat/docs/languages.html (source read from https://github.com/Aider-AI/aider: `aider/website/_posts/2023-10-22-repomap.md`, `aider/website/docs/repomap.md`, `aider/website/docs/languages.md`; `aider/repomap.py` checked for the ranking method)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ blog post and both docs pages read in full from the repository; `repomap.py` only grepped for the ranking code
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (Apache License 2.0)

## Summary
Aider gives the model a **repository map**: a compact list of the repo's files with the key classes, functions and signatures defined in each, showing only the critical lines of each definition. The map is built with **tree-sitter**: per-language `tags.scm` queries extract definitions and references from the syntax tree; a **graph ranking** over files (nodes) and their dependencies (edges) selects the most-referenced identifiers that fit a token budget (`--map-tokens`, default 1k), weighted towards files and identifiers in the current chat. The post frames large existing codebases as three problems (find the code to change, understand how it relates to the rest, make the change) and says models were good at the third once given the first two. Tree-sitter replaced an earlier ctags map and gives multi-language coverage from one pip-installable package; adding a language mostly means finding its `tags.scm`.

## Detailed notes

### The problem (blog post)
- Self-contained tasks are easy for models; real code depends on other files. For complex changes in a larger, pre-existing codebase you must (1) find the code to change, (2) understand how it relates to the rest, (3) make the change. The post targets (2), "code context".
- Sending the whole codebase does not fit the context window; hand-picking files works but whole files waste context ("GPT doesn't need to see the entire implementation of BarLog"), and the goal is to reduce manual work.

### The repo map
- Sent with each change request: the files in the repo, the key symbols defined in each, and the critical lines of each definition (an example shows `class Coder` with method signatures, elided bodies marked with `⋮...`).
- Benefits: the model sees APIs from everywhere in the repo, often enough to use a module from signatures alone; if it needs more, it uses the map to ask for specific files, which aider adds to the chat.

### Optimising the map
- For large repos even the map is too big, so aider sends only the most relevant portions, chosen by **graph ranking** on a graph where files are nodes and edges connect files with dependencies. The current docs say the budget (`--map-tokens`, default 1k) is adjusted dynamically and can expand "significantly" when no files are in the chat and aider needs to understand the entire repo.
- Only the most important identifiers (most often referenced elsewhere) are shown.
- `repomap.py` uses networkx PageRank with a personalisation vector that boosts files already in the chat, files mentioned, and path components matching identifiers mentioned in the conversation.

### Using tree-sitter
- Tree-sitter parses source into an AST; from it aider finds where functions, classes, variables and types are defined and where they are referenced, and uses both to rank identifiers.
- It replaced a ctags-based map: richer output (full signatures), many languages through one Python package installed with aider, no separate `universal-ctags` install, and a foundation for future work such as automatically finding the code to change (then still manual via `/add`).
- Aider uses modified `tags.scm` query files from the official tree-sitter grammars (each credited with its license, mostly MIT).

### Supported languages (docs)
- Aider works with most mainstream languages because models know them; it adds **linting** for many languages (runs after each edit, offers to fix syntax errors) and **repo maps** for a subset. The generated table marks repo-map support on 63 language/extension rows as cloned.
- To add repo-map support for a language: find or create its tree-sitter `tags.scm`; parsers come pre-packaged from `tree-sitter-language-pack`.

## Key quotes
1. "making complex changes in a larger, pre-existing codebase is much more difficult, for both humans and AIs." (blog post, intro)
2. "aider sends GPT a **concise map of your whole git repository** that includes the most important classes and functions along with their types and call signatures." (blog post)
3. "Tree-sitter is used by many IDEs, editors and LSP servers to help humans search and navigate large codebases." (blog post)
4. "To build a repo map, aider needs the `tags.scm` file from the given language's tree-sitter grammar." (Supported languages)
5. "It only includes the most important identifiers, the ones which are most often referenced by other portions of the code." (Repository map docs)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Uber grounds agents in a code/knowledge graph (S-029) | Aider shows a lightweight, local, multi-language version: a syntax-level reference graph ranked per task, no server or index service | ✅ consistent (smaller-scale variant) |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase.** A tree-sitter repo map (top-ranked symbols per file within a token budget) is a cheap, deterministic first artefact for onboarding any repo in any supported language: generate it, store it with the onboarding PR, and let the assessment skill reason over it instead of reading files blindly. Ranking by inbound references directly surfaces a large codebase's core abstractions.
- **(b) Declaring stacks and apps as code.** Nothing to declare per language beyond a grammar and a `tags.scm` query, so code-intelligence support can be a pack asset (queries per language), not framework code.
- **(c) Sharing context across apps.** The same map can be built over several repos or app folders and concatenated, giving a shared, budgeted "API surface" view of cooperating apps (a client sees the server's handlers and types) without loading their code. Personalisation by the current task keeps it focused.
- **(d) Staying stack-agnostic.** Tree-sitter covers many languages with one engine and degrades gracefully (no map for a language just means no map, the agent still works); this is the right fallback layer beneath heavier, per-language semantic tools such as LSP (S-244) and SCIP indexes (S-245).
- **Fit with `.factory/`:** expose it as a tool or skill in a core pack (`core:repo-map`), with the token budget as a Runner/Agent setting bounded by Policy ceilings.
