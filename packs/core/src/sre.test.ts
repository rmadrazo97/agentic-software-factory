// v0.8 (plan-v0.8 3.6, V8-7): the `sre` role card. `core` ships two agents (agents design); the
// card is held to the implementer's rules (40 lines, the five sections, vendor-neutral, no hidden
// text), asks for no tool, and no step kind composes it yet (V8-4 starts `sre` on the
// maintenance lane). The spec's `loadPack` reads the same folder (`packs.test.ts` in spec).
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findHiddenText, V08_STEP_KINDS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { corePack, PACK_ROOT } from './index.js';
import { AGENT_FILES, ROLE_CARD_MAX_LINES, ROLE_CARD_SECTIONS } from './layout.js';
import { readPackSources } from './sources.js';

const sre = (
  corePack.agents as typeof corePack.agents & { sre?: { name: string; card: string; tools: readonly string[] } }
).sre;

describe('the sre card', () => {
  it('ships beside the implementer as core:sre, with no tool', () => {
    expect(Object.keys(AGENT_FILES).sort()).toEqual(['answer', 'implementer', 'sre']);
    expect(sre?.name).toBe('core:sre');
    expect(sre?.tools).toEqual([]);
  });

  it('is a role card: at most 40 lines, the five sections, no hidden text, no vendor', () => {
    const card = sre?.card ?? '';
    expect(card.trimEnd().split('\n').length).toBeLessThanOrEqual(ROLE_CARD_MAX_LINES);
    for (const s of ROLE_CARD_SECTIONS) expect(card).toContain(`## ${s}`);
    expect(findHiddenText(card)).toEqual([]);
  });

  it('names the three event kinds, fixed-field briefs, and never silencing a check', () => {
    const card = sre?.card ?? '';
    expect(card).toMatch(/red check on the protected branch/);
    expect(card).toMatch(/update-bot pull request/);
    expect(card).toMatch(/security\s+advisory/);
    expect(card).toMatch(/fixed fields/);
    expect(card).toMatch(/Silence a failing test/);
    expect(card).toMatch(/production credential/);
  });

  it('is in no step kind’s kit text yet', () => {
    const body = (sre?.card ?? '').trim();
    for (const kind of V08_STEP_KINDS) expect(corePack.kitText[kind]).not.toContain(body);
    expect(corePack.sessionKitText).not.toContain(body);
  });

  it('the lint refuses an sre card whose metadata.name is not its file name', () => {
    const root = mkdtempSync(join(tmpdir(), 'asf-sre-'));
    try {
      for (const p of ['pack.yaml', 'package.json', 'agents', 'skills', 'kit']) {
        cpSync(join(PACK_ROOT, p), join(root, p), { recursive: true });
      }
      const file = join(root, AGENT_FILES.sre);
      writeFileSync(file, readFileSync(file, 'utf8').replace('name: sre', 'name: ops'));
      const { sources, problems } = readPackSources(root);
      expect(problems.map((p) => `${p.file} ${p.rule}`)).toContain('agents/sre.md name-mismatch');
      expect(sources).not.toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
