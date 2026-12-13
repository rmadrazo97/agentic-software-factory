# The factory never changes its own rules

The factory can change almost anything in an app, but not the files that control the factory, the tests GitHub runs or who must approve.

| Files | What happens |
|---|---|
| `.factory/`, `.github/`, `CODEOWNERS`, agent settings such as `.claude/` and `.mcp.json`, `.gitmodules`, and paths the owner blocked | The whole step is refused. A person makes this part of the change |
| `AGENTS.md`, `context/`, skills, lists of outside packages, container files, package settings | The factory may change them. A person always reviews, whatever the size |
| Everything else | The factory may change it, under the app's normal review rules |

- **In a plan:** don't ask whether the factory may edit a file in the second row. It may. For the first row, say which part a person has to do.
- **One exception in the second row:** an automatic security fix of an outside package may merge by itself, in a repository where the owner allowed that.
- **Why:** a fooled agent must not be able to loosen the checks on its own work.

Sources: `core/packages/api/src/paths.ts` (the full lists), `packs/core/kit/change.md`, `core/packages/service/src/gates/watch-fix.ts` (the exception), `docs/values/README.md` (values 5 and 6).
