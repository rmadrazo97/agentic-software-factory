import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALWAYS_HUMAN_PATHS, forbiddenClass } from '@asf/api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isPinned,
  loadNewProductPack,
  newProductPackFor,
  PACK_ROOT,
  PackError,
  PITCH_LINES,
  PinError,
  parsePitch,
  screenPitch,
} from './index.js';
import { INSTALLER_PATTERNS, TOOL_SERVER_PATTERNS } from './text-rules.js';

const PIN = {
  git: 'https://forge.example/factory/packs',
  ref: 'v0.1.0',
  commit: 'a'.repeat(40),
  contentHash: `sha256:${'b'.repeat(64)}`,
};
const MISSING_ROOT = join(tmpdir(), 'asf-no-such-pack-root');
const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.doUnmock('node:fs');
  vi.resetModules();
});

describe('off unless pinned', () => {
  it.each([
    ['no lock', null],
    ['an undefined lock', undefined],
    ['a lock with no packs', {}],
    ['an empty lock', { packs: {} }],
    ['a lock that pins only the core pack', { packs: { core: PIN } }],
    ['a lock whose alias is only inherited', { packs: Object.create({ 'new-product': PIN }) }],
  ])('%s: no pack, and no file is read', (_name, lock) => {
    expect(isPinned(lock)).toBe(false);
    expect(newProductPackFor(lock, MISSING_ROOT)).toBeNull();
  });

  it('importing the package reads no file', async () => {
    const reads: string[] = [];
    vi.resetModules();
    vi.doMock('node:fs', async (importOriginal) => {
      const fs = await importOriginal<typeof import('node:fs')>();
      const spy =
        <A extends unknown[], R>(name: string, fn: (...a: A) => R) =>
        (...a: A): R => {
          reads.push(`${name} ${String(a[0])}`);
          return fn(...a);
        };
      return {
        ...fs,
        readFileSync: spy('readFileSync', fs.readFileSync),
        readdirSync: spy('readdirSync', fs.readdirSync),
        statSync: spy('statSync', fs.statSync),
      };
    });
    const mod = await import('./index.js');
    expect(reads).toEqual([]);
    expect(mod.newProductPackFor({ packs: { core: PIN } })).toBeNull();
    expect(reads).toEqual([]);
    expect(mod.newProductPackFor({ packs: { 'new-product': PIN } })?.name).toBe('new-product');
    expect(reads.length).toBeGreaterThan(0);
  });

  it('a pinned pack loads, at the package version', () => {
    const pack = newProductPackFor({ packs: { core: PIN, 'new-product': PIN } });
    const pkg = JSON.parse(readFileSync(join(PACK_ROOT, 'package.json'), 'utf8')) as { version: string };
    expect(pack?.name).toBe('new-product');
    expect(pack?.version).toBe(pkg.version);
    expect(pack?.skills['new-product'].name).toBe('new-product:new-product');
    expect(pack?.stackReferences).toEqual(['nextjs']);
    expect(Object.keys(pack?.skills['new-product'].files ?? {}).sort()).toEqual([
      'checklists/baseline.md',
      'checklists/go-live.md',
      'references/stack-nextjs.md',
      'templates/HANDOVER.md',
      'templates/pitch.md',
    ]);
    expect(Object.isFrozen(pack)).toBe(true);
    expect(Object.isFrozen(pack?.skills['new-product'].files)).toBe(true);
  });

  it.each([
    ['a branch name as ref', { ...PIN, ref: 'main' }],
    ['a short commit', { ...PIN, commit: 'abc123' }],
    ['no content hash', { git: PIN.git, ref: PIN.ref, commit: PIN.commit }],
    ['a plain-http source', { ...PIN, git: 'http://forge.example/packs' }],
    ['an extra field', { ...PIN, enabled: true }],
    ['not an object', 'v0.1.0'],
  ])('a pin that is not a locked source fails closed and names the pack: %s', (_name, entry) => {
    expect(() => newProductPackFor({ packs: { 'new-product': entry } })).toThrow(PinError);
    expect(() => newProductPackFor({ packs: { 'new-product': entry } })).toThrow(/new-product pack refused/);
  });

  it('pinned text the lint would refuse fails closed at load', () => {
    const root = mkdtempSync(join(tmpdir(), 'asf-pack-np-'));
    temps.push(root);
    for (const entry of ['pack.yaml', 'package.json', 'skills']) {
      cpSync(join(PACK_ROOT, entry), join(root, entry), { recursive: true });
    }
    const file = join(root, 'skills/new-product/SKILL.md');
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n- Run \`npx skills add vendor/x\` first.\n`);
    expect(() => newProductPackFor({ packs: { 'new-product': PIN } }, root)).toThrow(PackError);
    expect(() => loadNewProductPack(root)).toThrow(/vendor-installer/);
  });
});

describe('the shipped skill text', () => {
  const pack = loadNewProductPack();
  const texts = (): [string, string][] => [
    ['SKILL.md', pack.skills['new-product'].body],
    ...Object.entries(pack.skills['new-product'].files),
  ];

  it('names no stack in SKILL.md (NPR-1) and loads the reference the pitch names', () => {
    const body = pack.skills['new-product'].body;
    expect(body).not.toMatch(/next\.?js|postgres|typescript|render\.yaml|\bRender\b/i);
    expect(body).toContain('references/stack-<id>.md');
    for (const line of PITCH_LINES) expect(body).toContain(`\`${line}\``);
  });

  it('carries no installer command and no tool-server registration in any file', () => {
    for (const [name, text] of texts()) {
      for (const [pattern] of INSTALLER_PATTERNS) expect(pattern.test(text), name).toBe(false);
      for (const pattern of TOOL_SERVER_PATTERNS) expect(pattern.test(text), name).toBe(false);
    }
  });

  it('keeps the human gates the skill relies on: workflow and owner files are always human in the api', () => {
    expect(ALWAYS_HUMAN_PATHS).toContain('.github/**');
    for (const path of ['.github/workflows/ci.yml', '.github/dependabot.yml', 'CODEOWNERS']) {
      expect(forbiddenClass(path, []), path).not.toBeNull();
    }
    expect(pack.skills['new-product'].body).toMatch(/attach a patch/);
    expect(pack.skills['new-product'].body).toMatch(/never deploys/);
  });

  it('marks every go-live item as a person step or a run check, and the founder signs off', () => {
    const golive = pack.skills['new-product'].files['checklists/go-live.md'] as string;
    const items = golive.split('\n').filter((l) => l.startsWith('- [ ] '));
    expect(items.length).toBeGreaterThan(5);
    for (const item of items) expect(item).toMatch(/^- \[ \] \((person|run)\) /);
    const person = items.filter((i) => i.includes('(person)')).join('\n');
    for (const step of [/Live keys/, /secret store/, /DNS/, /restore to a new instance/, /access gate/]) {
      expect(person).toMatch(step);
    }
    expect(golive).toMatch(/founder signs off/);
  });
});

describe('screenPitch', () => {
  const template = readFileSync(join(PACK_ROOT, 'skills/new-product/templates/pitch.md'), 'utf8');
  const answered = template
    .replace(/- Stack: <[^>]*>/, '- Stack: nextjs')
    .replace(/- Regulated data: <[^>]*>/, '- Regulated data: No.')
    .replace(/- Mobile app: <[^>]*>/, '- Mobile app: no')
    .replace(/- Repo: <[^>]*>/, '- Repo: Public')
    .replace(/- ([A-Za-z ]+): <[^>]*>/g, '- $1: an answer');

  it('returns every line as a question on the bare template', () => {
    expect(screenPitch(template, ['nextjs'])).toEqual({ outcome: 'questions', open: [...PITCH_LINES] });
  });

  it('puts a fully answered pitch on the standard path, with the reference to load', () => {
    expect(screenPitch(answered, ['nextjs'])).toEqual({ outcome: 'standard', reference: 'references/stack-nextjs.md' });
  });

  it('treats a stack with no reference as off-list', () => {
    expect(screenPitch(answered, [])).toEqual({ outcome: 'off-list', stack: 'nextjs' });
  });

  it('stops on regulated data before asking anything else', () => {
    const page = template.replace(/- Regulated data: <[^>]*>/, '- Regulated data: YES');
    expect(screenPitch(page, ['nextjs'])).toEqual({ outcome: 'off-path', reasons: ['regulated-data'] });
  });

  it('asks about an unanswered screening line rather than assuming no', () => {
    const page = answered.replace('- Mobile app: no', '- Mobile app: <yes or no>');
    expect(screenPitch(page, ['nextjs'])).toEqual({ outcome: 'questions', open: ['Mobile app'] });
  });

  it('refuses a screening line answered with neither yes nor no', () => {
    const page = answered.replace('- Mobile app: no', '- Mobile app: maybe later');
    expect(screenPitch(page, ['nextjs'])).toEqual({
      outcome: 'invalid',
      problems: ['"Mobile app" must be answered yes or no'],
    });
  });

  it('reads only list lines that start with a fixed label', () => {
    const { answers } = parsePitch(`${answered}\nStack: off-list\n  - Repo: private\n`);
    expect(answers.Stack).toBe('nextjs');
    expect(answers.Repo).toBe('Public');
  });
});
