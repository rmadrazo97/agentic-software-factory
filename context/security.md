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
- GitHub is the only access list. With `access.fromGitHub` off (the default) the configured owner is the only person who decides. With it on, a person's GitHub role on the app's repo decides app actions, and the role on the control repo decides factory-wide ones. The aim is that the control repo never opens an app; that does not hold yet (see "Do not turn `access.fromGitHub` on yet"). There are no users or levels kept in the factory.
- A role counts only for a confirmed collaborator. On a public repo GitHub answers `read` for any account, so `read` counts only when the collaborator check answers 204. The role comes from `user.permissions`, never from the legacy `permission` field or `role_name`.
- A change (a decision, run control, a request) reads the role live from GitHub. A read may reuse an answer for at most 60 s. If GitHub cannot be read, the action is refused. The owner's stop (`kill`, `pause`) from the CLI falls back to the door token after at most 5 s; the owner's stop from the console needs GitHub.
- A person's GitHub token only proves who they are. The sign-in App has no permission. The factory never acts with a person's token: runs, pushes and merges use the factory App. No GitHub user token goes into the VM, a prompt, a log or the database.
- The sign-in App's client secret stays on the console host, in a 0600 file. It is sent only to GitHub. `factory setup signin` asks for it and writes it; `factory login` and `factory logout` never read it, so `factory logout` deletes the local sign-in and cannot revoke it at GitHub.

## Open today
- **The secret rules know eight kinds of key** and secret file names. A password or an unusual token passes. GitHub's own push protection is each customer's setting; `factory doctor` does not check it yet.
- **Names count for new files only.** A value added to a `.env` the repo already tracks passes unless it matches one of the eight kinds.
- **A file that only mentions a private key's header** (a detector, a document) is refused when text after that header changes. It errs on the safe side and fixtures cannot exempt it.
- **Two small pushes skip the check:** the curator's and the lessons' pull requests (`context/curator.ts`, `learn/propose.ts`). The service writes their text itself.
- **Two approved changes can break each other.** Each is tested alone; the test run on main is what shows it.
- **A lockfile can go back to an old version with a known weakness.** The check blocks malicious and very new versions only.
- **Evidence from the build sandbox is not proof.** The builder writes the test and controls that sandbox. Only CI on the commit counts.
- **Request text can carry instructions,** and triage's rewording does not remove them. Later steps must treat a brief as data.
- **The bare CLI token still acts as the owner** for `request`, `retry`, `close`, `resume`, `onboard`, `replay`, `undo` and `settingsPropose`, and `kill` and `close` cover most of what `cancel` does. `answer` is also open on the Slack DM and MCP doors, where the door token or session answers as the owner. The MCP door now admits only the configured owner's session.
- **On a public control repo, any signed-in GitHub account is a reader.** The decision-60 level (owner Ship, control-repo writers Build, readers Propose) reads GitHub's legacy `permission`, which answers `read` for any account on a public repo, with no collaborator check. So that account counts as Propose, on every app: it may file a request and read `status`, `needsYou`, `config`, `digest`, `getStepInput`, `history` and `whoami`. This holds with `access.fromGitHub` off too, and it is live on this install, whose control repo is public. Today it is reachable only through a door that verifies a person on this computer (the CLI or the local console) or a linked chat account. The fix (a Propose reader must also pass the collaborator check) is a service change of its own.
- **Do not turn `access.fromGitHub` on yet.** What is merged reads roles, but these gaps are still open:
  - The console sends its reads with its own key and no person, so they get the owner's full view.
  - `request`, `retry`, `close`, `onboard`, `settingsPropose` and `whoami` still use the decision-60 level (below). That level is read on the control repo, so a control-repo writer can `request`, `retry`, `close` and `onboard` on any app, and a reader can `request` on any app.
  - `takeover`, `undo`, `replay`, onboarding items, items with no requester (agent, tracker and gated items) and the MCP door stay owner-only.
  - `accept` and `adjust` still need an item the owner asked for (`mayAccept`), and `answer` and `retry` refuse any item whose requester is not the owner. So with the switch on, a request filed by anyone but the owner can be accepted by nobody, the owner included.
  - The CLI and the console cannot see the switch or the roles yet (`ConfigView` and `whoami` carry neither).
  - Merge still needs the configured owner's approval. Counting other approvals that the ruleset accepts is plan item 11.
  - A console decision still needs a sign-in under 8 hours old. Binding the nonce to the person is plan item 15.
  - Nobody has checked that the factory App's installation token gets the `user.permissions` booleans and the collaborator 204. If it does not, every role reads as none and the owner's own runs park.
  - A legacy control tree cannot set `access`, so it needs an OFS migration first.
  - Whether another account can sign in through a private sign-in App is untested, so keep the App public.
  - Every existing collaborator with write on an app's repo can decide on that app's items the owner asked for the day the switch turns on, and every control-repo writer can request, retry, close and onboard on any app. Check the collaborator lists first.

## Solve before building these
- **Remote MCP door:** a token per person and per deployment, from that person's GitHub sign-in to this factory's own sign-in App (never shared with another factory), HTTPS, limits, and no agent-written text by default. The person's chat app may also hold their mail.
- **Approve, accept or undo from chat or the console:** needs its own reason to merge and its own decision. Decision 24a covers accept, adjust and cancel only.
- **Blueprints that run the engine:** the service, not the file, decides what a blueprint may do (read, change, ship). A file must not be able to give itself the right to ship, skip the review, or rename a builder so it checks its own work.
- **Agents proposing blueprints or prompts:** list the protected files first, including prompts shared with the security check.
- **Planning before the accept:** read-only, no credential, no network beyond the model.
- **Pictures, video and documents as evidence:** serve them from a separate origin, limit size and length, and never keep them on a public repo.
- **Review of pull requests from outsiders:** never from a fork.
