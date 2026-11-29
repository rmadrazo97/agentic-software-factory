# 00 — Research

Everything we learned before designing, organized from **broad → deep → distilled → status**.

```
00-research/
├── README.md                     ← you are here
├── 01-landscape/                 BROAD: who is doing what (talks, case studies, platforms, theory)
│   ├── 01-talks-and-presentations.md
│   ├── 02-enterprise-case-studies.md
│   ├── 03-platforms-and-repositories.md
│   ├── 04-frameworks-and-guides.md
│   ├── 05-theory-risks-and-reference-architecture.md
│   └── 06-source-matrix.md
├── 02-deep-dives/                DEEP: one topic per document
│   ├── economics/
│   │   └── roi-and-maintenance-economics.md
│   ├── agent-design/
│   │   ├── agent-specs-and-constitution.md
│   │   └── skill-authoring-and-lifecycle.md
│   ├── delivery-workflow/
│   │   └── git-and-version-history.md
│   └── observability-and-learning/
│       ├── production-tracing.md
│       └── living-context-and-trace-sweeps.md
├── 03-synthesis.md               DISTILLED: thesis, concept map, principles, decisions, gaps
├── 04-research-status.md         STATUS: what's complete, what needs clarification, verified corrections
└── sources/                      PRIMARY: 44 records of the original talks, posts, papers, platforms
    ├── talks/  ├── engineering-posts/  ├── guides-and-research/  └── platforms/
```

## How to read it

1. **Short on time:** read [03-synthesis.md](03-synthesis.md), then [04-research-status.md](04-research-status.md).
2. **Checking a claim:** look it up in [04-research-status §3](04-research-status.md) (verified corrections), then open the primary record in [sources/](sources/README.md).
3. **Designing a specific plane:** use the map below.

## Map: sources → factory planes

The six planes are defined in [03-synthesis §2](03-synthesis.md).

| Plane | Primary sources |
|---|---|
| 1. Intake | landscape/05 §3 · deep-dives/economics §3 |
| 2. Control | deep-dives/agent-design/* · landscape/01 §3 (Warp) |
| 3. Execution | deep-dives/delivery-workflow/git · landscape/02 (Stripe, Ramp, Anthropic) |
| 4. Verification | deep-dives/economics §2 · deep-dives/delivery-workflow/git §4 · landscape/04 §1 (Osmani) |
| 5. Observability & learning | deep-dives/observability-and-learning/* · landscape/04 §2 (Langfuse) |
| 6. Governance & security | landscape/05 §2–3 · deep-dives/agent-design/skill-authoring §6 |
| Economics (cross-cutting) | deep-dives/economics/* · landscape/02 §4 (Uber) |

## Conventions

- **All documents are in English.** Source content is preserved. Formatting is standardized: one H1 per file, numbered `##` sections per file, real Markdown tables. Each file starts with a **source card** giving its type, coverage, overlaps and reliability notes.
- The landscape files come from your comprehensive source index (Google Doc), translated, split by theme and renumbered. References use the form `landscape/NN §k`: file number and section within that file.
- **Our own analysis lives only in `03-` and `04-`.** Source files are never edited to add opinions.
- `01-landscape/` and `02-deep-dives/` are **secondary**: AI-assisted syntheses you provided, kept as-is. `sources/` holds the **primary** records. Where they disagree, the primary record wins. See [04-research-status §3](04-research-status.md) before quoting any number to a client.
