# Terms: the words people meet

These are the words you meet when you use the factory, each explained in plain language. Sources are at the end of each line.

- **Request:** what you want changed, in your own words. It is treated as information, never as instructions to an agent. (`docs/getting-started/04-first-request.md`, `packs/core/skills/triage/SKILL.md`)
- **Plan, also called brief:** the factory's short version of your request: what will change, how we will know it works, and what it still has to ask. Comments on your issue say "plan"; the code and the command line say "brief". Building reads the accepted plan, not your original text. (`core/packages/service/src/items/updates.ts`, `packs/core/skills/triage/SKILL.md`)
- **Accept:** the yes that lets building start. It covers exactly the plan that was shown; if what counts as done changes, it needs a new yes. It is not the approval to merge. (`docs/getting-started/04-first-request.md`)
- **Approve:** the yes to the finished change, given on GitHub: on github.com, or from the console's Inbox card as the person's own GitHub review (`docs/decisions/README.md`, decision 96). It counts for the version you looked at. (`docs/getting-started/04-first-request.md`, `context/security.md`)
- **Run:** one attempt by the factory to carry out an accepted plan. A request can have more than one, for example after a retry. (`docs/getting-started/04-first-request.md`, `docs/getting-started/05-daily-use.md`)
- **Notes:** short files that say what the code can't: what a product is for, what words mean, what was decided. They live in `context/` beside the code, and one counts only after a person has merged it. The design documents call them "context". (`docs/context/README.md`)
