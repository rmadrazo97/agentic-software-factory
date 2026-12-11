# Factory console v2 (UI/UX): kickoff for a fresh session

Paste the prompt at the bottom into a new Claude Code session, started in `~/Desktop/dev/asf-gui`.

## State on 2026-12-10 (everything else is finished)

- **Factory:** `~/asf` is on main 9cca7b7c and runs in local mode as the launchd service `dev.asf.service`, with 2 live-step slots (VMs `asf` and `asf-2`).
  - API: http://127.0.0.1:7461. MCP: :7462.
  - Commands: `factory status -v`, and `bash ~/asf/core/scripts/poc.sh restart`.
- **Console:** the repo is `rmadrazo97/asf-gui`, checked out at `~/Desktop/dev/asf-gui`.
  - It's a Vite + React SPA with a small `server/` proxy, and it also serves as the factory's control repo (`.factory/`).
  - It runs on http://127.0.0.1:5174. That's a manually started process, not a launchd service.
- **The audit to build from:** `docs/console-v2/audit-2026-12-10.md` in the factory repo, with 38 screenshots in `docs/console-v2/audit-2026-12-10/`. Its main findings:
  - the console's mapping is broken against the real `/v1` API;
  - it shows fake sample data while connecting or offline;
  - the item detail wrongly says steps aren't available;
  - the copy buttons copy the wrong commands;
  - mobile and accessibility fail.

  It proposes 12 quick wins and a v2 layout (Inbox, Now, Items with an item page, Reports, System), and lists 10 questions for the owner.
- **Open console issues on the factory repo (input for v2):**
  - #10: show the live factory, not sample data;
  - #17: the real `/v1` shapes;
  - #19: more than one factory on one machine;
  - #21: no sample fallback because one read is slow;
  - #25 and #27: review follow-ups;
  - #31: opt-in remote access through a Cloudflare Tunnel. This is item GH-31, waiting for the owner's accept.
- **v2 should surface data the CLI already has:**
  - the slot lines from `factory status -v` (the `slots` action);
  - the needs-you list, which now includes every brief (#65);
  - the publish-error codes (#75).

## Factory backlog for later (not UI)

- #71: triage matches answers to rounds by clock time.
- #72: the `/accept` reply is wrong once the factory has stopped asking questions.
- #74: `retry` doesn't say where it started.
- #77: a retry after red CI runs a blind build step.
- #79: `/factory` comments on a failed item's PR are ignored.
- #81: the Presidio test flakes.
- #82: a broken slot still takes steps; a refused start fails the run instead of requeuing it.

## Standing rules

- `factory accept`, `/accept` and `/approve` are the owner's.
- Never read `github-app.pem`, `api-token*`, `otlp-headers`, VM keys, `~/.config/asf/setup/*` secrets, or anything under `/home/asf-run/.claude`.
- Factory code changes get an independent review agent before merge. Squash merges only.
- Message the getrusty Claude session before any factory restart. The procedure is `factory pause`, wait for "no live step", restart, `factory resume`.
- Agents shim `open`/`xdg-open` on PATH and never run the full vitest workspace or `setup-script.test.ts`.
- Factory CI runs on the Mac's local runner, through the literal `runs-on: asf-ci` in `core.yml` and `core-weekly.yml` (declared in the owner's Policy, draft decision 94) and the launchd agents `com.asf.ci-slot-3` and `-4`. getrusty uses hosted runners.

## Prompt for the new session

> We're building v2 of the factory console (`rmadrazo97/asf-gui`), with the focus on UI/UX. The current one is poor. Read `docs/console-v2/kickoff.md` and `docs/console-v2/audit-2026-12-10.md` (with its screenshots) in the factory repo (`~/Desktop/dev/agentic-software-factory`). Start by walking me through the audit's 10 open questions so I can decide them, then propose the v2 information architecture and a design direction before writing any code.
