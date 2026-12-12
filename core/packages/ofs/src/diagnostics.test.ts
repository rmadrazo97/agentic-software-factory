import { describe, expect, it } from 'vitest';
import { formatDiagnostic, OFS_CODES } from './diagnostics.js';

describe('diagnostic codes (§6.10)', () => {
  it('every code fits the served SpecProblem `rule` pattern, so it maps to `rule` unchanged', () => {
    for (const code of OFS_CODES) expect(code).toMatch(/^[a-z0-9][a-z0-9.-]{0,63}$/);
    expect(new Set(OFS_CODES).size).toBe(OFS_CODES.length);
  });

  it('formats one line: file:line severity code message (fix)', () => {
    expect(
      formatDiagnostic({
        code: 'unquoted-version',
        severity: 'error',
        layer: 'parse',
        file: 'factory.yaml',
        line: 1,
        message: 'schemaVersion is the number 0.1, not a string',
        fix: 'Quote it: schemaVersion: "0.1".',
      }),
    ).toBe(
      'factory.yaml:1 error unquoted-version schemaVersion is the number 0.1, not a string (Quote it: schemaVersion: "0.1".)',
    );
  });
});
