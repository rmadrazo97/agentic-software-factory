# Review E — the owner's day one

**Verdict: ready with fixes.** The loop is sound. Day one on a Mac is about 25 manual steps and 90 to 150 minutes to the first merge (plan §1 says 30 for setup), with three places a busy owner stops. v0.1 queues small changes in the background. It does nothing for the owner's stated problem, parallel attended sessions.

Where the time goes: tools and build 15–25 minutes; VM and login 10–15; App and rulesets 15–20; `--init-repo` 5–10; a failing CI check 0–40; the first item 20–40.

## Issues

1. **Blocker. Nobody builds or tests the recommended path.** §16 expects OS-user mode to fail on macOS and recommends VM mode. No package owns making the VM: WP-3 tests `ssh` against localhost, WP-16 passes on "a fresh Ubuntu container". §1 shows `sudo -iu asf-run claude`, the failing mode; a forced-command `ssh` cannot run a login. **Fix:** name the VM tool (Lima, one pinned template in WP-16). macOS is VM-only. WP-16 acceptance adds a clean run on macOS and in VM mode. Setup prints a separate login command.

2. **Blocker. Ruleset 1 locks a solo owner out of their own repo** (§7). "One approval, code-owner review" with the owner as the only human means the owner cannot merge their own pull requests, including the `--init-repo` one in §1 and all attended work. **Fix:** ruleset 1 gives the repository-admin role bypass, pull-request mode only; the App has none. WP-5 proves it. State that private repos need a paid GitHub plan for rulesets.

3. **Major. The CI credential check will fail on most real repos, late and silently** (§7, §8). Few workflows carry an explicit `permissions` block. The owner finds out when the first run sits `queued (ci-check)`. **Fix:** `--init-repo` and `factory status` run the check and print `file:line rule fix`. `--init-repo` adds the `permissions` edits to its branch.

4. **Major. No path when the pull request is nearly right** (§8). `in_review` leaves only on approve or close. "Changes requested" does nothing; a `failed` run has no retry; takeover is v0.2. The operating model (stage 6) already has "a corrected run". **Fix:** a changes-requested review by the owner starts one `fix` step, inside the two-step budget, with the review text served as data by a second MCP tool. Add `retry <key>`.

5. **Major. The attended lane is absent, and v0.2 hides it behind five other things** (§2, D10; roadmap v0.2). "One view" needs no OAuth: its rows are built on read from the forge, with no store. **Fix:** v0.1 `needs-you` lists the owner's own open pull requests and pushed branches on configured apps, with state and overlapping files (WP-14). Split v0.2: **v0.2a** is `factory start`, the takeover check and the `session` number, alone and first; the Spec route, requeue and the lock become v0.2b.

6. **Major. Device flow on every accept** (§6, inv 10). Security 5 asks for a forge-authenticated session, not a new one each time. **Fix:** the CLI keeps the user token for its lifetime in the keychain or a 0600 file `asf-run` cannot read; each accept still prints the brief and asks for a typed confirm. *(verify)* that the manifest flow can enable device flow; if not, setup prints the click.

7. **Major. Rulesets added by hand, per repo** (§1, §7). **Fix:** setup applies WP-5's ruleset JSON through the owner's own `gh` session after showing it.

8. **Minor. The daily script races and gives no progress** (§1). `needs-you` right after `request` is empty while triage runs; `--watch` shows states only. **Fix:** `request --wait` ends at the accept prompt; `--watch` shows step, elapsed time and turns.

9. **Minor. "No run is live" is ambiguous** (§8, inv 7). If `waiting` counts, the queue stalls on the owner's review. **Fix:** say live means `running`.

10. **Minor. Laptop reality.** `pnpm factory` runs only from `asf/core`; sleep fails the run; runs spend the plan limit the owner's live sessions need. **Fix:** a `factory` shim on `PATH`; `--app` from the current repo; a launchd or systemd unit; `factory pause`.

**Under 60 minutes:** fixes 1, 2, 3 and 7 remove the stops and about 40 minutes. Fixes 4, 5 and 6 make it a daily tool.
