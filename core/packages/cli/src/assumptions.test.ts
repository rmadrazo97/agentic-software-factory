// What a plan took for granted is printed as its own block wherever the CLI shows the brief.
import { type BriefBody, BriefBodySchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { renderAcceptedBrief, renderBrief, renderItemHeader, renderNeedsYou } from './render.js';
import { briefView, itemStatus, LATER } from './testing/fixtures.js';

const ASSUMPTIONS = ['The old flag stays.', 'English only.'];
const BLOCK = 'It assumes (2)\n  1. The old flag stays.\n  2. English only.';

describe('assumptions in the brief view', () => {
  it('a draft and an accepted brief list each one; without them nothing changes', () => {
    expect(renderBrief('ASF-1', briefView({ assumptions: ASSUMPTIONS }))).toContain(BLOCK);
    expect(renderBrief('ASF-1', briefView()).endsWith('Questions (0)\n  none')).toBe(true);
    const session = { kind: 'session' as const, key: 'ASF-1', app: 'shop' };
    const brief = { title: 'T', intent: 'I', acceptance: ['A'] };
    expect(renderAcceptedBrief({ ...session, brief: { ...brief, assumptions: ASSUMPTIONS } })).toContain(BLOCK);
    expect(renderAcceptedBrief({ ...session, brief })).not.toContain('It assumes');
  });

  it('status and needs-you say how many, and neither changes the next command', () => {
    const now = new Date(LATER);
    const draft = (over = {}) => itemStatus({ state: 'triaged', brief: briefView(over) });
    expect(renderItemHeader(draft({ assumptions: ASSUMPTIONS }), now)).toContain(
      'brief: draft v1 (it makes 2 assumptions), waiting for you: factory accept ASF-1',
    );
    expect(renderItemHeader(draft(), now)).toContain('brief: draft v1, waiting for you: factory accept ASF-1');
    const row = {
      kind: 'brief' as const,
      id: 'brief:ASF-1:1',
      key: 'ASF-1',
      app: 'shop',
      title: 'T',
      route: 'direct' as const,
      acceptable: true,
      version: 1,
      acceptanceCount: 2,
      questionCount: 0,
      expiresAt: LATER,
    };
    const rows = (more: object) => renderNeedsYou({ rows: [{ ...row, ...more }] } as never);
    expect(rows({ assumptionCount: 1 })).toContain('0 questions, 1 assumption]  factory accept ASF-1');
    expect(rows({})).toContain('0 questions]  factory accept ASF-1');
  });

  // The accepted hash covers every served field, so each one a brief can have must be printed. A new
  // optional field fails here until `renderBrief` shows it. `crossApp` is refused on every door.
  it('prints every optional part a brief can have', () => {
    const parts: Record<string, Partial<BriefBody>> = {
      network: { network: { sources: [{ url: 'https://example.org/x.git', pin: 'v1' }] } },
      undo: {
        undo: { kind: 'take-back', key: 'GH-1', commit: 'a'.repeat(40), head: 'b'.repeat(40), tree: 'c'.repeat(40) },
      },
      assumptions: { assumptions: ASSUMPTIONS },
      onboardApp: { onboardApp: { related: ['other-app'] } },
    };
    const optional = Object.entries(BriefBodySchema.shape)
      .filter(([name, field]) => name !== 'crossApp' && field.safeParse(undefined).success)
      .map(([name]) => name);
    expect(Object.keys(parts).sort()).toEqual(optional.sort());
    const plain = renderBrief('ASF-1', briefView());
    for (const part of Object.values(parts)) expect(renderBrief('ASF-1', briefView(part))).not.toBe(plain);
  });
});
