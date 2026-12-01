import { StoreConflictError } from '@asf/api';

/**
 * A caller passed a value the store refuses before touching the database (a log entry that does
 * not match its event shape, a pause reason that is not a code). A programming error, not a
 * conflict: nothing was written. Messages hold codes only, never the offending value.
 */
export class StoreInputError extends Error {
  override readonly name = 'StoreInputError';
  constructor(
    readonly code:
      | 'log-entry'
      | 'brief'
      | 'pause-reason'
      | 'worker-id'
      | 'run'
      | 'step'
      | 'export'
      | 'week'
      // v0.5 (V5-0): a malformed raise, accept or auto-merge report.
      | 'raise'
      | 'accept'
      | 'automerge'
      // v0.6 (V6-0): a malformed step sandbox record or denial batch.
      | 'sandbox'
      | 'denial',
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/**
 * A wave-A placeholder (V6-0, as V5-0's) for a query of the port that is not built yet. Every call
 * rejects, so a caller fails closed. V6-1 replaces each one in `queries.ts` and then deletes this class.
 */
export class StoreNotBuilt extends Error {
  override readonly name = 'StoreNotBuilt';
  constructor(readonly method: string) {
    super(`store: ${method} is not built yet`);
  }
}

interface PgErrorLike {
  code?: unknown;
  constraint?: unknown;
}

function pgCode(e: unknown): string | undefined {
  if (e === null || typeof e !== 'object') return undefined;
  const code = (e as PgErrorLike).code;
  return typeof code === 'string' ? code : undefined;
}

/** Maps a unique violation to `StoreConflictError('unique')`; every other error passes through. */
export function mapPgError(e: unknown): unknown {
  if (pgCode(e) === '23505') {
    const constraint = (e as PgErrorLike).constraint;
    return new StoreConflictError('unique', `unique constraint ${typeof constraint === 'string' ? constraint : ''}`);
  }
  return e;
}
