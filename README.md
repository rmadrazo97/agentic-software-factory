# agentic-software-factory

Design record for an agentic software factory framework, used to deliver software engineering consulting services.

> **Status: design phase.** No implementation until the full system design is complete.

**Values:** every design follows the nine [framework values](docs/values/README.md) ([ADR-0005](docs/adr/0005-framework-values.md)).

## Design process

| Phase | Topic | Document | Status |
|---|---|---|---|
| 0 | Research | [research/](research/) | **Complete** (2026-11-30): 549 sources, 28 findings, every scope item green; [designs](docs/), [decision log](docs/decisions/README.md), [architecture](docs/architecture/README.md) |
| 1 | Vision & positioning | [docs/01-vision.md](docs/01-vision.md) | v1 |
| 2 | Actors & engagement journeys | [docs/02-actors-and-journeys.md](docs/02-actors-and-journeys.md) | Draft v0 |
| 3 | Factory operating model (stages, gates, artifacts) | [docs/03-operating-model.md](docs/03-operating-model.md) | Draft v0 |
| 4 | Agent architecture (roles, specs, skills, loops) | `docs/04-agent-architecture.md` | Not started |
| 5 | Platform & technical architecture | `docs/05-platform-architecture.md` | Not started |
| 6 | Quality, governance, security & risk | `docs/06-governance.md` | Not started |
| 7 | Commercial model | `docs/07-commercial-model.md` | Not started |
| 8 | Decisions (ADRs) & roadmap | [docs/adr/](docs/adr/), [decision log](docs/decisions/README.md), `docs/08-roadmap.md` | ADR-0001 to ADR-0005 accepted; decisions 1–47 |

## Repository layout

```
research/   evidence: inbox → sources (S-NNN) → ideas (I-NNN) → findings (F-NNN); see research/README.md
docs/       design: vision, operating model, architecture, ADRs; cites research findings
```
