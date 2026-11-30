# WP-3 requests

## 1. seams: add the `scheduled-job` create rule (owner: WP-0b)
Why: `asf-runner create` also refuses when the run user has a cron table, an at job or a linger flag (plan §3 "No cron, at or linger"). The adapter already passes the rule through (`protocol.ts` maps it); this makes it a named constant.
```diff
--- a/core/packages/seams/src/rules.ts
+++ b/core/packages/seams/src/rules.ts
 export const SANDBOX_CREATE_RULES = {
   leftoverProcess: 'leftover-process',
   hostReachable: 'host-reachable',
   hostMount: 'host-mount',
+  /** A cron table, at job or linger flag exists for the run user. */
+  scheduledJob: 'scheduled-job',
 } as const;
```
After it lands, `packages/sandbox-poc/src/protocol.ts` can use `SANDBOX_CREATE_RULES.scheduledJob` (WP-3 will switch).

## 2. CI `sshd` job: pin the known_hosts path for the root test run (owner: WP-0a)
Why: the job runs Vitest with `sudo -E`; ssh as root looks for known_hosts in root's passwd home, not `$HOME`. `poc-vm.ssh.test.ts` falls back to `$HOME/.ssh/known_hosts`, which works only while sudo keeps HOME. An explicit variable removes the doubt.
```diff
           ssh-keyscan -t ed25519 localhost >> ~/.ssh/known_hosts
+          echo "ASF_SSH_KNOWN_HOSTS=$HOME/.ssh/known_hosts" >> "$GITHUB_ENV"
```
Also: `vm/asf-runner.test.sh` uses `python3` (present on ubuntu-24.04 runners) for a TCP listener.

- #1 Applied by wave-0 owner 2026-11-30: `SANDBOX_CREATE_RULES.scheduledJob = 'scheduled-job'`; `sandbox-poc/src/protocol.ts` now keys its message on the constant.
- #2 Applied: the CI `sshd` job writes `ASF_SSH_KNOWN_HOSTS=$HOME/.ssh/known_hosts` to `$GITHUB_ENV` after the keyscan.
