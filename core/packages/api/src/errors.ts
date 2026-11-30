// The API error envelope. Every non-2xx answer from the loopback API (and every refused MCP call)
// carries `{ error: { code, message, problems? } }`. `message` is fixed service text, never
// request, brief or harness text.
import { z } from 'zod';
import { SpecProblemSchema } from './config.js';

export const API_ERROR_CODES = [
  'unauthorized', // no or bad API token / step token
  'forbidden', // the door does not hold the action, or the caller is not the owner
  'not-found',
  'invalid-input',
  'conflict', // state moved, stale brief version or sha, a run already active
  'refused', // a rule refused it (non-owner, unknown app, route needs v0.3, bad user token, paused)
  'unavailable', // a dependency is down (Postgres, forge)
  'internal',
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const API_ERROR_STATUS: Readonly<Record<ApiErrorCode, number>> = {
  unauthorized: 401,
  forbidden: 403,
  'not-found': 404,
  'invalid-input': 400,
  conflict: 409,
  refused: 422,
  unavailable: 503,
  internal: 500,
};

export const ApiErrorBodySchema = z
  .object({
    error: z
      .object({
        code: z.enum(API_ERROR_CODES),
        /** A rule code, e.g. `not-owner`, `route-unsupported`. */
        rule: z
          .string()
          .regex(/^[a-z0-9-]{1,64}$/)
          .optional(),
        message: z.string().max(500),
        problems: z.array(SpecProblemSchema).optional(),
      })
      .strict(),
  })
  .strict();
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;

/** Thrown by action handlers (service) and by the client (doors). */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly rule?: string,
    readonly status: number = API_ERROR_STATUS[code],
  ) {
    super(message);
  }
  toBody(): ApiErrorBody {
    return { error: { code: this.code, message: this.message, ...(this.rule ? { rule: this.rule } : {}) } };
  }
}
