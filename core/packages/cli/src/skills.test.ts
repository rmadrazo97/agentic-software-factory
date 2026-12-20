// `factory skills <app>`: the skills grouped by source with who uses each (or why it is not loaded),
// then the tools with whether ceilings.tools allows them; --json as served; a plain line when the
// service is too old to serve the action.
import type { CatalogueSkill, SkillsCatalogueOutput } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestEnv, type TestEnv } from './testing/env.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

const SHA = 'abcdef1'.padEnd(40, '0');
const skill = (o: Partial<CatalogueSkill> & Pick<CatalogueSkill, 'id' | 'ref'>): CatalogueSkill => ({
  source: 'pack',
  pack: 'core',
  kind: 'skill',
  path: `packs/core/skills/${o.id}/SKILL.md`,
  url: null,
  description: '',
  body: '',
  truncated: false,
  bytes: 10,
  loaded: true,
  usedBy: { stages: [], workers: [], apps: [] },
  problem: null,
  ...o,
});
const OUT: SkillsCatalogueOutput = {
  mode: 'legacy',
  pin: [{ pack: 'core', ref: SHA }],
  control: { repo: 'acme/control', ref: SHA },
  skills: [
    skill({ id: 'conventions', ref: 'conventions', source: 'local', pack: null, loaded: false }),
    skill({
      id: 'house',
      ref: 'house',
      source: 'local',
      pack: null,
      usedBy: { stages: [], workers: [], apps: ['shop'] },
    }),
    skill({ id: 'triage', ref: 'core:triage', usedBy: { stages: ['triage'], workers: [], apps: [] } }),
    skill({ id: 'migrate', ref: 'core:migrate', loaded: false }),
    skill({ id: 'bad', ref: 'core:bad', loaded: false, problem: 'hidden text (comment) on line 3' }),
  ],
  skillsTruncated: true,
  tools: [
    { name: 'get_step_input', group: 'run', description: 'x', workers: ['*'], path: null, allowed: null },
    { name: 'raise', group: 'run', description: 'x', workers: ['core:implementer'], path: null, allowed: false },
    { name: 'status', group: 'mcp', description: 'x', workers: [], path: null, allowed: null },
  ],
};

describe('factory skills', () => {
  it('prints the skills by source with who uses them, then the tools', async () => {
    t.server.onOptional('skills', () => OUT);
    expect(await t.run('skills', 'shop')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('shop: 5 skills, 3 tools (legacy config; core@abcdef1)');
    expect(out).toContain('This factory (.factory/skills): 2');
    expect(out).toMatch(/conventions\s+Not loaded: no app lists it/);
    expect(out).toMatch(/house\s+apps shop/);
    expect(out).toContain('Pack core: 3');
    expect(out).toMatch(/core:triage\s+stages triage/);
    expect(out).toMatch(/core:migrate\s+Available, not attached/);
    expect(out).toMatch(/core:bad\s+problem: hidden text/);
    expect(out).toContain('Only the first 5 skills are listed.');
    expect(out).toContain('In runs: 2');
    expect(out).toContain('get_step_input · *');
    expect(out).toContain('raise · core:implementer · not allowed by ceilings.tools');
    expect(out).toContain('For your agents (MCP): 1');
    expect(out).toContain('Read only');
  });

  it('--json prints the answer as it is', async () => {
    t.server.onOptional('skills', () => OUT);
    expect(await t.run('skills', 'shop', '--json')).toBe(0);
    expect(JSON.parse(t.stdout())).toEqual(OUT);
  });

  it('an older service: says it does not serve skills yet', async () => {
    expect(await t.run('skills', 'shop')).not.toBe(0);
    expect(t.stderr()).toContain('does not serve skills yet');
  });
});
