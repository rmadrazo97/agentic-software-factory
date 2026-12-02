// v1.x PRS (V1x contracts design D1; plan v1.x PRS "Paths"): the `Redactor` contract suite. Every
// implementation (the built-in `maskRedactor`, `@asf/redactor-presidio`) runs it. Call at the top
// level of a test file.
import { mask, REDACT_FAILURES, type RedactField, type Redactor } from '@asf/api';
import { describe, expect, it } from 'vitest';

export interface RedactorContractEnv {
  readonly redactor: Redactor;
  /** A field the redactor is configured for. */
  readonly field: RedactField;
  /** Makes the redactor's backend fail (down, erroring). Absent for redactors that cannot fail. */
  readonly breakBackend?: () => void | Promise<void>;
  readonly cleanup?: () => void | Promise<void>;
}

/** Text the built-in mask must always remove, whatever else the redactor does (PRS-1). */
export const CONTRACT_SECRETS = [
  'alice.canary@example.com',
  'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
  '4111 1111 1111 1111',
  'sk-ant-api03-canaryCANARYcanary',
] as const;

const CORPUS: readonly string[] = [
  '',
  'plain text with nothing to hide',
  `Mail ${CONTRACT_SECRETS[0]} about the login bug`,
  `token ${CONTRACT_SECRETS[1]} leaked; card ${CONTRACT_SECRETS[2]}`,
  `key ${CONTRACT_SECRETS[3]}\nsecond line`,
  // Zero-width characters inside an email: the mask folds them away first.
  'alice\u200B.canary@exa\u200Dmple.com',
  // Astral characters and a lone surrogate.
  '😀😀 rocket 🚀 \ud800 done',
];

function leaks(text: string): string | undefined {
  return CONTRACT_SECRETS.find((s) => text.includes(s)) ?? (text.includes('canary@') ? 'canary@' : undefined);
}

export function redactorContract(name: string, make: () => Promise<RedactorContractEnv>): void {
  describe(`redactorContract: ${name}`, () => {
    it('names itself', async () => {
      const env = await make();
      try {
        expect(env.redactor.name).toMatch(/^[a-z0-9-]+$/);
      } finally {
        await env.cleanup?.();
      }
    });

    it('PRS-1: every success is a fixed point of mask and carries no masked secret', async () => {
      const env = await make();
      try {
        for (const text of CORPUS) {
          const r = await env.redactor.redact({ field: env.field, text });
          expect(r.ok, `input #${CORPUS.indexOf(text)}`).toBe(true);
          if (!r.ok) continue;
          expect(mask(r.text)).toBe(r.text);
          expect(leaks(r.text)).toBeUndefined();
          for (const n of Object.values(r.found)) expect(Number.isInteger(n) && n > 0).toBe(true);
        }
      } finally {
        await env.cleanup?.();
      }
    });

    it('never throws and never returns raw text for an unknown field', async () => {
      const env = await make();
      try {
        const text = `Mail ${CONTRACT_SECRETS[0]}`;
        // A field outside the closed list reaches no redactor from typed code; a cast stands for a bug.
        const r = await env.redactor.redact({ field: 'no.such-field' as RedactField, text });
        if (r.ok) expect(leaks(r.text)).toBeUndefined();
        else {
          expect(r.reason).toBe('field-not-configured');
          expect(r.masked).toBe(mask(text));
        }
      } finally {
        await env.cleanup?.();
      }
    });

    it('PRS-2: a failing backend fails closed with the mask-only copy and a fixed reason', async (ctx) => {
      const env = await make();
      try {
        if (!env.breakBackend) {
          ctx.skip();
          return;
        }
        await env.breakBackend();
        for (const text of CORPUS.filter((t) => t !== '')) {
          const r = await env.redactor.redact({ field: env.field, text });
          expect(r.ok).toBe(false);
          if (r.ok) continue;
          expect(REDACT_FAILURES).toContain(r.reason);
          expect(r.masked).toBe(mask(text));
          expect(leaks(r.masked)).toBeUndefined();
          expect(Object.keys(r).sort()).toEqual(['masked', 'ok', 'reason']);
        }
      } finally {
        await env.cleanup?.();
      }
    });
  });
}
