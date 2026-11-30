# How Claude Code works in large codebases: Best practices and where to start

> **Source record**
> - **ID:** S-231
> - **Author / org:** Anthropic (Claude blog; acknowledgements credit the Applied AI team; no individual author named)
> - **Type:** article
> - **Date:** 2026-05-14
> - **URL:** https://claude.com/blog/how-claude-code-works-in-large-codebases-best-practices-and-where-to-start
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 partial: read through a fetch tool that returned a structured summary plus quotes, not the raw page; the summary table of harness components was described but not reproduced.
> - **Cited in:** —
> - **Agenda:** Q2
> - **Content policy:** notes only (copyrighted), short quotes

## Summary
Part of a "Claude Code at scale" series, the article addresses multi-million-line monorepos, decades-old legacy systems and architectures spread over dozens of repositories. It argues that Claude Code navigates code with live agentic search (filesystem traversal, grep, following references) rather than a prebuilt embedding index that can go stale, so results depend on how well the codebase is made legible to the agent. It names the harness extension points in build order (CLAUDE.md, hooks, skills, plugins, MCP servers, plus LSP and subagents), three configuration patterns seen in successful deployments, and ownership models for rollout. It is first-party guidance from field deployments, without metrics.

## Detailed notes

### Navigation
- Agentic search on a live local copy vs RAG indexes that go stale as engineers commit; the trade-off is that agentic search needs good starting context, so setup quality matters.

### The harness (extension points, roughly in build order)
- `CLAUDE.md` (root for the big picture, subdirectory files for local conventions); hooks (deterministic; Stop hooks propose CLAUDE.md updates, start hooks load team context, lint/format enforced by hooks rather than instructions); skills (progressive disclosure, can be path-scoped, e.g. to a payments service); plugins (bundle skills, hooks, MCP configs; distributed through managed marketplaces); MCP servers (internal tools, data, APIs).
- LSP integrations called one of the highest-value investments for multi-language codebases; subagents used read-only to map a subsystem and write findings to a file for the main agent.

### Three configuration patterns
1. **Make the codebase navigable:** lean layered CLAUDE.md; initialize in subdirectories, not the root; scope test/lint commands per subdirectory; deny rules for generated and third-party code; a top-level codebase map or @-mentions for unconventional layouts; LSP for symbol search.
2. **Maintain configuration as models evolve:** instructions and compensating hooks written for an older model can constrain a newer one (example: a Perforce hook made redundant by native support); review every three to six months and after major releases.
3. **Assign ownership:** successful rollouts did infrastructure work before broad access, often under developer experience/productivity; an emerging "agent manager" role; at minimum a single DRI owning settings, permissions, the plugin marketplace and CLAUDE.md conventions.

### Rollout advice
- Build plugins, MCP servers and the CLAUDE.md hierarchy before broad access; centralize bottom-up enthusiasm through a curator; start with approved skills, mandatory review of AI-generated code and limited access; form cross-functional working groups (engineering, infosec, governance) early.
- Examples (unnamed companies): a retailer's skill connecting Claude to an internal analytics platform, shipped as a plugin; an enterprise software company deploying LSP org-wide before rollout for C/C++; teams with plugins and MCPs ready on day one.
- Polyrepo: acknowledged (dozens of repositories, legacy code without a shared root) but no dedicated strategy; harder cases deferred to later installments.

## Key quotes
1. "Claude Code navigates a codebase the way a software engineer would" (navigation section)
2. "The harness matters as much as the model" (section heading)
3. "Initializing in subdirectories, not at the repo root." (pattern 1)
4. "Bottoms-up adoption generates enthusiasm but can fragment without someone to centralize what works." (ownership)
5. "the minimum viable version is a DRI: one person with ownership over the Claude Code configuration" (ownership)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| Accountable human per work item (F-003) | Extends the idea to the configuration itself: one DRI or a team owns settings, plugins and instruction conventions | ✅ consistent (new angle) |
| Uber grounds agents in a code graph (S-029) | Anthropic prefers live agentic search plus LSP over a prebuilt index, while noting advanced teams expose structured search as an MCP tool | ⚠️ different emphasis |

## Relevance to our framework
- **(a) Assessing/onboarding an existing codebase:** gives an onboarding order we can encode as a skill: legibility first (layered instruction files, exclusions, per-area commands), then LSP per language, then a codebase map when layout is unconventional, then distribution as a pack. A read-only "mapper" subagent writing findings to a file is a good first step of an assessment.
- **(b) Declaring stacks and apps as code:** per-area test/lint commands belong next to each app; the factory manifest should reference them, not restate them.
- **(c) Sharing context across apps:** central curation (plugins/packs, MCP over code search) is the mechanism; our Pack kind plus a named owner matches it.
- **(d) Stack-agnostic:** the guide is explicitly language-agnostic (C, C++, C#, Java, PHP called out); stack specifics live in LSP plugins and skills.
- **Fit with `.factory/`:** add a scheduled "config review" lane (every 3–6 months or after a model change) that proposes pruning instructions and hooks; require an owner for each pack.
