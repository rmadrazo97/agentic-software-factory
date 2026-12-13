# Big requests are split into changes that ship on their own

A request with several separate parts becomes one to five smaller changes, and each needs its own yes before it is built.

- The factory first writes the split as files under `specs/`. Merging those files creates the smaller requests; nothing is built before that.
- The parts are numbered in the order they should merge, and each must work on its own.
- **In a plan:** don't ask "one change or several?". Several separate changes is the route `program`; one change that needs design first is `spec`.

Sources: `packs/core/skills/triage/SKILL.md`, `packs/core/skills/spec/SKILL.md`, `core/README.md` (section 5.2).
