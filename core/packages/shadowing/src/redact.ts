// Redaction is a step, not a prompt (design). Every text of a take passes here before any model
// sees it: the person's redactor (api's `Redactor`, V1x contracts design D1: the built-in mask by
// default, or a local Presidio), and the mask on what it returns, always. A redactor that cannot
// do its job (`ok: false`, or one that breaks the contract by throwing, hanging or answering
// nothing) stops the prep with `redactor-unavailable:<reason>`: the mask-only copy is not what the
// person chose, so it is never staged in its place. They rerun naming `maskRedactor` if they want
// the mask alone (which still meets SHD-1).

import {
  findHiddenText,
  type HiddenTextHit,
  mask,
  maskRedactor,
  REDACT_FAILURES,
  type RedactFailure,
  type Redactor,
} from '@asf/api';

export { maskRedactor };

/** The field every shadowing text is redacted as (api `REDACT_FIELDS`). */
export const SHADOW_FIELD = 'shadow.text' as const;

export type RedactedText =
  | {
      readonly ok: true;
      readonly text: string;
      /** `mask` when only the mask ran, `<name>+mask` when a redactor ran first. */
      readonly via: string;
      /** Hidden-text hits in the input (security 3); the mask folds them away, the report keeps the count. */
      readonly hiddenText: readonly HiddenTextHit[];
    }
  | { readonly ok: false; readonly reason: RedactFailure };

export const DEFAULT_REDACT_TIMEOUT_MS = 30_000;

/** The refusal code a failed redaction stops the prep with (`redactor-unavailable:<reason>`). */
export const REDACTOR_UNAVAILABLE = 'redactor-unavailable';
export const redactorUnavailable = (reason: RedactFailure): string => `${REDACTOR_UNAVAILABLE}:${reason}`;

/**
 * Redacts one text: the redactor, then the mask. Never throws. `ok: false` when the redactor said
 * so, or broke the contract (threw, hung past `timeoutMs`, answered no result).
 */
export async function redactText(
  text: string,
  redactor: Redactor = maskRedactor,
  timeoutMs = DEFAULT_REDACT_TIMEOUT_MS,
): Promise<RedactedText> {
  const hiddenText = findHiddenText(text);
  if (redactor === maskRedactor) return { ok: true, text: mask(text), via: 'mask', hiddenText };
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => {
      abort.abort();
      resolve('timeout');
    }, timeoutMs);
  });
  try {
    const r = await Promise.race([
      Promise.resolve().then(() => redactor.redact({ field: SHADOW_FIELD, text }, abort.signal)),
      timeout,
    ]);
    if (r === 'timeout') return { ok: false, reason: 'timeout' };
    if (r === null || typeof r !== 'object') return { ok: false, reason: 'internal' };
    if (r.ok === true && typeof r.text === 'string') {
      return { ok: true, text: mask(r.text), via: `${redactor.name}+mask`, hiddenText };
    }
    const reason = r.ok === false && (REDACT_FAILURES as readonly string[]).includes(r.reason) ? r.reason : 'internal';
    return { ok: false, reason };
  } catch {
    return { ok: false, reason: 'internal' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
