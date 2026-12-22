# The owner says yes, or sets the rule that does

By default a person says yes twice: to the plan before anything is built, and to the finished change before it is merged.

- **The owner can relax this in the settings file,** by a change a person merges. Then requests that match a standing rule may start without a yes, and low-risk changes may merge by themselves in a repository the owner marked for that. Both are off until set.
- **Still always a person:** large requests that are split up, setting up a new app, an undo, and the files in the second row of `context/decisions/0001-what-the-factory-may-change.md`, with the one exception named there.
- **The factory can raise a risk rating, never lower it.** Sign-in, payments, data, secrets and infrastructure count as high.
- **Where a yes to the plan counts:** always on the command line; from the web console unless the owner turned that off; as a comment on the issue if the owner turned that on. An undo is accepted on the command line only.
- **Where a yes to the finished change counts:** a GitHub review of the pull request's head, made on github.com or from the console on this computer (it sends the person's own review). Never from the command line, MCP or chat. The factory then merges as it would for a review made on github.com; with `access.fromGitHub` on, GitHub's ruleset decides whose approval counts.

Sources: `docs/decisions/README.md` (decisions 24a, 68, 75, 96 and 102), `docs/getting-started/08-work-like-a-team.md` (section 4), `core/packages/api/src/decision-doors.ts`, `core/packages/service/src/intake/auto-accept.ts`, `core/packages/service/src/gates/auto-merge.ts`.
