# Review C — real world and safety — context draft v0

> 2026-11-29 · against [v0](v0.md) and the [values](../../values/README.md)

**Values tests:** 1–4, 6, 7 yes · **5 no** (B1–B5) · **8 no** (B6, B7) · 9 yes, with a gap (D5).

## Blockers

**B1. `ask` reads more than the asker may.** Identity: Policy bounds reads, "not the requester's own repo access". A support person with Propose on app A gets answers from A's code and every `readers` app, where they hold no level.
*Fix:* `ask` mounts context paths only (`AGENTS.md`, `context/**`), only for apps where the asker holds a level. Open question 4: no.

**B2. Chat identity is unproven.** Accept refuses a chat click (security 5); `ask` trusts one.
*Fix:* chat `ask` needs a chat account linked to a forge or IdP login. Otherwise nothing.

**B3. Private items leak through learning.** `core:context-review` reads traces and review outcomes, including private security items (Ship only). "Billing lacked an owner check" lands in context everyone reads.
*Fix:* the service gives schedule runs no private items or their pull requests. A fixed filter, not skill prose.

**B4. The schema is itself sensitive.** `context/data/` in the control repo (`readers: ["*"]`) gives every member and every run the table list and `personal` marks. Schema-only exports still carry column comments, enum values and customer-named tables.
*Fix:* data context lives in the owning app's repo. The pack's pull request lists comments and enum values for the owner to strike.

**B5. Nothing masks what `ask` and learning publish.** The signals mask covers commit messages and pull-request text only. A lesson quotes a customer's email into certified context; an answer repeats a committed connection string; a pasted question enters the run log and a raised gap.
*Fix:* apply the existing mask to added lines in context paths, `ask` replies and stored questions. A raised gap carries the masked question only.

**B6. Citations are model output.** A founder acts on a fluent wrong answer with a real-looking `path@commit`. "It does not guess" is a prompt.
*Fix:* each claim carries a verbatim quote; the service checks it exists at `path@commit` in the mount and drops claims that fail. None left means "not found".

**B7. Learning PRs starve real work.** Refresh, review and prune share `maxOpenPRs`. A founder who never reviews fills it with context PRs; features stop.
*Fix:* one open context pull request per repo, updated in place, 20 changed lines at most; the skill closes it after 30 unreviewed days.

## Fix, not blocking

- **D1. Poison in a feature PR.** The "changes what agents read" label must mark any pull request touching never-auto-merge paths. Each learned line names its source author; non-member sources are marked.
- **D2. Wrong certified context.** One rule: code wins; on conflict the run follows the code and raises a gap. The service, not the skill, adds the stale note to `ask` replies.
- **D3. Cost.** `ask` has no cap: one chat loop drains the model key and queues builds. Fixed default: 20 per person per day. Schedule lanes skip when nothing merged since the last run.
- **D5. When we leave.** `ask` and the lanes stop; files rot silently. Hand over a ten-line git script that lists stale files. Verify the Auto Ontology export format before selling it.

## Defaults per size

| | Solo | Startup | SMB |
|---|---|---|---|
| `ask` | Context only | Context only, own apps | Same |
| Review lane | **Off**; lessons ride in feature PRs | Weekly, one PR | Weekly, one PR per app |
| Refresh | In the feature PR that touches `covers` | Weekly | Weekly |
| Unreviewed context PR | n/a | Closes at 30 days | Same; digest names the owner |
| Data context | Off | App repo, owner certifies | App repo, data owner; Presidio if regulated |
| `ask` cap | 20 a day | 20 per person a day | Same |
| Exit | Stale script | Stale script | Stale script; export verified |
