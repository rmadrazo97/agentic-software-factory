// Typed errors of the claude-code adapter. Messages are fixed text: never a token, a model
// reply or a brief.

export type HarnessConfigErrorCode =
  | 'bad-binary'
  | 'bad-permission-mode'
  | 'bad-env'
  | 'bad-pinned-root'
  | 'bad-spike-s3';

/** `ClaudeHarnessOptions` were refused at construction (wiring error; the service does not start). */
export class HarnessConfigError extends Error {
  override readonly name = 'HarnessConfigError';
  constructor(
    readonly code: HarnessConfigErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export type HarnessLaunchErrorCode =
  | 'missing-mcp'
  | 'bad-mcp-url'
  | 'bad-token'
  | 'bad-model'
  | 'bad-turns'
  | 'bad-schema'
  | 'bad-kind'
  | 'bad-text'
  | 'bad-raise'
  | 'bad-host';

/** `launch` was given input it will not turn into an argv (a caller bug; the step does not run). */
export class HarnessLaunchError extends Error {
  override readonly name = 'HarnessLaunchError';
  constructor(
    readonly code: HarnessLaunchErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** `claude --version` on the harness host failed or printed no version. */
export class HarnessVersionError extends Error {
  override readonly name = 'HarnessVersionError';
  constructor(
    readonly code: 'unreadable' | 'timed-out',
    message: string,
  ) {
    super(message);
  }
}
