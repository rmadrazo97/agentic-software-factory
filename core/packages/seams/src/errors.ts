import type { Refusal } from './types.js';

/** `Sandbox.create` refused: a fail-closed check failed (leftover process, host reachable, mount). */
export class SandboxRefused extends Error {
  override readonly name = 'SandboxRefused';
  constructor(readonly refusals: Refusal[]) {
    super(`sandbox refused: ${refusals.map((r) => r.rule).join(', ')}`);
  }
}

/** Any other sandbox failure (transport down, unknown handle, bad tar). `code` is a fixed code. */
export class SandboxError extends Error {
  override readonly name = 'SandboxError';
  constructor(
    readonly code: 'unknown-handle' | 'transport' | 'bad-tar' | 'refused-binary' | 'internal',
    message: string,
  ) {
    super(message);
  }
}

/**
 * v0.6: `Proxy.start` refused the plan or its secrets (every refusal at once). Messages are fixed
 * text naming a field and index: never a host, header or secret.
 */
export class ProxyRefused extends Error {
  override readonly name = 'ProxyRefused';
  constructor(readonly refusals: Refusal[]) {
    super(`proxy refused: ${refusals.map((r) => r.rule).join(', ')}`);
  }
}

export const FORGE_ERROR_CODES = [
  'refused-branch',
  'head-moved',
  'not-fast-forward',
  'head-mismatch',
  'not-mergeable',
  'bad-token',
  'not-found',
  'rate-limited',
  'unavailable',
  // Console reviews (RV-3), `submitReview` only: the forge refused the review; the review client
  // cannot reach the repo (GitHub: the review App is not installed there).
  'review-rejected',
  'not-accessible',
] as const;
export type ForgeErrorCode = (typeof FORGE_ERROR_CODES)[number];

/** A forge refusal or failure. Callers decide on `code`; `message` is fixed text, never a token. */
export class ForgeError extends Error {
  override readonly name = 'ForgeError';
  constructor(
    readonly code: ForgeErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/**
 * v0.8 agentic defence: the dependency scanner or the advisory source could not answer (down, a
 * refused host, a malformed answer). The watch counts the rows "not checked" and closes nothing.
 */
export class AdvisoryUnavailable extends Error {
  override readonly name = 'AdvisoryUnavailable';
  readonly code = 'unavailable' as const;
  constructor(message: string) {
    super(message);
  }
}

/** v0.4: why `Telemetry.flush` failed: an HTTP status (a `3xx` is never followed), or no response at all. */
export type ExportFailureStatus = number | 'network' | 'timeout';

/**
 * `Telemetry.flush` rejects with this, and only this (plan-v0.4 §5). The message holds the status
 * only: never the endpoint, a header or anything the backend sent (telemetry invariant 4, inv-37).
 */
export class ExportFailed extends Error {
  override readonly name = 'ExportFailed';
  constructor(readonly status: ExportFailureStatus) {
    super(`OTLP export failed: ${status}`);
  }
}
