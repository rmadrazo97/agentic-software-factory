import { StoreConflictError } from '@asf/api';

/**
 * A caller passed a value the store refuses before touching the database (a log entry that does
 * not match its event shape, a pause reason that is not a code). A programming error, not a
 * conflict: nothing was written. Messages hold codes only, never the offending value.
 */
export class StoreInputError extends Error {
  override readonly name = 'StoreInputError';
  constructor(
    readonly code: 'log-entry' | 'brief' | 'pause-reason' | 'worker-id' | 'run' | 'step',
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/** A wave-A placeholder (V3-0) for a v0.3 query V3-1 has not built yet. Nothing was written. */
export class StoreNotBuilt extends Error {
  override readonly name = 'StoreNotBuilt';
  constructor(readonly query: string) {
    super(`store: ${query} is not built yet`);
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
