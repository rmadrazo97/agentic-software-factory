# Open design items to close (2026-11-29)

Owner's instruction: close the open subjects; keep the main idea, **simplicity and lightness**. Business questions (launch order, team, IP, naming, discovery process, rates) stay with the owner and are out of scope here.

| # | Item | Where | Current lean |
|---|---|---|---|
| 1 | Accept ADR-0004 (factory as code) as written, incl. MCP pins deferred, `extends` replace-only one level, git-only packs with a source allowlist (unsigned) | docs/adr/0004-factory-as-code.md, docs/factory-as-code/README.md | Accept |
| 2 | Readiness level criteria in onboarding §4: right defaults? | docs/onboarding/README.md | — |
| 3 | History analysis default `aggregates` | docs/onboarding/README.md §2 | Keep |
| 4 | Agent-raised fixes never auto-merge | docs/agent-requests/README.md | — |
| 5 | Solo triage of agent-raised items: us (Line A) for 30 days, then the founder | docs/agent-requests/README.md | — |
| 6 | Forge access only in the service (harness cannot push or use `gh`) | docs/identity/README.md | — |
| 7 | No production credentials for runs in v1 | docs/identity/README.md | — |
| 8 | GitHub only in v1; GitLab/Bitbucket later | docs/identity/README.md | — |
| 9 | Solo secrets as plain Compose secrets | docs/identity/README.md | — |
| 10 | D1 autonomy level / maturity ladder | research/STATUS.md §3, F-005, F-006 | Governed, with a ladder |
| 11 | D3 harness build vs adopt | ADR-0003 | Answered? |
| 12 | D5 sandbox substrate | F-011, docs/runtime | Answered? (runtime is being reviewed separately) |
| 13 | D6 observability stack (OTel-native) | F-001, research/STATUS.md | — |
| 14 | D7 control repo per client vs shared core + overlays | F-009, spec (overlays dropped) | — |
| 15 | Verdicts on candidate ideas I-001 to I-034 (adopt / reject / keep candidate) | research/ideas/README.md and the I-*.md cards | Many are already used by findings |

Runtime open questions (DBOS vs plain Postgres; rent vs run sandboxes; proxy integration from identity) are closed by the runtime reviews, not here.
