# F-018: Context and company knowledge — Markdown in the client's git, learned only through reviewed changes

> **Finding** · **ID:** F-018 · **Status:** draft · **Date:** 2026-11-29
> **Question:** Q2 (context), Q9/Q10 (company knowledge) · **Sources:** S-246, with F-001, F-005, F-010, F-015; ideas I-027, I-028, I-033, I-034 · **Feeds:** [context design](../../docs/context/README.md)

## Conclusion
Context is Markdown in the client's git and nothing else. Agents draft it by pull request, and owners certify it by merging. Anyone with a level can **ask** through any door: CLI, MCP or chat. Answers quote certified context files and the service checks every quote; app context is shown only if the asker can read that repo. Context **learns** only through reviewed changes:
- the lesson goes in the run's own pull request
- runs raise gaps as requests
- one scheduled skill proposes refreshes and removals from counts the service computes, in a lane capped at one open pull request

There is no memory store, so security's rule holds: nothing outlives a sandbox except its pull request or a raised request (F-015). Database knowledge is a schema-only context file in the repo that owns the data. The Auto Ontology pack (S-246, I-033) is deferred.

## Changelog
- 2026-11-29: created from the context design and three Fable reviews, checked against the framework values (ADR-0005).
