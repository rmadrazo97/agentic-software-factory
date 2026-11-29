# Research

The living research workspace for the software factory framework. Research runs **alongside** the design work in [`../docs/`](../docs/): it collects evidence, and the design docs cite its findings.

```
research/
├── README.md        ← how this works (you are here)
├── inbox.md         1. CAPTURE   links, pasted text and thoughts waiting to be processed
├── sources/         2. INPUTS    one record per source, ID S-NNN
│   ├── talks/  articles/  papers/  social/  platforms/      primary sources
│   └── ai-syntheses/                                        secondary (AI-generated) documents
├── ideas/           3. IDEAS     ideas you like (from sources or your own), ID I-NNN
├── findings/        4. OUTPUTS   reasoned conclusions that cite sources and ideas, ID F-NNN
├── STATUS.md        5. STATUS    coverage map, research agenda (open questions), pending items
├── SCOPE.md         SCOPE MAP    everything the factory covers, with a traffic light per item
├── desk.html        CONTROL PANEL  the visual Research Desk (published as a private claude.ai artifact)
└── tools/           build_desk.py regenerates desk.html from these files (research tooling, not framework code)
```

**Research Desk:** https://claude.ai/artifact/UAyrz3QCVXmdXDzbFqVPzJ (private to you). Home shows the design stages; the Research stage lists findings, ideas, open questions and all sources. Rebuild with `python3 research/tools/build_desk.py` and republish after each research change.

## The workflow

| Step | What happens | Where | Who |
|---|---|---|---|
| **1. Capture** | Drop anything interesting: a link, pasted text, a screenshot, a thought. Tag it with an agenda question (`Q1`…) if you know which one it serves | [inbox.md](inbox.md) | You (or tell Claude "add to inbox: …") |
| **2. Record** | Turn each inbox item into a **source record** from the [template](sources/_template.md): next free ID, notes, short quotes, and a check of any claims we already hold. Add it to the [catalog](sources/README.md) and remove it from the inbox | `sources/<type>/` | Claude ("process the inbox") |
| **3. Ideas** | When you like an idea, whether it came from a source or from you, capture it as an **idea card**. Mark it `liked`, `adopted` or `rejected` as your view firms up | `ideas/` | You decide; Claude drafts |
| **4. Findings** | When an agenda question has enough evidence, write or update a **finding**: conclusion first, every claim cited (`S-NNN`, `I-NNN`), then implications for the framework | `findings/` | Claude drafts ("write a finding on Q1"); you review |
| **5. Status** | Update the coverage map and the agenda: close answered questions, add new ones | [STATUS.md](STATUS.md) | Claude, with each change |
| **6. Design** | Design docs cite **findings and ideas**, never raw sources directly | [`../docs/`](../docs/) | Together |

```
inbox ──► sources (S) ──┬──► findings (F) ──► design docs (docs/, ADRs)
                        │        ▲
   your thinking ──► ideas (I) ──┘
```

## Rules

1. **IDs are permanent.** `S-`, `I-` and `F-` numbers are never reused or renumbered. Retired items stay, marked `superseded` or `rejected`.
2. **Primary beats secondary.** Talks, articles, papers, posts and platform docs are primary. The `ai-syntheses/` documents are secondary: never quote their numbers. See [F-002](findings/F-002-primary-source-verification.md).
3. **Sources stay faithful; opinions go in ideas and findings.** A source record describes what the source says. Our judgment lives in ideas and findings.
4. **This repo is public.** Source records hold paraphrased notes and at most 5 short quotes. Never commit full copyrighted text, even if you paste it. Full text is fine only where the license allows it (e.g. CC BY, MIT, Apache).
5. **Findings answer a question.** Each one starts from an agenda question in STATUS, states its conclusion first, and says what it changes in the design.
6. **Unverifiable sources get flagged, not dropped.** YouTube transcripts can't be fetched from the cloud environment; paste them to complete a 🟡 record.

## Current contents

| Area | Count | Index |
|---|---|---|
| Sources | 300 records | [sources/README.md](sources/README.md) |
| Ideas | 39 cards; 4 still candidates (see the [decision log](../docs/decisions/README.md)) | [ideas/README.md](ideas/README.md) |
| Findings | 13 | [findings/README.md](findings/README.md) |
| Agenda | Q1 to Q27 | [STATUS.md §2](STATUS.md) |

## Map: factory planes → key sources

The six planes are defined in [F-001 §2](findings/F-001-factory-synthesis.md).

| Plane | Primary sources |
|---|---|
| 1. Intake (forward pressure) | S-002 Horthy · S-013 Cognition (Slack-first) · S-022 Ramp security agents |
| 2. Control (factory-as-code, skills) | S-004, S-018, S-044 Warp · S-015 Osmani · S-029 Uber · S-042 Mastra |
| 3. Execution (sandboxes, harness) | S-027, S-011 Stripe · S-021 Ramp · S-016 Anthropic · S-013 Cognition · S-010, S-023 Ronacher · S-006, S-012 harness talks |
| 4. Verification (back pressure) | S-025 Spotify · S-015 Osmani · S-002 Horthy · S-031 SlopCodeBench · S-028 StrongDM · S-030 arXiv · S-026 Stanford CodeX |
| 5. Observability & learning | S-034 Langfuse · S-004, S-019 Warp · S-013 Cognition · S-033 beamnxw |
| 6. Governance & security | S-006 Chambers · S-030 arXiv · S-015 Osmani (approvals) · S-034 (hard-gates reply) |
| Economics & maturity | S-029 Uber · S-019 Warp · S-024 Willison · S-001 Cortex |
