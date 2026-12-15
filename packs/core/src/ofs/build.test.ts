// plan-ofs §8.2, WP4: `build:ofs`. Its output is committed and golden-tested (a stale build fails
// here), each core stage composes exactly its kit composition, and the vendored packs make a valid
// profile 1 tree (the synthetic-tree check), which refuses an invalid vendored file.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkVendoredPacks } from '@asf/factory';
import { afterAll, describe, expect, it } from 'vitest';
import { KIT_COMPOSITION, REVIEW_COMPOSITION, SESSION_COMPOSITION } from '../layout.js';
import { type BuiltPack, buildOfs, OFS_PACK_NAMES, PACKS_DIR, stageOf, staleFiles } from './build.js';
import { checkBuilt, vendored } from './check.js';

const built = buildOfs();
const pack = (name: string) => built.packs.find((p) => p.name === name) as BuiltPack;

describe('plan-ofs §8.2: build:ofs (golden)', () => {
  it('builds every pack with no problem', () => {
    expect(built.problems).toEqual([]);
    expect(built.packs.map((p) => p.name)).toEqual([...OFS_PACK_NAMES]);
  });

  it('the committed ofs/ and x-asf/ are exactly the build (run `pnpm --filter @asf/pack-core run build:ofs`)', () => {
    for (const p of built.packs) expect(staleFiles(p), p.name).toEqual([]);
  });

  it('a changed, missing or extra file is reported as stale', () => {
    const core = pack('core');
    const files = new Map(core.files);
    files.set('ofs/stages/build.md', `${files.get('ofs/stages/build.md')}more\n`);
    files.delete('ofs/stages/fix.md');
    files.set('ofs/stages/extra.md', 'Extra.\n');
    expect(staleFiles({ ...core, files }).sort()).toEqual([
      'core/ofs/stages/build.md: stale',
      'core/ofs/stages/extra.md: not built yet',
      'core/ofs/stages/fix.md: not built by build:ofs',
    ]);
  });
});

describe('plan-ofs §6.5: each stage composes its kit (KIT_COMPOSITION, SESSION_COMPOSITION, the review kit)', () => {
  it('splits a composition into the stage file and the compose list', () => {
    const table = Object.fromEntries(
      Object.entries({ ...KIT_COMPOSITION, session: SESSION_COMPOSITION, review: REVIEW_COMPOSITION }).map(([k, v]) => [
        k,
        stageOf(v),
      ]),
    );
    expect(table).toEqual({
      triage: { file: ['triage'], compose: ['prompt', 'skill:core-kit-triage'] },
      build: { file: ['run', 'change'], compose: ['prompt', 'body'] },
      fix: { file: ['run', 'change', 'fix'], compose: ['prompt', 'body'] },
      verify: { file: ['run'], compose: ['prompt', 'skill:core-kit-verify'] },
      spec: { file: ['run', 'spec'], compose: ['prompt', 'skill:core-kit-interview', 'skill:core-kit-spec'] },
      onboard: { file: ['run', 'onboard'], compose: ['prompt', 'skill:core-kit-onboard'] },
      scan: { file: ['scan'], compose: ['prompt'] },
      ask: { file: ['ask'], compose: ['prompt', 'body', 'skill:core-kit-answer'] },
      session: { file: ['session'], compose: ['prompt'] },
      review: { file: ['run'], compose: ['prompt', 'skill:core-kit-review'] },
    });
  });

  describe('a fragment that differs from the kit is a build problem', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'asf-build-ofs-'));
    afterAll(() => rmSync(tmp, { recursive: true, force: true }));
    for (const name of OFS_PACK_NAMES) {
      cpSync(join(PACKS_DIR, name), join(tmp, name), {
        recursive: true,
        filter: (src) => !/\/(node_modules|dist)(\/|$)/.test(src),
      });
    }
    const fragment = join(tmp, 'core', 'ofs', 'blueprint.yaml');
    const original = readFileSync(fragment, 'utf8');

    it('a compose list', () => {
      writeFileSync(
        fragment,
        original.replace('compose: [prompt, "skill:core-kit-triage"]', 'compose: [prompt, body]'),
      );
      expect(buildOfs(tmp).problems).toEqual([
        'core: stage triage composes ["prompt","body"]; its kit is ["prompt","skill:core-kit-triage"]',
      ]);
    });

    it('a security scan stage that is not the add-on kit', () => {
      const sec = join(tmp, 'security', 'ofs', 'blueprint.yaml');
      const text = readFileSync(sec, 'utf8');
      writeFileSync(
        sec,
        text.replace(
          'compose: [prompt, body, "skill:security-scan"]',
          'compose: [prompt, body, "skill:security-log-triage"]',
        ),
      );
      writeFileSync(fragment, original);
      expect(buildOfs(tmp).problems).toEqual([
        'security: stage scan-scanner composes ["prompt","body","skill:security-log-triage"]; its kit is ["prompt","body","skill:security-scan"]',
      ]);
      writeFileSync(sec, text);
    });

    it("a stage's prompt file", () => {
      writeFileSync(
        fragment,
        original.replace('prompt: { file: stages/verify.md }', 'prompt: { file: stages/run.md }'),
      );
      expect(buildOfs(tmp).problems).toEqual(["core: stage verify's prompt file must be stages/verify.md"]);
    });
  });
});

describe('plan-ofs §8.2: the synthetic-tree check (O1-O5, A1, A2, A3)', () => {
  it('core alone, core with each add-on, and all four packs are valid profile 1 trees', () => {
    expect(checkBuilt(built.packs)).toEqual([]);
  });

  it('every vendored worker, stage and skill path is one the core pack provides', () => {
    const v = vendored([pack('core')]);
    expect(Object.keys(v).filter((p) => p.startsWith('workers/') && p.endsWith('/worker.md'))).toHaveLength(11);
    expect(v['x-asf/packs/core/blueprint.yaml']).toBeDefined();
    expect(v['x-asf/kit/stdin.yaml']).toBeDefined();
    expect(v['x-asf/packs/core/assets/onboard-scripts/detect']).toBeDefined();
    expect(Object.keys(v).some((p) => p.includes('pack.ofs.yaml'))).toBe(false);
  });

  it('refuses an invalid vendored file', () => {
    const packs = [pack('core'), pack('security')];
    const good = vendored(packs);
    const check = (patch: Record<string, string>) =>
      checkVendoredPacks({ ...good, ...patch }, ['core', 'security']).map((d) => `${d.code} ${d.file}`);
    const worker = 'workers/scanner/worker.md';
    const text = good[worker] as string;
    // A worker that overrides its model (refused in profile 1), a foreign x- key, an x-asf typo.
    expect(check({ [worker]: text.replace('---\n', '---\nmodel: tier/fast\n') })).toContain(
      `unsupported-in-profile ${worker}`,
    );
    expect(check({ [worker]: text.replace('---\n', '---\nx-warp: {}\n') })).toContain(`foreign-extension ${worker}`);
    expect(check({ [worker]: text.replace('  pack: security\n', '  pack: security\n  agent: x\n') })).toContain(
      `x-asf-schema ${worker}`,
    );
    // A stage file the blueprint names, gone.
    const { 'stages/scan.md': _scan, ...noScan } = good;
    expect(checkVendoredPacks(noScan, ['core', 'security']).map((d) => d.code)).toContain('prompt-file-missing');
  });

  it('reads the synthetic tree through A4 and A5 (guardrails and the effective configuration)', () => {
    const packs = [pack('core'), pack('security')];
    const good = vendored(packs);
    expect(checkVendoredPacks(good, ['core', 'security'])).toEqual([]);
    // A4: a scan stage whose worker names no agent has no lane agent (the fixture's scan automation).
    const worker = 'workers/scanner/worker.md';
    const unstaffed = (good[worker] as string).replace(/\n {2}agentRef: [^\n]+/, '');
    expect(unstaffed).not.toBe(good[worker]);
    expect(
      checkVendoredPacks({ ...good, [worker]: unstaffed }, ['core', 'security']).map((d) => `${d.code} ${d.file}`),
    ).toContain('guardrail.automation-lane automations/scan-scanner/automation.md');
  });
});
