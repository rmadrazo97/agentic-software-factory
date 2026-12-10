# Prompt for a new session: test the factory's autopilot on getrusty

Paste everything below the line into a new Claude Code session opened in `~/asf`.

---

Test my local factory's autopilot end to end on rmadrazo97/getrusty, following
`docs/getting-started/08-work-like-a-team.md` §5 in `~/asf`; read it first, because it is the source of truth.

**State as of 2026-12-06** (everything is already set up, so don't redo it):
- The service runs the autonomy release (`74ab84eb`), and its database migrations have been applied.
- The control repo rmadrazo97/asf-gui has `autopilot: true` and `reviews: optional` for getrusty (asf-gui#11 merged).
  Config applied `88edb0eca31f`.
- getrusty has `code-health` and `diff-coverage` (getrusty#10 merged), a `factory` label, and the ruleset
  `asf-default-branch` set as follows:
  - `code-health` is required;
  - 0 approvals, no code-owner review and no last-push approval;
  - force-push and deletion are blocked.
- The VM has Rust 1.91.1 and Node 24, installed with `factory vm toolchain sync`.
- `factory status -v` shows `review agent ok` and `review-optional repos: getrusty`.

**Do, in order:**
1. **Preflight, read-only.** Run `factory status -v` and confirm `ok`, no live step and no "Review agent can't run".
2. **Low risk.** I file the issue from my phone (label `factory`):
   **Title:** "README: say that low-risk changes now merge after the review agent approves"
   **Body:** "In README.md, section 'Maintained by agentic-software-factory', the first paragraph says the owner
   approves each merge. Change that sentence: low-risk changes merge on their own once the factory's review
   agent approves; medium- and high-risk changes still wait for the owner. Change nothing else."
   (README.md has no 'recieve' typo, and the repo has no LICENSE file, so use this docs-only change.)
   Watch it with `factory status <key> -v`. Report, in order, the comments that appear on the issue:
   - picked up,
   - accepted by rule,
   - PR opened,
   - review agent,
   - merged.

   If it stalls, use the §5 stall table and tell me the one thing to do.
3. **Medium risk.** Help me write a medium-risk request (for example, a small behaviour change in
   `public/` with a test). It should start by itself and then stop for one `/approve` from me.
4. **Follow-up.** On the merged low-risk issue, I comment something starting with `/factory`. Check that it becomes its own item
   and PR from main.
5. **Report.** List anything that didn't match guide 08, with the exact text or log line. Add each factory bug to
   `~/Desktop/dev/asf-issue-drafts-2026-12-06.md` (items 1–5 are already there) for me to file.

**Rules:**
- `factory accept`, `/accept` and `/approve` are mine. Never spoof a TTY, unset `CLAUDECODE`, or complete the
  GitHub device flow as me.
- No secrets in chat or files. Never open `github-app.pem`, `api-token*`, `otlp-headers`, the VM key, or
  anything under `/home/asf-run/.claude`.
- Never edit `.github/**`, `.factory/**` or a ruleset. Never merge a PR yourself. Never weaken a check.
- Never restart the service while a step is live.
- Any factory code change gets an independent review agent before I merge it.
- Lead with the answer and keep it short.

**Other open items (don't act on them unless I ask):**
- ASF-5, the factory onboarding its own repo, waits for `factory accept ASF-5`. The onboarding code didn't change in
  the release. If the accept refuses on a fingerprint mismatch (the repo has new commits since the estimate), the fix
  is a fresh `factory onboard`.
- GH-25 and GH-27 are asf-gui console follow-ups, and GH-26 is the getrusty Maccy review fixes (it builds on open getrusty#8). All three wait for my accept.
