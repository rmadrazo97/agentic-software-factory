# Documentation

This index sends you to the one page you need. Start with the first table; the deep docs below it explain why the factory is built the way it is.

## Start here

| Page | Answers | Read time |
|---|---|---|
| [Quickstart](quickstart.md) | How do I run a local factory and ship one request? | 8 min; an hour to follow |
| [How it works](how-it-works.md) | What happens between a request and a merge? | 5 min |
| [Architecture](architecture.md) | What are the parts, and how do they connect? | 7 min |
| [Using it](using-it.md) | Which door do I use, and for what? | 7 min |
| [Configuration](configuration.md) | Where does each setting live, and how do I change it? | 5 min |
| [Security model](security-model.md) | What can an agent reach, and what does local mode switch off? | 3 min |
| [Roadmap](../ROADMAP.md) | What comes next, and how sure is each item? | 4 min |
| [Contributing](../CONTRIBUTING.md) | How do I build, test and send a change? | 5 min |

## Run and operate

- [Step guides](getting-started/README.md): install, onboard a repo, start a new project, first request, daily use, optional modules and deploy, one guide each.
- [Operator runbook](../core/README.md): every setup step, host file, port and restart rule.
- [Troubleshooting](getting-started/troubleshooting.md): known failures and their fixes.

## Why it is built this way

- [Vision](01-vision.md): the problem, the idea and the hard lines.
- [Values](values/README.md): nine rules, each with a yes-or-no review test.
- [Architecture decision records](adr/): the five choices the design rests on.
- [Decision log](decisions/README.md): every smaller decision, with its reason.
- [Operating model](03-operating-model.md): the stages and gates every item passes.

## Design records by topic

Each folder below is a design record. It may lag the code.

| Folder | Topic |
|---|---|
| [architecture/](architecture/README.md) | The target design and its diagrams |
| [runtime/](runtime/README.md) | Sandboxes, the loop and the runtime base |
| [factory-as-code/](factory-as-code/README.md) | Every file in `.factory/` |
| [ofs/](ofs/README.md) | The Open Factory Spec format |
| [context/](context/README.md) | The context management system: notes agents read, and how they learn |
| [identity/](identity/README.md) | Credentials, tokens and the proxy |
| [security/](security/README.md) | Threats, invariants and isolation |
| [console-v2/](console-v2/) | Console screens and the plan to operate from the console |

## Research

Every design rule traces back to evidence. [The research workspace](../research/README.md) explains the workflow, and [the findings index](../research/findings/README.md) lists every conclusion.

```mermaid
flowchart LR
  S[Source] --> I[Idea]
  I --> F[Finding]
  F --> D[Design doc]
  D --> X[Decision]
  X --> C[Code]
```

A source is one article, talk or paper. An idea is a point worth keeping. A finding is a conclusion that cites both. Design docs cite findings, decisions cite design docs, and pull requests cite decisions.

## One rule

Where a design record and a page in "Start here" disagree, the code and the "Start here" page win.

## Read next

- [Quickstart](quickstart.md)
- [How it works](how-it-works.md)
- [Roadmap](../ROADMAP.md)
