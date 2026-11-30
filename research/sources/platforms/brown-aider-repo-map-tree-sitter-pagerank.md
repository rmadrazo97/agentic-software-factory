# Aider repository map: "Repository map" docs + "Building a better repository map with tree sitter" (+ `aider/repomap.py`)

> **Source record**
> - **ID:** S-223
> - **Author / org:** Aider (Paul Gauthier, Aider-AI/aider)
> - **Type:** platform/repository: open-source docs, blog post and source (folder: `platforms/`)
> - **Date:** blog post 2023-10-22 (from its file name `2023-10-22-repomap.md` and URL); docs page undated; source read from `main`
> - **URL:** https://aider.chat/docs/repomap.html ; https://aider.chat/2023/10/22/repomap.html (sources read from https://github.com/Aider-AI/aider: `aider/website/docs/repomap.md`, `aider/website/_posts/2023-10-22-repomap.md`, `aider/repomap.py`)
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** ✅ docs page and blog post read in full; `repomap.py` ranking function read (lines ~370–560)
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes plus short quotes (repository licensed Apache-2.0; full text would be allowed, but notes suffice)

## Summary
Aider gives the model a compact **repo map** with every request: a list of files with their most important symbols (classes, functions, signatures, shown as the critical definition lines). Tree-sitter parses each file into an AST to extract definitions and references, which form a file graph (edges from referencing file to defining file). A personalised PageRank ranks definitions by how much they matter to the current chat, and the map is cut to a token budget (`--map-tokens`, default 1k, expanded when no files are in the chat). The map lets the model use existing APIs without seeing full files and decide which files to request next. It is cheap, deterministic, language-agnostic via tree-sitter query files, and cached on disk.

## Detailed notes

### The problem (blog)
- Changing a large existing codebase needs three steps: find the code to change, understand how it relates to the rest, make the change. Models are good at step 3 if given 1 and 2. The post focuses on step 2, "code context".
- Sending the whole repo does not fit; sending whole files wastes context; the model mostly needs to know *how to use* other modules, not their implementations.

### What the map contains (docs and blog)
- Files plus key symbols and their defining lines (elided with `⋮...`). Benefits: the model sees signatures from everywhere (often enough to use an API), and can ask for specific files, which aider offers to add to the chat.

### How it is built
- Tree-sitter (via pip-installable grammars) replaced an earlier universal-ctags map: richer signatures, many languages, no external install. Per-language `tags.scm` queries (adapted from tree-sitter grammar repos) mark definitions and references.
- Graph ranking: files are nodes; for each identifier defined in one file and referenced in another, an edge from referencer to definer. From `repomap.py`: edge weights are boosted ×10 for identifiers mentioned in the chat and for long snake/camel/kebab names (≥8 chars), reduced ×0.1 for `_private` names and names defined in more than 5 files, ×50 when the referencing file is in the chat; reference counts are square-rooted so frequent mentions don't dominate. PageRank is personalised toward chat files, mentioned files and paths matching mentioned identifiers. Rank is then distributed to (file, identifier) definitions; files already in the chat are excluded from the map.
- Token budget: default 1k; multiplied (default ×8) when no files are in the chat so the model can understand the whole repo.
- Tags are cached per file by modification time in `.aider.tags.cache.v*`; first scan of a large repo is slow "but only happens once".

### Future work named in the post
- Use tree-sitter plus the model to find which code needs to change (step 1) automatically; at the time users added files with `/add`.

## Key quotes
- "making complex changes in a larger, pre-existing codebase is much more difficult, for both humans and AIs." (blog, intro)
- "It only includes the most important identifiers, the ones which are most often referenced by other portions of the code." (docs, Optimizing the map)
- "Initial repo scan can be slow in larger repos, but only happens once." (`repomap.py` message)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| — | No prior claims about repo maps in our records | — |

## Relevance to our framework
- **(a) Assessing and onboarding an existing codebase:** a deterministic, model-free map (symbols + reference graph + ranking) is the cheapest first artifact for an unknown repo, and a good input to the generated `AGENTS.md`/architecture docs: "most-referenced definitions" approximate the core abstractions a newcomer must know.
- **(b) Declaring stacks and apps as code:** nothing to declare: language support comes from grammar query files, so a factory need not configure stacks to get a map.
- **(c) Sharing context across apps:** the same graph method works across repositories if definitions and references are resolved across app boundaries (e.g. a shared client library); a central map per factory instance, ranked per task, is a plausible shared-context service.
- **(d) Stack-agnostic:** tree-sitter covers dozens of languages with one algorithm; this is the stack-agnostic baseline, with LSP/SCIP or semantic trees (S-225) as richer per-language upgrades.
- **Fit with `.factory/`:** ship repo-map generation as a pack skill with a script (Agent Skills allow `scripts/`), not as framework code; expose it to agents via `tools:` if it runs as an MCP server. The token budget is a natural Runner/Agent setting bounded by Policy.
