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
- The Security & access reads (`accessPeople`, `accessChecks`, `accessDecisions`) change nothing. With `access.fromGitHub` on, a person sees only the apps on whose repo they hold `read`, and the console must name its signed-in person. Anyone with `read` sees that repo's collaborator list, which is the owner's choice (GitHub shows it only to people with push). Logins are resolved when served and never stored. The service's only new call to github.com is the device-flow check with a public client ID.
- GitHub is the only access list. With `access.fromGitHub` off (the default) the configured owner is the only person who decides. With it on, a person's GitHub role on the app's repo decides app actions, and the role on the control repo decides factory-wide ones. The aim is that the control repo never opens an app; that does not hold yet (see "Do not turn `access.fromGitHub` on yet"). There are no users or levels kept in the factory.
- A role counts only for a confirmed collaborator. On a public repo GitHub answers `read` for any account, so `read` counts only when the collaborator check answers 204. The role comes from `user.permissions`, never from the legacy `permission` field or `role_name`.
- A change (a decision, run control, a request) reads the role live from GitHub. A read may reuse an answer for at most 60 s. If GitHub cannot be read, the action is refused. The owner's stop (`kill`, `pause`) from the CLI falls back to the door token after at most 5 s; the owner's stop from the console needs GitHub.
- With `access.fromGitHub` on, a role refusal of a decision or of run control (`retry`, `close`, `kill`, `pause`, `resume`, `onboard`, `request`) is a `decision.refused` row. The row names the person only when the factory already holds an opaque ID for them. A stranger's refusal is the service's row, and no ID is made for it. A refused read writes no row.
- A person's GitHub token only proves who they are. The sign-in App has no permission. The factory never acts with a person's token: runs, pushes and merges use the factory App. No GitHub user token goes into the VM, a prompt, a log or the database.
- The public MCP listener (`mcp.public`, the remote MCP door) serves fields only and changes nothing unless the owner's policy says otherwise (`remoteMcp.text`, `remoteMcp.write` in the local policy, by pull request). A request from it is never accepted by a standing rule or the autopilot. It takes only the remote door App's tokens. It never takes a run token. The remote door App is this factory's own: no permission, not installed anywhere, never the sign-in App or the factory App. Its client secret ends in the owner's chat connector; the service never holds it. `factory setup remote-mcp` gets it once from GitHub and keeps it only in `~/.config/asf/remote-door-client-secret` (0600) until the owner pastes it into claude.ai and deletes the file; `factory doctor` warns while the file is there and never reads it. `--client-id` refuses an App when GitHub reports device flow on (if GitHub cannot be asked it writes anyway and `factory doctor` flags device flow on as a problem), and a new App is refused before its secret is kept when GitHub's answer shows it on another account or with a permission. Agents never open that file. The token comes from GitHub, not from the factory (owner decision D1). The listener is off unless the host file has the block, and it is owner-only today.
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
- **A stolen remote door token works for 8 hours,** or 6 months with the refresh token and the client secret Anthropic holds. Revoke the App's authorization at GitHub: every token dies within 60 s.
- **Cloudflare reads the remote door's traffic,** bearers included, as it does the console's.
- **Six made-up `ghu_` bearers a minute keep the owner out of the remote door** while their token is new (it is renewed every 8 hours): each takes one of the 6 GitHub checks a minute. A token that passed in the last 24 h is not affected. If GitHub fails or rate-limits its check, the door answers `unavailable` and the token keeps its place, but its retries in the next minute wait with the rest. Limiting the Access bypass to Anthropic's ranges narrows who can send them; nothing in code stops it.
- **Text the owner's chat reads elsewhere** (mail, documents) can make it call the remote door's tools. By default those are three read tools and it cannot change anything. With the local policy's `remoteMcp.write` on it can also request, answer, pause, resume, retry, kill and close, and with `remoteMcp.text` on the chat reads run-written text. A request from there is never accepted by a standing rule or the autopilot: a person accepts it, on a decision door or (with `acceptFromTracker` on) with `/accept` or the accept label on its issue. Its issue ends with a fixed line saying it came from the remote door, and it cannot carry a design. Write tools have their own cap of 6 calls a minute.
- **The remote door's write tools can copy what the chat holds into the tracker.** With `remoteMcp.write` on, text the chat read elsewhere can make it put mail or document text into a `request` (a GitHub issue, which may be public) or an `answer` (a run). Keep `write` off unless you need it; the tracker may be public.
- **Do not turn `access.fromGitHub` on yet.** What is merged reads roles, but these gaps are still open:
  - The console sends its reads with its own key and no person, so they get the owner's full view.
  - `request`, `retry`, `close`, `onboard`, `settingsPropose` and `whoami` still use the decision-60 level (below). That level is read on the control repo, so a control-repo writer can `request`, `retry`, `close` and `onboard` on any app, and a reader can `request` on any app.
  - `takeover`, `undo`, `replay`, onboarding items, items with no requester (agent, tracker and gated items) and the MCP door stay owner-only.
  - `accept` and `adjust` still need an item the owner asked for (`mayAccept`), and `answer` and `retry` refuse any item whose requester is not the owner. So with the switch on, a request filed by anyone but the owner can be accepted by nobody, the owner included.
  - The console cannot see the switch or the roles yet (`ConfigView` and `whoami` carry neither). The CLI shows both with `factory access people`, read as the owner.
  - Merge still needs the configured owner's approval. Counting other approvals that the ruleset accepts is plan item 11.
  - The console asks `status` with no person, so with the switch on every console decision is `bad-nonce` until the console sends the signed-in person's token on `status` (plan item 16).
  - Nobody has checked that the factory App's installation token gets the `user.permissions` booleans and the collaborator 204. If it does not, every role reads as none and the owner's own runs park.
  - A legacy control tree cannot set `access`, so it needs an OFS migration first.
  - Whether another account can sign in through a private sign-in App is untested, so keep the App public.
  - Every existing collaborator with write on an app's repo can decide on that app's items the owner asked for the day the switch turns on, and every control-repo writer can request, retry, close and onboard on any app. Check the collaborator lists first.

## Solve before building these
- **Approve, accept or undo from chat or the console:** needs its own reason to merge and its own decision. Decision 24a covers accept, adjust and cancel only.
- **Blueprints that run the engine:** the service, not the file, decides what a blueprint may do (read, change, ship). A file must not be able to give itself the right to ship, skip the review, or rename a builder so it checks its own work.
- **Agents proposing blueprints or prompts:** list the protected files first, including prompts shared with the security check.
- **Planning before the accept:** read-only, no credential, no network beyond the model.
- **Pictures, video and documents as evidence:** serve them from a separate origin, limit size and length, and never keep them on a public repo.
- **Review of pull requests from outsiders:** never from a fork.
