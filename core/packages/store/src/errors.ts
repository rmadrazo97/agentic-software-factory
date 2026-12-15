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
      | 'denial'
      // v0.7 (V7-1): a malformed meter, call, spend query, notice or lease.
      | 'meter'
      | 'call'
      | 'spend'
      | 'notice'
      | 'lease'
      // v0.8 (V8-1): a malformed item ref, tracker cursor, replay row, person ID or operations patch.
      | 'item'
      | 'tracker'
      | 'replay'
      | 'person'
      | 'ops'
      // AU-17: a malformed lesson or lessons proposal.
      | 'lessons'
      // plan-ofs WP6b: applied settings that are not a JSON object.
      | 'applied-settings'
      | 'pause-pr',
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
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
