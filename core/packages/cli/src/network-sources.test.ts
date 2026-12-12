// GH-121 spec 2: the brief view before accept shows a fixed "Needs a network read" line with each
// source's URL and pin, so the owner accepts them knowingly; a brief without sources is shown as before.
import { describe, expect, it } from 'vitest';
import { networkLines, renderAcceptedBrief, renderBrief } from './render.js';
import { briefView } from './testing/fixtures.js';

const NETWORK = {
  sources: [
    { url: 'https://git.example.org/upstream/icons.git', pin: '3f9c2a7b8d1e4f60a5b2c9d8e7f6a1b2c3d4e5f6' },
    { url: 'https://files.example.org/data.csv', pin: 'v2.1.0' },
  ],
};

describe('GH-121 spec 2: network sources in the brief view', () => {
  it('renderBrief lists the mark and every URL and pin', () => {
    const out = renderBrief('ASF-1', briefView({ network: NETWORK }));
    expect(out).toContain('Needs a network read (2 sources)');
    expect(out).toContain(`  1. ${NETWORK.sources[0]?.url}  pin: ${NETWORK.sources[0]?.pin}`);
    expect(out).toContain(`  2. ${NETWORK.sources[1]?.url}  pin: ${NETWORK.sources[1]?.pin}`);
  });

  it('a brief without network sources renders exactly as before', () => {
    const out = renderBrief('ASF-1', briefView());
    expect(out).not.toContain('network');
    expect(out.endsWith('Questions (0)\n  none')).toBe(true);
  });

  it('networkLines is fixed text with one line per source', () => {
    expect(networkLines({ sources: [NETWORK.sources[1] as { url: string; pin: string }] })).toEqual([
      'Needs a network read (1 source)',
      '  1. https://files.example.org/data.csv  pin: v2.1.0',
    ]);
  });

  it('the accepted brief (factory brief) shows the sources a session gets', () => {
    const base = { kind: 'session' as const, key: 'ASF-1', app: 'shop' };
    const brief = { title: 'T', intent: 'I', acceptance: ['A'] };
    expect(renderAcceptedBrief({ ...base, brief: { ...brief, network: NETWORK } })).toContain(
      'Needs a network read (2 sources)',
    );
    expect(renderAcceptedBrief({ ...base, brief })).not.toContain('network');
  });
});
