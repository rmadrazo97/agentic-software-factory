/**
 * Exit codes: 0 done, 1 refused (by the service, a rule or the person), 2 could not run, 3 the
 * takeover check stopped `factory start` on hits (v0.2 §3.6 step 4: read them, then `--reviewed`).
 */
export const EXIT = { ok: 0, refused: 1, error: 2, takeoverHits: 3 } as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/** A failure the CLI reports as one line and an exit code (never a stack trace). */
export class CliError extends Error {
  override readonly name = 'CliError';
  constructor(
    message: string,
    readonly exitCode: ExitCode = EXIT.error,
  ) {
    super(message);
  }
}
