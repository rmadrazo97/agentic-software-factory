# WP-7 CLI: notes

Owned: `packages/cli/src/**`. No manifest, tsconfig, lockfile or git touched. No new request (the kit-text/MCP-URL need is WP-8's request 1; see below).
State: `tsc` passes for cli; Biome and dependency-cruiser pass on cli. Tests: 60 in 6 files (stub server made from the catalogue; device flow on `nock`; token file 0600; `validate` through the real `@asf/spec` on every spec example; real launcher/kit wiring).

## Commands (`src/program.ts`, bin `dist/bin.js`)
`request [--app] [--wait] [--timeout <min>] <text...>`, `accept <key>`, `status [key] [--watch] [--json]`, `needs-you [--app] [--json]`, `kill <key> | --all`, `pause`, `resume`, `retry <key>`, `config [--refresh] [--json]`, `validate [path]`, `start <key> [--agent claude] [--reviewed <commit>]`, `up [args...]`, `logout`. Exit: 0 done, 1 refused (service, rule or person), 2 could not run. `validate`: 0 valid, 1 refused, 2 error (as `validate-examples.sh` expects).

## Choices (one line each)
- Everything outside the command logic is injected (`CliDeps`): tests run each command against a real HTTP stub server on 127.0.0.1 that checks the bearer token and `x-asf-door: cli`, validates inputs and its own canned outputs with the catalogue.
- The CLI reads only `githubApp.clientId` and `ports.{api,mcp}` from `service.yaml` (0600 check applies); `ASF_API_URL` and `ASF_GITHUB_CLIENT_ID` override. The App key path and the rest are never read.
- Every 0600 file is read with `lstat` (a symlink or non-regular file is refused) and refused when the mode is wider than 0600; writes go to a fresh `O_EXCL` 0600 temp file, `chmod` 0600, then `rename`, in a 0700 folder.
- User token cache (`~/.config/asf/user-token`): JSON `{v, token, obtainedAt, expiresAt}`; the refresh token is dropped in `device-flow.ts` and never written. Expiry = min(GitHub's expiry, now + 8 h); not used within 5 minutes of expiry; an expired or corrupt cache is deleted; a wider mode is refused with "run `factory logout`" (the token may have been read).
- Device-flow failures print a fixed line with only GitHub's error code (`access_denied`, `expired_token`…); the library's error text (which can echo request data) is never printed.
- Accept order: status → print the whole brief → refuse if not acceptable, expired or not `draft` → recompute `briefSha256` of exactly the printed body and refuse on mismatch → typed key (exact match after trim; anything else sends nothing and starts no device flow) → user token (cache or device flow) → `accept` with `confirmKey`, `version`, `sha256`.
- On an `accept` refusal with code `refused` and a rule naming token/user/login/owner/session/forge (e.g. `bad-token`, `not-owner`) or no rule, the cached user token is dropped so the next accept signs in again; a `conflict` keeps it.
- Brief, title and every server string are cleaned of C0/C1 controls, bidi controls, zero-width and tag characters before printing (shown as `\u{…}`): brief text is model output over untrusted request text, and the terminal must not execute escapes.
- `--app` default: the app whose repo equals the folder's `origin` (GitHub https/ssh/scp forms, case-insensitive, via the `config` action). No match or several matches is an error naming the apps; the CLI never guesses.
- `request --wait` polls `status` every 2 s until the item leaves `created` (default limit 20 minutes, `--timeout`), then runs the accept flow; a failed triage prints the item and exits 1.
- `status --watch` needs a key, pages with `sinceLogId`, reprints the header only when state/run/step/PR/tier change (not on elapsed time), and ends at `merged` (exit 0) or `failed`/`cancelled` (exit 1). `status` with no key exits 0 even when a check is not ok (setup runs it as its last step; the checks are shown).
- `kill` takes exactly one of a key and `--all`; the CLI refuses both or neither before calling.
- `validate` follows WP-2's loader note: it passes the whole `.factory/` tree (plus null entries for missing `FACTORY_FILES`) to `validateFactory`, so local agents/skills/extra policies are refused rather than unseen; a folder with `pack.yaml` and no `.factory/` is validated as a pack (`pack.yaml`, `agents/`, `policies/`, `skills/`). Notices are printed. Commit = `HEAD` or 40 zeros; control repo = origin or `local/local`.
- `validate` refuses a symbolic link inside the tree (the service reads a git tree and never follows one), files over 1 MiB, more than 1000 files, nesting over 8.
- `start` calls WP-8's `factoryStart` with the read-only API client, the API token (HMAC key only), the kit text and the MCP URL from `service.yaml`'s `ports.mcp`; a refusal prints `start refused (<code>): <message>` and exits 1. `--agent` defaults to `claude` (the launcher refuses others); `--reviewed` is passed through (refused until v0.2).
- **Interim, until WP-8's request 1 lands:** the session kit text is read from `packs/core/kit/session.md` beside the checkout the CLI runs from (`ASF_SESSION_KIT` overrides), trimmed plus one newline, the same composition as `CorePack.sessionKitText` today. When `config` serves `session.{kitText, mcpUrl}`, switch `startCommand` to it (two lines in `commands/local.ts`) and drop `loadSessionKit`.
- `up` runs WP-16's `scripts/poc.sh up [args]` (found beside the checkout, `ASF_UP_SCRIPT` overrides), then waits up to 60 s for `status` to answer and prints it. The CLI itself starts nothing.
- git is called with `core.fsmonitor=false`, `core.hooksPath=/dev/null`, `GIT_TERMINAL_PROMPT=0`, read-only commands only (`remote get-url origin`, `rev-parse HEAD`).
- "Cannot reach the service" is reported only for `fetch failed` and the client timeout; any other error prints one line, never a stack.

## For the coordinator
- `factory` bin is `dist/bin.js` (`#!/usr/bin/env node`, top-level await); `pnpm build` must run before `poc-setup.sh` links it.
- When WP-8's request 1 (`ConfigView.session`) is applied, WP-7 follow-up: use `config.session.kitText`/`mcpUrl` in `start` (see above).

- Superseded in part by `wave1-delta.md` (requests applied 2026-11-30): the workarounds and interim choices above for those requests are gone.
