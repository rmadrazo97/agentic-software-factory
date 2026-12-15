// plan-ofs WP2b: the message helpers copied from S/problems.ts. Every message and fix passes `mask`
// and quotes at most a short slice of a value, because diagnostics reach the `config` action and its
// doors. `problem` is `diag` with the mask applied.
import { mask } from '@asf/api';
import { diag, type FactoryCode, type FactoryDiagnostic, type FactoryLayer, type Severity } from './diagnostics.js';

const QUOTE_MAX = 60;

/** A value quoted for a message: one line, capped, masked. */
export function quote(value: unknown): string {
  // Mask before capping, so a cut cannot hide a secret from the mask's patterns.
  let text = mask(typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value)));
  text = [...text].map((c) => (c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f ? '?' : c)).join('');
  if (text.length > QUOTE_MAX) text = `${text.slice(0, QUOTE_MAX - 1)}…`;
  return `'${text}'`;
}

/** A diagnostic with its message and fix masked; `line` from the parsed document when known. */
export function problem(
  code: FactoryCode,
  file: string,
  line: number | null,
  message: string,
  fix: string,
  extra: { severity?: Severity; layer?: FactoryLayer; path?: string } = {},
): FactoryDiagnostic {
  return diag(code, file, mask(message), mask(fix), { ...extra, line });
}

/** A notice (never refuses). */
export function notice(code: FactoryCode, file: string, line: number | null, message: string): FactoryDiagnostic {
  return problem(code, file, line, message, '', { severity: 'notice' });
}
