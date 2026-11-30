# F-018: Context and company knowledge — Markdown in the client's git, learned only through reviewed changes

> **Finding** · **ID:** F-018 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q2 (context), Q9/Q10 (company knowledge) · **Sources:** S-246, with F-001, F-005, F-010, F-015; ideas I-027, I-028, I-033, I-034 · **Feeds:** [context design](../../docs/context/README.md)

## Conclusion
Context is Markdown in the client's git and nothing else. Agents draft it by pull request, and owners certify it by merging. Anyone with a level can **ask** through any door: CLI, MCP or chat. Answers quote certified context files and the service checks every quote; app context is shown only if the asker can read that repo. Context **learns** only through reviewed changes:
- the lesson goes in the run's own pull request
- runs raise gaps as requests
- one scheduled skill proposes refreshes and removals from counts the service computes, in a lane capped at one open pull request

There is no memory store, so security's rule holds: nothing outlives a sandbox except its pull request or a raised request (F-015). Database knowledge is a schema-only context file in the repo that owns the data. The Auto Ontology pack (S-246, I-033) is deferred.

## Revision (2026-11-30): the knowledge factory
At the owner's request, Harrison Chase's "knowledge factory" model is included in our own safe terms [S-517 to S-522]:
- **Three kinds of knowledge:** skills, domain knowledge, and data-access guidance. Data files are read, never queried.
- **One curator** (`core:context-review`) per repo. It makes small edits rather than rewrites [S-521].
- **Users of knowledge only flag;** the run's own pull request keeps its lesson.
- **A suggestion counts as checked only with a service-checked quote.**
- **An optional `stale_after` label** triggers a refresh proposal.
- **Contradictions:** the narrower file wins and the loser is flagged.
- **Exports from Slack or Notion** enter as requests, so they get the masking and hidden-text checks.
- **Start with one recurring workflow.**

## Changelog
- 2026-11-30: revised with the knowledge-factory concepts after three Fable reviews.
- 2026-11-29: created from the context design and three Fable reviews, checked against the framework values (ADR-0005).
