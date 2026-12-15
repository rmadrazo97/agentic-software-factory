// plan-ofs WP8a (§13, §5, §14.4): the e2e generators write OFS trees. For each `FactoryOptions`
// field the scenarios use, the OFS tree `OfsGenerator.appFiles(o)` writes (`factory init --no-lock`,
// then the option at its OFS home) is a valid lock-less profile 1 tree, and its effective
// configuration deep-equals what the legacy reader builds from `appFiles(o)`: the old options map
// 1:1 onto `x-asf` fields. The scenarios themselves keep the legacy files until the service reads
// OFS trees (WP6b).
import { validateFactory } from '@asf/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OFS_UNMAPPED, OfsGenerator, validateOfsTree } from './support/ofs-repo.js';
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

  it('the generator writes what `factory init --no-lock` writes, with no lock', async () => {
    const files = await gen.appFiles({});
    expect(files['.factory/factory.lock']).toBeUndefined();
    for (const p of [
      '.factory/automations/development/automation.md',
      '.factory/automations/attended/automation.md',
      '.factory/runners/sandbox.yaml',
      '.factory/workers/triage/worker.md',
      '.factory/x-asf/packs/core/blueprint.yaml',
    ]) {
      expect(files[p], p).toBeDefined();
    }
  });
});
