// plan-ofs WP8a (§13, §5, §14.4): the e2e generators write OFS trees. For each `FactoryOptions`
// field the scenarios use, the OFS tree `OfsGenerator.appFiles(o)` writes (`factory init --no-lock`,
// then the option at its OFS home) is a valid lock-less profile 1 tree, and its effective
// configuration deep-equals what the legacy reader builds from `appFiles(o)`: the old options map
// 1:1 onto `x-asf` fields. The scenarios themselves keep the legacy files until the service reads
// OFS trees (WP6b).
import { validateFactory } from '@asf/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { initAnswers, OFS_UNMAPPED, OfsGenerator, PACK_REF, validateOfsTree } from './support/ofs-repo.js';
import { appFiles, type FactoryOptions, REPO, STRANGER } from './support/repo.js';

const COMMIT = 'a'.repeat(40);
let gen: OfsGenerator;

beforeAll(async () => {
  gen = await OfsGenerator.create();
}, 120_000);
afterAll(async () => gen?.close());

function legacyConfig(o: FactoryOptions) {
  const files = new Map(Object.entries(appFiles(o)).map(([k, v]) => [k, Buffer.from(v)] as const));
  const report = validateFactory(files, { commit: COMMIT, controlRepo: REPO });
  expect(report.problems).toEqual([]);
  return report.config;
}

/** Every option the e2e files set, alone or in the groups they set them in. */
const CASES: Record<string, FactoryOptions> = {
  default: {},
  'route seat': { route: 'seat' },
  'route anthropic-api': { route: 'anthropic-api' },
  'route openrouter': { route: 'openrouter' },
  timeoutMinutes: { timeoutMinutes: 1 },
  maxOpenPRs: { maxOpenPRs: 1 },
  foreignApp: { foreignApp: { owner: STRANGER.login, name: 'their-app' } },
  packUrl: { packUrl: 'https://github.com/asf-packs/core-next' },
  require: { require: ['factory/verify', 'code-health'] },
  autoMerge: { autoMerge: { paths: ['docs/**'], maxLines: 50, require: ['factory/verify'] } },
  'autoMerge mode': { autoMerge: { paths: ['docs/**'], maxLines: 50, require: [], mode: 'low-risk' } },
  raiseTools: { raiseTools: true },
  'sandbox open (seat)': { route: 'seat', sandbox: { egress: 'open' }, sandboxCeilings: { egress: 'open' } },
  'sandbox none + hosts': {
    sandbox: { egress: 'none', allowHosts: ['registry.npmjs.org'] },
    sandboxCeilings: { allowHosts: ['registry.npmjs.org'] },
  },
  'sandbox none': { sandbox: { egress: 'none' } },
  'sandbox isolation container': { sandbox: { isolation: 'container' }, sandboxCeilings: { isolation: 'container' } },
  'sandbox mirrors + hosts': {
    sandbox: { allowHosts: ['example.com'] },
    sandboxCeilings: { allowHosts: ['example.com'] },
  },
  maxTurns: { maxTurns: 70 },
  maxBudgetUsd: { maxBudgetUsd: 2 },
  ceilingBudgetUsd: { ceilingBudgetUsd: 8 },
  'monthlyBudgetUsd null': { monthlyBudgetUsd: null },
  monthlyBudgetUsd: { monthlyBudgetUsd: 50 },
  'price null': { price: null },
  price: { price: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1.25, maxCallUsd: 1 } },
  levels: { levels: { ship: ['@octo-org/leads'], build: ['*'] } },
  appTriggers: { appTriggers: ['request', 'ci-failure'] },
  'reviews optional': { reviews: 'optional' },
  nextRunner: { nextRunner: true },
  'nextRunner seat': { nextRunner: true, route: 'seat', maxTurns: 30 },
  noApps: { noApps: true },
  securityPack: { securityPack: true },
  newProductPack: { newProductPack: true },
  'scanLanes schedule (security)': {
    securityPack: true,
    scanLanes: { nightly: { trigger: 'schedule', agent: 'security:scanner' } },
  },
  'scanLanes alert (security)': {
    securityPack: true,
    scanLanes: { logs: { trigger: 'alert', agent: 'security:log-triage' } },
  },
  'scanLanes schedule (core curator)': {
    scanLanes: { context: { trigger: 'schedule', agent: 'core:context-review' } },
  },
  'chatHistory true': { chatHistory: true },
  'chatHistory false': { chatHistory: false },
};

describe('WP8a: the e2e generators write OFS trees whose effective configuration is the legacy one', () => {
  for (const [name, o] of Object.entries(CASES)) {
    it(`${name}: a valid lock-less profile 1 tree, the same EffectiveConfig as appFiles`, async () => {
      const ofs = validateOfsTree(await gen.appFiles(o), { commit: COMMIT, controlRepo: REPO });
      expect(ofs.problems).toEqual([]);
      expect(ofs.config).toStrictEqual(legacyConfig(o));
    }, 60_000);
  }

  it('an option with no 1:1 OFS home is refused by name, never guessed', async () => {
    for (const k of OFS_UNMAPPED) {
      const o = { [k]: k === 'lock' ? 'version: 1\n' : ['x'] } as FactoryOptions;
      await expect(gen.appFiles(o)).rejects.toThrow(k);
    }
  });

  it('with no option on the seat route, the tree is exactly what `factory init --no-lock` writes', async () => {
    const files = await gen.appFiles({ route: 'seat' });
    const init = await gen.init(initAnswers({ route: 'seat' }));
    const factory = Object.fromEntries(
      Object.entries(files)
        .filter(([p]) => p.startsWith('.factory/'))
        .map(([p, t]) => [p.slice('.factory/'.length), t]),
    );
    expect(factory).toStrictEqual(Object.fromEntries(init));
    expect(factory['factory.lock']).toBeUndefined();
    for (const p of [
      'automations/development/automation.md',
      'automations/attended/automation.md',
      'runners/sandbox.yaml',
      'workers/triage/worker.md',
      'x-asf/packs/core/blueprint.yaml',
    ]) {
      expect(factory[p], p).toBeDefined();
    }
  });

  // Options the effective configuration of a lock-less tree cannot show (no pack is resolved): the
  // tree itself must carry them.
  it('packUrl is x-asf.packs.core.git', async () => {
    const url = 'https://github.com/asf-packs/core-next';
    const f = parse((await gen.appFiles({ packUrl: url }))['.factory/factory.yaml'] as string);
    expect(f['x-asf'].packs.core.git).toBe(url);
  });

  it('securityPack pins and vendors the security pack', async () => {
    const files = await gen.appFiles({ securityPack: true });
    const f = parse(files['.factory/factory.yaml'] as string);
    expect(f['x-asf'].packs.security).toEqual({ git: 'https://github.com/asf-packs/security', ref: PACK_REF });
    for (const p of [
      'workers/scanner/worker.md',
      'skills/security-scan/SKILL.md',
      'x-asf/packs/security/blueprint.yaml',
    ]) {
      expect(files[`.factory/${p}`], p).toBeDefined();
    }
    expect(Object.keys(f.blueprint.stages)).toContain('scan-scanner');
    const none = await gen.appFiles({});
    expect(parse(none['.factory/factory.yaml'] as string)['x-asf'].packs.security).toBeUndefined();
    expect(none['.factory/workers/scanner/worker.md']).toBeUndefined();
  });

  it('newProductPack pins and vendors the new-product pack', async () => {
    const files = await gen.appFiles({ newProductPack: true });
    const f = parse(files['.factory/factory.yaml'] as string);
    expect(f['x-asf'].packs['new-product']).toEqual({
      git: 'https://github.com/asf-packs/new-product',
      ref: PACK_REF,
    });
    expect(files['.factory/skills/new-product-new-product/SKILL.md']).toBeDefined();
    expect((await gen.appFiles({}))['.factory/skills/new-product-new-product/SKILL.md']).toBeUndefined();
  });

  it('a FactoryOptions key the generator does not know is refused', async () => {
    await expect(gen.appFiles({ surprise: 1 } as FactoryOptions)).rejects.toThrow('surprise');
  });
});
