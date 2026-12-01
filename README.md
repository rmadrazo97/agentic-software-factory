# agentic-software-factory

Design record for an agentic software factory framework, used to deliver software engineering consulting services.

> **Status: design complete (decisions 1–54); building the proof of concept.** The build follows the [PoC plan](docs/poc/plan.md) and the [roadmap](docs/08-roadmap.md). Code lives in `core/` and `packs/`. To run it on your own machine, start with [getting started](docs/getting-started/README.md).

**Values:** every design follows the nine [framework values](docs/values/README.md) ([ADR-0005](docs/adr/0005-framework-values.md)).

## Design process

| Phase | Topic | Document | Status |
|---|---|---|---|
| 0 | Research | [research/](research/) | **Complete** (2026-11-30): 549 sources, 28 findings, every scope item green; [designs](docs/), [decision log](docs/decisions/README.md), [architecture](docs/architecture/README.md) |
| 1 | Vision & positioning | [docs/01-vision.md](docs/01-vision.md) | v1 |
| 2 | Actors & engagement journeys | [docs/02-actors-and-journeys.md](docs/02-actors-and-journeys.md) | v1 |
| 3 | Factory operating model (stages, gates, artifacts) | [docs/03-operating-model.md](docs/03-operating-model.md) | v1 |
| 4 | Agent architecture (roles, specs, skills, loops) | `docs/04-agent-architecture.md` | Not started |
| 5 | Platform & technical architecture | `docs/05-platform-architecture.md` | Not started |
| 6 | Quality, governance, security & risk | `docs/06-governance.md` | Not started |
| 7 | Commercial model | `docs/07-commercial-model.md` | Not started |
| 8 | Decisions (ADRs) & roadmap | [docs/adr/](docs/adr/), [decision log](docs/decisions/README.md), [roadmap](docs/08-roadmap.md), [PoC plan](docs/poc/plan.md) | ADR-0001 to ADR-0005 accepted; decisions 1–54 |

## Repository layout

```
research/   evidence: inbox → sources (S-NNN) → ideas (I-NNN) → findings (F-NNN); see research/README.md
docs/       design: vision, operating model, architecture, ADRs; cites research findings
core/       the Factory Core (PoC v0.1 onward): service, CLI, MCP door, launcher, adapters
packs/      the core pack (role card, triage and verify skills, kit text)
```
