# The console door: what the web console holds

The web console (asf-gui) calls the service with its own token (`api-token-console`). That token
gives door `console`. The service decides what the door holds. The console server only chooses
what to show.

This page is the table of what the console holds and why. The settings contract is
[settings-api.md](settings-api.md).

Owner decision 2026-12-16: the console operates the factory ("all three groups": reads, run
control and onboarding). Undo, replay and takeover stay CLI-only. Remote use stays read-only, and
the console server enforces that.

## The rules

- **Reads take the console's token alone.** The service then reads at the owner's level, as
  `status` and `needsYou` always have. With the person's GitHub user token (`x-asf-user-token`), a
  read runs at that person's level.
- **Every change names the signed-in person.** Run control and onboarding need the person's GitHub
  user token in `x-asf-user-token`. The service verifies it and runs the call at that person's
  level (Propose, Build or Ship, `people/levels.ts`). Without one the call is refused (`refused`,
  rule `sign-in-again`), and no handler runs.
- **No owner fallback on the console.** On the CLI, `kill` and `pause` fall back to the owner's
  token when the forge cannot verify a user token, because stopping never waits. The console's
  token is no person's credential, so on the console a forge outage refuses (`unavailable`). Stop
  from the CLI then.
- **Decisions carry their proof in the body.** `accept`, `adjust`, `cancel` and `answer` are
  unchanged (GH-115 parts 2 and 3): the nonce, the owner's user token and the sign-in time.
- **Anything else is refused** with `forbidden`, rule `door`, before the body is read.

## The table

| Action | Route | What the console uses it for | Needs a sign-in |
|---|---|---|---|
| `status`, `needsYou` | `POST /v1/status`, `/v1/needs-you` | The home page and the item pages | No |
| `config` | `POST /v1/config` | Settings view. `{refresh: true}` re-reads the applied control repo: the **Sync** button | No |
| `digest` | `POST /v1/digest` | The weekly numbers. `claimPost` stays Slack only | No |
| `learnSuggestions` | `POST /v1/learn/suggestions` | Suggested standing rules. Not found while `learn` is off | No |
| `vmToolchains` | `POST /v1/vm/toolchains` | The PoC VM's toolchains. Served on the PoC VM only | No |
| `slots` | `POST /v1/slots` | The sandbox slots. Served with more than one slot only | No |
| `operations` | `POST /v1/operations` | Operations as code. Served on OFS installs only | No |
| explain | `GET /v1/items/<key>/explain`, `/explain.json` | The item's explainer. Code excerpts at Build or above: forward the person's token | No |
| visuals | `GET /v1/items/<key>/visuals`, `/visuals/<name>` | The item's visuals | No |
| `request` | `POST /v1/request` | New work for an app | Yes |
| `retry` | `POST /v1/retry` | A failed run again | Yes |
| `close` | `POST /v1/close` | Close an undecided agent item | Yes |
| `pause`, `resume` | `POST /v1/pause`, `/v1/resume` | Stop starting runs, and start again | Yes |
| `kill` | `POST /v1/kill` | Stop one item, one app or everything | Yes |
| `onboard` | `POST /v1/onboard` | Propose a repo as a new app (an estimate to accept) | Yes |
| `ask` | `POST /v1/ask` | The search box | Yes (refused `user-token`) |
| `settingsPropose` | `POST /v1/settings/proposals` | A settings pull request. OFS only | Yes |
| `accept`, `adjust`, `cancel`, `answer` | `POST /v1/accept`, … | The owner's decisions | Proof in the body |

On an OFS install, `kill`, `pause` and `resume` keep their stop and resume pull requests (see
[settings-api.md, "The emergency stop"](settings-api.md#the-emergency-stop)). The door changes
nothing there.

## Not on the console

| Action | Why |
|---|---|
| `undo` | Taking back merged work needs its own decision (`context/security.md`). CLI only |
| `replay` | Ship-level runs on another runner. CLI, Slack and MCP |
| `takeover` | It vouches for a check in the owner's own terminal (`factory start`). CLI only |
| `getStepInput` | A run's or a session's input. Not a console page |
| `/healthz` and every other `GET` | Not needed. The console reads `status` |

## The client

`createConsoleApiClient` in `@asf/api` holds one method per row above. Reads take an optional
`userToken`. Run control and onboarding take a required `userToken`, like `settingsPropose`:

```ts
const c = createConsoleApiClient({ baseUrl, apiToken: consoleToken });
await c.config({ refresh: true });              // Sync
await c.kill({ app: 'web' }, person.githubToken);
```

## Headless

Every row is also on the CLI. The MCP door holds every catalogue action but `accept`, `adjust`,
`cancel` and `takeover`, and the optional tools `ask`, `operations`, `settings_propose` and `slots` (an owner on
`/mcp` only). `accept` stays a human decision with proof. `adjust` and `cancel` stay with the CLI
and the console until the owner decides otherwise.
