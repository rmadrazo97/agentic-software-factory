# Security: what holds, and what is still open

From the security review of 2026-12-12 (design only, except where it says "today"). Full rules: `docs/security/README.md`. When an item is fixed, remove it here in the same pull request.

## Rules that must keep holding
- A person approves every change on GitHub, for one commit. Any push ends that approval. The App never gets a bypass.
- No model decides a gate: not a merge, not whether an approval still counts, not its own risk rating.
- Nothing runs the app or writes code for a request nobody accepted.
- The publisher refuses a step that adds a likely secret, for every kind of step.
- The service never changes `.github`, `.factory`, `CODEOWNERS` or the other protected paths.
- The CLI token alone cannot `adjust`, `cancel`, `answer` or take over a run: the service refuses those CLI decisions without a verified GitHub sign-in, and accept binds its own. The CLI token alone may still read, and kill or pause as the local break-glass.
- The read screens (pipeline, skills, agents) show charter, prompt and skill text as data only: masked, cut, refused on hidden text, never followed or run.

## Open today
- **The secret rules know eight kinds of key** and secret file names. A password or an unusual token passes. GitHub's own push protection is each customer's setting; `factory doctor` does not check it yet.
- **Names count for new files only.** A value added to a `.env` the repo already tracks passes unless it matches one of the eight kinds.
- **A file that only mentions a private key's header** (a detector, a document) is refused when text after that header changes. It errs on the safe side and fixtures cannot exempt it.
- **Two small pushes skip the check:** the curator's and the lessons' pull requests (`context/curator.ts`, `learn/propose.ts`). The service writes their text itself.
- **Two approved changes can break each other.** Each is tested alone; the test run on main is what shows it.
- **A lockfile can go back to an old version with a known weakness.** The check blocks malicious and very new versions only.
- **Evidence from the build sandbox is not proof.** The builder writes the test and controls that sandbox. Only CI on the commit counts.
- **Request text can carry instructions,** and triage's rewording does not remove them. Later steps must treat a brief as data.
- **The bare CLI token still acts as the owner** for `request`, `retry`, `close`, `resume`, `onboard`, `replay`, `undo` and `settingsPropose`, and `kill` and `close` cover most of what `cancel` does. `answer` is also open on the Slack DM and MCP doors, where the door token or session answers as the owner. Later steps of the GitHub sign-in plan move these to GitHub roles.

## Solve before building these
- **Remote MCP door:** a token per person from the factory, HTTPS, limits, and no agent-written text by default. The person's chat app may also hold their mail.
- **Approve, accept or undo from chat or the console:** needs its own reason to merge and its own decision. Decision 24a covers accept, adjust and cancel only.
- **Blueprints that run the engine:** the service, not the file, decides what a blueprint may do (read, change, ship). A file must not be able to give itself the right to ship, skip the review, or rename a builder so it checks its own work.
- **Agents proposing blueprints or prompts:** list the protected files first, including prompts shared with the security check.
- **Planning before the accept:** read-only, no credential, no network beyond the model.
- **Pictures, video and documents as evidence:** serve them from a separate origin, limit size and length, and never keep them on a public repo.
- **Review of pull requests from outsiders:** never from a fork.
