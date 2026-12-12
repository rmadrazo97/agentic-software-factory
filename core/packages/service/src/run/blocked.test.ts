// GH-143 (spec GH-121/3): the blocker reason is masked and capped at 300 before it is stored or
// commented. The schema already refuses a longer reason; this covers the cap itself, which also
// holds for anything that reaches `maskBlockerReason` some other way.
import { STEP_LIMITS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { blockedComment, maskBlockerReason } from './blocked.js';

describe('maskBlockerReason (GH-143)', () => {
  const token = `ghp_${'c'.repeat(36)}`;

  it('masks secrets and caps an over-long reason at the limit, in UTF-16 units', () => {
    for (const filler of ['z'.repeat(600), '😀'.repeat(400)]) {
      const out = maskBlockerReason(`MARKER-1 ${token} ${filler}`);
      expect(out).toContain('MARKER-1');
      expect(out).not.toContain(token);
      expect(out.length).toBeLessThanOrEqual(STEP_LIMITS.blockerReason);
      expect(out.endsWith('…')).toBe(true);
    }
  });

  it('keeps a short reason as one masked line, and gives fixed text when nothing is left', () => {
    expect(maskBlockerReason(`needs\n${token}`)).toBe('needs [github-token]');
    expect(maskBlockerReason('  \n ')).toBe('(no reason given)');
  });

  it('puts the reason on one quoted line of the comment', () => {
    const c = blockedComment('a\nb');
    expect(c).toContain('> a b');
    expect(c).not.toContain(token);
  });
});
