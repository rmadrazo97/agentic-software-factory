import { describe, expect, it } from 'vitest';
import { maskRedactor, redactText } from './redact.js';
import { FakeRedactor } from './testing/fakes.js';

// Built from code points so no invisible character sits in this file (Biome unescapes literals).
const ZWSP = String.fromCodePoint(0x200b);
const RLO = String.fromCodePoint(0x202e);
const RAW = 'mail ana@example.com, token ghp_abcdefghijklmnopqrstuvwxyz0123, customer Globex';

describe('redaction is a step: redactor, then the mask, always', () => {
  it('runs the mask by default', async () => {
    const r = await redactText(RAW, maskRedactor);
    if (!r.ok) throw new Error('mask failed');
    expect(r.via).toBe('mask');
    expect(r.text).not.toContain('ana@example.com');
    expect(r.text).not.toContain('ghp_');
    expect(r.text).toContain('[email]');
  });

  it('runs a redactor first and the mask after it', async () => {
    const red = new FakeRedactor({ words: ['Globex'] });
    const r = await redactText(RAW, red);
    if (!r.ok) throw new Error('redactor failed');
    expect(red.seen.map((s) => s.field)).toEqual(['shadow.text']);
    expect(r.via).toBe('fake+mask');
    expect(r.text).toContain('[redacted]');
    expect(r.text).not.toContain('Globex');
    expect(r.text).toContain('[email]');
  });

  it.each([
    ['unavailable', 'unreachable'],
    ['throw', 'internal'],
    ['non-result', 'internal'],
    ['hang', 'timeout'],
  ] as const)(
    'D1: a failing redactor (%s) is a refusal with a fixed reason, never a silent mask',
    async (behaviour, reason) => {
      const r = await redactText(RAW, new FakeRedactor({ behaviour }), 50);
      expect(r).toEqual({ ok: false, reason });
      expect(JSON.stringify(r)).not.toContain('ana@example.com');
    },
  );

  it('counts hidden text and folds it away', async () => {
    const r = await redactText(`run${ZWSP} this${RLO} now`);
    if (!r.ok) throw new Error('mask failed');
    expect(r.hiddenText.length).toBe(2);
    expect(r.text.includes(ZWSP) || r.text.includes(RLO)).toBe(false);
  });
});
