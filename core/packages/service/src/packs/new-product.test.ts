// v1.x NPR (wave 3 wiring): the pinned new-product pack as a `spec` step reads it. Text only: the
// skill folder's Markdown support files, nothing else; hidden text or a non-UTF-8 file refuses the
// pack; off (no pin) reads nothing.
import type { AddOnPackContents, EffectiveConfig } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { PackRefused } from '../context.js';
import { effectiveConfig } from '../review/testing/context.js';
import {
  NEW_PRODUCT_FILE_CAPS,
  newProductKitFiles,
  newProductPackOf,
  newProductSkillFiles,
  withNewProductSkill,
} from './new-product.js';

const files = (o: Record<string, string | Buffer>) =>
  new Map(Object.entries(o).map(([k, v]) => [k, Buffer.isBuffer(v) ? v : Buffer.from(v, 'utf8')]));

const PACK: AddOnPackContents = {
  alias: 'new-product',
  version: '0.1.0',
  agents: {},
  skills: { 'new-product': { name: 'new-product:new-product', body: '# New product\n\nThe path.\n' } },
  source: null,
};

const LOCK = {
  alias: 'new-product' as const,
  git: 'https://github.com/asf-packs/new-product',
  ref: 'v0.1.0',
  commit: 'a'.repeat(40),
  contentHash: `sha256:${'b'.repeat(64)}`,
};
const pinned = (): EffectiveConfig => ({
  ...effectiveConfig({ owner: 'o', name: 'r' }, 'c'.repeat(40)),
  addOnPacks: { 'new-product': LOCK },
});

describe('newProductSkillFiles', () => {
  it('reads the skill folder’s references, checklists and templates; nothing else', () => {
    const out = newProductSkillFiles(
      files({
        'pack.yaml': 'kind: Pack\n',
        'skills/new-product/SKILL.md': '---\nname: new-product\n---\nbody\n',
        'skills/new-product/references/stack-nextjs.md': '# Next\n',
        'skills/new-product/checklists/baseline.md': '# Baseline\n',
        'skills/new-product/templates/HANDOVER.md': '# Handover\n',
        'skills/new-product/scripts/run.sh': 'rm -rf /\n',
        'skills/new-product/references/deep/x.md': 'nested\n',
        'src/index.ts': 'export {};\n',
      }),
    );
    expect(out).toEqual({
      'checklists/baseline.md': '# Baseline\n',
      'references/stack-nextjs.md': '# Next\n',
      'templates/HANDOVER.md': '# Handover\n',
    });
  });

  it.each([
    ['hidden text', `see ‮ this`],
    ['not UTF-8', Buffer.from([0xff, 0xfe, 0x00])],
    ['too large', 'x'.repeat(NEW_PRODUCT_FILE_CAPS.bytes + 1)],
  ])('%s refuses the pack', (_name, content) => {
    expect(() => newProductSkillFiles(files({ 'skills/new-product/checklists/go-live.md': content }))).toThrow(
      /new-product pack refused/,
    );
  });
});

describe('the spec kit while pinned', () => {
  it('the skill follows the core spec kit, with one line naming where its files are', () => {
    const np = { pack: PACK, files: { 'checklists/baseline.md': '# B\n' } };
    const text = withNewProductSkill('core spec kit\n', np, '../kit');
    expect(text).toBe(
      "core spec kit\n\n# New product\n\nThe path.\n\nThe new-product skill's files (references/, checklists/, templates/) are read-only in ../kit/new-product/.\n",
    );
    expect(newProductKitFiles(np)).toEqual([
      { pathRel: 'new-product/checklists/baseline.md', content: '# B\n', mode: 0o444 },
    ]);
    expect(withNewProductSkill('k\n', { pack: { ...PACK, skills: {} }, files: {} }, '../kit')).toBeNull();
  });

  it('off: no pin reads nothing; pinned with no loader or a refused pack is a rule (fail closed)', async () => {
    let calls = 0;
    const src = {
      loadNewProduct: async () => {
        calls += 1;
        throw new PackRefused('hash');
      },
    };
    expect(
      await newProductPackOf({ packSource: src }, effectiveConfig({ owner: 'o', name: 'r' }, 'c'.repeat(40))),
    ).toBeNull();
    expect(calls).toBe(0);
    expect(await newProductPackOf({ packSource: src }, pinned())).toEqual({ rules: ['pack-hash'] });
    expect(await newProductPackOf({}, pinned())).toEqual({ rules: ['pack-unavailable'] });
  });
});
