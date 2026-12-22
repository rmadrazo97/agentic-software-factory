import { describe, expect, it } from 'vitest';
import { ACTION_NAMES, MCP_SESSION_ACTION_NAMES, OPTIONAL_ACTIONS } from './actions.js';
import {
  SKILLS_CATALOGUE_LIMITS,
  SkillsCatalogueInputSchema,
  SkillsCatalogueOutputSchema,
} from './skills-catalogue.js';

const SHA = 'a'.repeat(40);
const skill = {
  id: 'conventions',
  ref: 'conventions',
  source: 'local',
  pack: null,
  kind: 'skill',
  path: '.factory/skills/conventions/SKILL.md',
  url: `https://github.com/o/control/blob/${SHA}/.factory/skills/conventions/SKILL.md`,
  description: 'How this team writes code',
  body: '# Conventions\n',
  truncated: false,
  bytes: 80,
  loaded: false,
  usedBy: { stages: [], workers: [], apps: [] },
  problem: null,
};
const ok = {
  mode: 'legacy',
  pin: [{ pack: 'core', ref: SHA }],
  control: { repo: 'o/control', ref: SHA },
  skills: [skill],
  skillsTruncated: false,
  tools: [
    {
      name: 'raise',
      group: 'run',
      description: 'Raise a finding',
      workers: ['core:implementer'],
      path: 'packs/core/agents/implementer.md',
      allowed: true,
    },
    {
      name: 'status',
      group: 'mcp',
      description: 'Status',
      workers: [],
      path: 'core/packages/api/src/actions.ts',
      allowed: null,
    },
  ],
};

describe('the skills action', () => {
  it('is an optional read on the cli and console doors only: no MCP tool, no session, no chat', () => {
    const a = OPTIONAL_ACTIONS.skills;
    expect([...a.doors].sort()).toEqual(['cli', 'cli-https', 'console']);
    expect(a.mcpTool).toBeNull();
    expect(a.mutates).toBe(false);
    expect(a.path).toBe('/v1/skills');
    expect(ACTION_NAMES as readonly string[]).not.toContain('skills');
    expect(MCP_SESSION_ACTION_NAMES as readonly string[]).not.toContain('skills');
  });

  it('input: an app, nothing else', () => {
    expect(SkillsCatalogueInputSchema.safeParse({ app: 'shop' }).success).toBe(true);
    expect(SkillsCatalogueInputSchema.safeParse({ app: 'shop', all: true }).success).toBe(false);
    expect(SkillsCatalogueInputSchema.safeParse({ app: '../x' }).success).toBe(false);
    expect(SkillsCatalogueInputSchema.safeParse({}).success).toBe(false);
  });

  it('output: the contract shape; nulls where allowed; caps hold', () => {
    expect(SkillsCatalogueOutputSchema.safeParse(ok).success).toBe(true);
    const top = (o: Record<string, unknown>) => SkillsCatalogueOutputSchema.safeParse({ ...ok, ...o }).success;
    const one = (o: Record<string, unknown>) => top({ skills: [{ ...skill, ...o }] });
    expect(top({ mode: 'ofs' })).toBe(true);
    expect(top({ mode: 'v2' })).toBe(false);
    expect(top({ control: { repo: null, ref: SHA } })).toBe(true);
    expect(top({ control: { repo: 'o/c', ref: 'main' } })).toBe(false);
    expect(top({ pin: [{ pack: 'core', ref: 'v1.2.0' }] })).toBe(false);
    expect(top({ extra: 1 })).toBe(false);
    expect(top({ skillsTruncated: undefined })).toBe(false);
    expect(top({ skills: Array.from({ length: SKILLS_CATALOGUE_LIMITS.skills + 1 }, () => skill) })).toBe(false);
    expect(one({ source: 'pack', pack: 'core', kind: 'kit', url: null, loaded: true })).toBe(true);
    expect(one({ kind: 'agent' })).toBe(false);
    expect(one({ body: 'x'.repeat(SKILLS_CATALOGUE_LIMITS.bodyBytes) })).toBe(true);
    expect(one({ body: 'x'.repeat(SKILLS_CATALOGUE_LIMITS.bodyBytes + 1) })).toBe(false);
    expect(one({ body: 'é'.repeat(SKILLS_CATALOGUE_LIMITS.bodyBytes / 2 + 1) })).toBe(false);
    expect(one({ problem: 'hidden text' })).toBe(true);
    expect(one({ bytes: -1 })).toBe(false);
    expect(one({ bytes: null })).toBe(true);
    expect(one({ usedBy: { stages: ['spec'], workers: [], apps: ['shop'] } })).toBe(true);
    expect(one({ usedBy: { stages: [''], workers: [], apps: [] } })).toBe(false);
    expect(one({ usedBy: { stages: [], apps: [] } })).toBe(false);
    const tool = ok.tools[0] as Record<string, unknown>;
    expect(top({ tools: [{ ...tool, allowed: null, path: null }] })).toBe(true);
    expect(top({ tools: [{ ...tool, group: 'chat' }] })).toBe(false);
    expect(top({ tools: [{ ...tool, allowed: undefined }] })).toBe(false);
  });
});
