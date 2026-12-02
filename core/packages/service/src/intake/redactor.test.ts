// v1.x PRS (wave 3): triage's call into the redactor never throws and never hands on text the
// redactor did not return as redacted (PRS-2). The end-to-end half is `e2e/src/dp-prs-presidio.test.ts`.
import { maskRedactor, type Redactor } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { redactTriageText, TRIAGE_REDACT_FIELD } from './triage.js';

const of = (redact: Redactor['redact']): Redactor => ({ name: 'test', redact });

describe('PRS-2: redactTriageText', () => {
  it('asks for `request.text` and hands on the redacted text', async () => {
    const asked: string[] = [];
    const r = await redactTriageText(
      of(async (req) => {
        asked.push(req.field);
        return { ok: true, text: '[person] asked', found: { PERSON: 1 } };
      }),
      'Ana asked',
    );
    expect(asked).toEqual([TRIAGE_REDACT_FIELD]);
    expect(r).toEqual({ ok: true, text: '[person] asked' });
    expect(await redactTriageText(maskRedactor, 'token ghp_0123456789abcdefghij0123456789abcdef')).toMatchObject({
      ok: true,
    });
  });

  it('a failure, a throw or a broken answer is a fixed code and never the text', async () => {
    const down = await redactTriageText(
      of(async (req) => ({ ok: false, reason: 'unreachable', masked: req.text })),
      'Ana asked',
    );
    expect(down).toEqual({ ok: false, reason: 'unreachable' });
    const threw = await redactTriageText(
      of(async () => {
        throw new Error('Ana asked');
      }),
      'Ana asked',
    );
    expect(threw).toEqual({ ok: false, reason: 'internal' });
    for (const bad of [null, {}, { ok: true }, { ok: false, reason: 'Ana asked', masked: 'Ana asked' }]) {
      const r = await redactTriageText(
        of(async () => bad as never),
        'Ana asked',
      );
      expect(r).toEqual({ ok: false, reason: 'internal' });
      expect(JSON.stringify(r)).not.toContain('Ana');
    }
  });
});
