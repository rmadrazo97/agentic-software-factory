# Review C: safety and red team

> 2026-11-30 · Lens: attack v0.1 on the owner's real machine. Reviewed `docs/poc/plan.md` and `docs/08-roadmap.md` against decision 47, model access (Personal mode), security, runtime and identity.

**Verdict: ready with fixes.** The outer wall (App without admin or `workflows`, rulesets, owner approval, rebuilt commits) is sound. Four blockers are holes the plan does not list as accepted. Each has a thin fix.

## Blockers

**1. Kill and the wall clock stop a process group, not the user** (§8 Limits, §9 inv 7, 13).
Scenario: a fooled run starts `setsid nohup` and loops `claude -p` on the readable login. `kill` and `destroy` succeed; the daemon runs all night, outside turns, timeout, daily cap and "one live run". Nothing checks "extra usage off" (decision 47), so this can cost money.
Fix: after every step and on `kill`, end every `asf-run` process (a cgroup scope, or `pkill -KILL -u asf-run` through a second sudoers line; VM mode the same over ssh). No cron or linger for `asf-run`. Start check: no `asf-run` process exists. Setup makes the owner confirm extra usage is off; `status` shows the date. Test: a double-forking fake harness leaves no process after `kill`.

**2. `asf-run`'s home carries a fooled run into verify** (§9 inv 3, 4, 5, 12; §16).
Scenario: run 1 writes `~/.claude/CLAUDE.md`, a user-scope skill, or replaces `~/.local/bin/claude`. Only the `settings.json` hash is checked, and `--version` is answered by the swapped binary. Every later triage and verify is steered, so `factory/verify` and the review brief are no longer independent. This is more than the accepted "home persists".
Fix: the `claude` binary is root-owned outside the home, and the wrapper refuses otherwise. Before each step a root-owned script resets the home from a skeleton, keeping only the login file. Test: a file planted in `~/.claude/` is gone at the next step.

**3. OS-user mode leaves the owner's loopback and home open** (§3, §16 "best effort").
Scenario: Bash as `asf-run` reaches every 127.0.0.1 service on a dev machine (unauthenticated databases, dev servers, debug ports) and world-readable files in the owner's home.
Fix: fail-closed start checks in `poc-user` mode. A probe as `asf-run` must fail to connect to the API and Postgres ports and to read the owner's home and service config. Otherwise the run does not start; setup says "use VM mode".

**4. `--allowedTools` is never written down** (§3 step 4, WP-4).
Sixteen agents will each guess. One `Bash` or `WebFetch` on triage or verify removes the "no tools" property the inventory requires (§2 step 2).
Fix: three constants in the plan: triage none; verify read-only plus `get_brief`; build the listed set. The argv snapshot test pins each.

## Major

**5. Only `.github/workflows/**` fails publish** (inv 5, 8). A run can still open a pull request that edits `.claude/**`, `.mcp.json`, `.factory/**`, `CODEOWNERS` or `.github/actions/**`. One tired approval, and hooks then run as the owner in their own sessions (the attended work D10 defers). Fix: in v0.1 all of these are `forbidden-path`. Refuse gitlinks and `.gitmodules` too. Test (d) asserts no pull request opens.

**6. Deny-listed files are deleted by the rebuilt commit** (§3 steps 3, 6). The tree comes back without `.env*`, so the commit removes tracked ones. Fix: graft denied paths from the parent tree; refuse any sandbox change there. Never check out a working tree on the host.

**7. Ruleset 1 is never verified** (§7). The probe tests only ruleset 2. Fix: read the default branch's active rules (pull request, one approval, code-owner review, no App bypass) and `* @owner` in `CODEOWNERS`. Merge only on an approval whose author ID is the owner and whose commit is the head.

**8. Secrets in text** (inv 14). The test uses an email. Agent-written review briefs go to GitHub. Fix: the mask table includes `sk-ant-*`, GitHub token and PEM patterns, with tests; harness `text` and `error` never enter `run_log`; no request-body or header logging.

**9. The accept token is the owner's identity** (inv 10). It can approve pull requests as the owner. Fix: token expiry on, revoke after `verifyUserSession`, test that it is never stored or logged.

## Minor

**10.** CI check rule 3 misses `create`, `issue_comment`, `pull_request_review`, `status` and `merge_group` triggers. Make it an allow-list of safe triggers.
**11.** Add a tag ruleset: Contents write can push tags that start release workflows.
**12.** Ring 0: put `service/gates`, the wrapper, `sandbox-local`, `harness-claude` and package manifests in the full-review path list.
**13.** Session transcripts in `asf-run`'s home hold briefs; fix 2 removes them.

## Attended lane

Keeping `factory start` in v0.2 is right for safety: it needs the OAuth door. Fix 5 is what protects the owner's own parallel sessions until then.
