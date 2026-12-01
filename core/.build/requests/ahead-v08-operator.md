# Request ahead-v08-operator: contract changes for `packages/operator-access` (v0.8, apply at V8-0)

From the build-ahead package `@asf/operator-access` (branch `worktree-agent-a0f71fd696ed26aa5`). The
package defines these locally in `packages/operator-access/src/proposed-contract.ts`; once V8-0 lands
them, that file becomes re-exports from `@asf/api` (or is deleted and its importers switch).

## 1. `packages/api/src/events.ts`: `operator.access` (plan §5 row `events.ts`)

```diff
+/** PAM services the session hook reports by name; any other is `other`. */
+export const HOOK_SERVICES = ['sshd', 'login', 'su', 'sudo', 'other'] as const;
+/** OS user as a class, never a login name: `asf-read`, `asf-ops`, anything else. */
+export const ACCESS_USERS = ['operator-read', 'operator-write', 'other'] as const;
+export const MAX_SESSION_PID = 4_194_304;
+
 export const LOG_EVENTS = {
   ...
   kill_switch: z.object({ scope: z.enum(['run', 'factory']), killLive: z.boolean() }).strict(),
+  /**
+   * One row per session-hook report (plan v0.8 3.1, inv-84). `at` is when the hook ran; `session`
+   * is the PID of the sshd/login process, shared by open and close. `unreadable`: a report that did
+   * not parse or whose time was off by more than 120 s; still written, so every report is recorded.
+   * Row columns: workItemId, runId, stepId null; actor 'service'; decision as for kill_switch.
+   */
+  'operator.access': z.discriminatedUnion('kind', [
+    z
+      .object({
+        kind: z.enum(['open', 'close']),
+        at: TimestampSchema,
+        user: z.enum(ACCESS_USERS),
+        service: z.enum(HOOK_SERVICES),
+        session: z.number().int().positive().max(MAX_SESSION_PID),
+      })
+      .strict(),
+    z.object({ kind: z.literal('unreadable'), at: TimestampSchema }).strict(),
+  ]),
```

Why a class instead of the login: v0.8 3.5 makes every stored actor opaque; a client that creates
per-person Unix users would otherwise put names in the run log. Why `unreadable`: inv-84 says every
session the hook sees is recorded; dropping a malformed line would let a crafted `PAM_USER` hide a
session. No remote host (`PAM_RHOST`) and no TTY: personal data with no named use.

## 2. `packages/api/src/actions.ts`: `DigestView.operatorSessions` (plan §5 row `actions.ts`)

```diff
+export const OperatorSessionRowSchema = z
+  .object({
+    user: z.enum(ACCESS_USERS).nullable(),
+    service: z.enum(HOOK_SERVICES).nullable(),
+    openedAt: TimestampSchema.nullable(),   // null: a close whose open the service missed
+    closedAt: TimestampSchema.nullable(),   // null: still open at digest time
+    minutes: z.number().int().nonnegative().nullable(),
+    unreadable: z.boolean(),
+  })
+  .strict();
 DigestView = { ...,
+  operatorSessions: z.array(OperatorSessionRowSchema),
 }
```
`pairSessions(events)` in the package builds these rows (scenario (cb): two events, one line).

## 3. Workspace wiring (files outside the package; coordinator)

- `core/tsconfig.json`: add `{ "path": "./packages/operator-access" }` to `references` so root `tsc -b`
  builds it (it builds alone with `tsc -b` in its folder today).
- `core/scripts/lint-sh.sh`: add `packages/*/hook` to the `find` so CI shellchecks
  `packages/operator-access/hook/asf-session-hook` (it passes `shellcheck --severity=style` now). Or
  V8-11 moves the script to `deploy/` and the find already covers it once `deploy` is added.
- `core/OWNERS`: `packages/operator-access/**` → V8-11 (Operations), which imports it from
  `service/src/ops/access.ts`. No dependency-cruiser rule is needed: the package imports no workspace
  package (only `zod`, already in the catalog). Optional rule: `operator-access-imports-no-workspace`.
- `deploy/` (V8-11): install the hook as `/usr/local/lib/asf/asf-session-hook`, add
  `session optional pam_exec.so quiet /usr/local/lib/asf/asf-session-hook` to `/etc/pam.d/sshd` and
  `/etc/pam.d/login` only (not `common-session`: cron would flood the log), create OS users
  `asf-read` (no sudo) and `asf-ops` (sudo) with no keys, and have the service listen on
  `/run/asf/access.sock` (one line per stream connection, ≤ 256 bytes). The hook sends with `socat`;
  the image or host needs it, or V8-11 swaps the transport (the line format stays).
