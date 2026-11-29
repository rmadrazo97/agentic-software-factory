# agentic-software-factory

Design record for an agentic software factory framework, used to deliver software engineering consulting services.

> **Status: design phase.** No implementation until the full system design is complete.

**Values:** every design follows the nine [framework values](docs/values/README.md) ([ADR-0005](docs/adr/0005-framework-values.md)).

## Design process

| Phase | Topic | Document | Status |
|---|---|---|---|
| 0 | Research (ongoing, runs alongside design) | [research/](research/) | Sources verified; [findings](research/findings/), [agenda](research/STATUS.md) |
| 1 | Vision & positioning | [docs/01-vision.md](docs/01-vision.md) | Draft for review |
| 2 | Actors & engagement journeys | `docs/02-actors-and-journeys.md` | Not started |
| 3 | Factory operating model (stages, gates, artifacts) | `docs/03-operating-model.md` | Not started |
| 4 | Agent architecture (roles, specs, skills, loops) | `docs/04-agent-architecture.md` | Not started |
| 5 | Platform & technical architecture | `docs/05-platform-architecture.md` | Not started |
| 6 | Quality, governance, security & risk | `docs/06-governance.md` | Not started |
| 7 | Commercial model | `docs/07-commercial-model.md` | Not started |
| 8 | Decisions (ADRs) & roadmap | [docs/adr/](docs/adr/), `docs/08-roadmap.md` | ADR-0001, ADR-0002 accepted |

## Repository layout

```
research/   evidence: inbox → sources (S-NNN) → ideas (I-NNN) → findings (F-NNN); see research/README.md
docs/       design: vision, operating model, architecture, ADRs; cites research findings
```
