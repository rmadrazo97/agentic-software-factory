// Proposed contract changes for V8-0 (plan v0.8 §5: `events.ts` gains `operator.access`;
// `actions.ts` `DigestView` gains `operatorSessions`). Defined here so this package builds before
// wave A; the exact diff is in core/.build/requests/ahead-v08-operator.md. When V8-0 lands it,
// this file is replaced by imports from @asf/api.

import { z } from 'zod';

/** PAM services the hook reports by name; any other is `other` (cron and the like are not hooked). */
export const HOOK_SERVICES = ['sshd', 'login', 'su', 'sudo', 'other'] as const;
export type HookService = (typeof HOOK_SERVICES)[number];

/**
 * The OS user, as a class: never a login name, so no person's name reaches the run log (v0.8 3.5,
 * opaque IDs). `operator-read` is `asf-read`, `operator-write` is `asf-ops`; anything else,
 * including the client's own owner login, is `other`.
 */
export const ACCESS_USERS = ['operator-read', 'operator-write', 'other'] as const;
export type AccessUser = (typeof ACCESS_USERS)[number];

/** Linux `pid_max` ceiling (2^22). */
export const MAX_SESSION_PID = 4_194_304;

const Timestamp = z.iso.datetime({ offset: true });

/**
 * `LOG_EVENTS['operator.access']`: one row per hook report. `at` is when the hook ran (the row's
 * own `at` is when it was written). `session` is the PID of the sshd/login process that opened the
 * session; open and close share it, which is how the digest pairs them.
 *
 * `unreadable` keeps inv-84's "every host session the hook sees is recorded" when a line does not
 * parse or its time is off: the service still writes a row, with the receive time and nothing else.
 */
export const OperatorAccessDataSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.enum(['open', 'close']),
      at: Timestamp,
      user: z.enum(ACCESS_USERS),
      service: z.enum(HOOK_SERVICES),
      session: z.number().int().positive().max(MAX_SESSION_PID),
    })
    .strict(),
  z.object({ kind: z.literal('unreadable'), at: Timestamp }).strict(),
]);
export type OperatorAccessData = z.infer<typeof OperatorAccessDataSchema>;

/**
 * `DigestView.operatorSessions[]`: one line per host session (scenario (cb): two events, one line).
 * `openedAt` is null for a close whose open the service missed; `closedAt` null for a session still
 * open at digest time; `minutes` only when both ends are known.
 */
export const OperatorSessionRowSchema = z
  .object({
    user: z.enum(ACCESS_USERS).nullable(),
    service: z.enum(HOOK_SERVICES).nullable(),
    openedAt: Timestamp.nullable(),
    closedAt: Timestamp.nullable(),
    minutes: z.number().int().nonnegative().nullable(),
    unreadable: z.boolean(),
  })
  .strict();
export type OperatorSessionRow = z.infer<typeof OperatorSessionRowSchema>;
