// WP-2 acceptance: the unclassified-leaf test (plan §9). Every leaf of every schema has exactly
// one row in the subset table; every row names a node that exists; §9's classes hold.
import { APP_TRIGGERS, ONBOARD_TRIGGERS, PRICE_ROW_KEYS } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { SchemaPath } from './schema-walk.js';
import { allSchemaContainers, allSchemaLeaves } from './schema-walk.js';
import type { SubsetRow } from './subset-table.js';
import { SUBSET_TABLE } from './subset-table.js';

/** Leaves with no row. Exported shape kept local: the test is the check. */
function unclassified(leaves: readonly SchemaPath[], table: readonly SubsetRow[]): SchemaPath[] {
  const rows = new Set(table.map((r) => r.path));
  return leaves.filter((l) => !rows.has(l));
}

const classOf = (path: string) => SUBSET_TABLE.find((r) => r.path === path)?.class;

describe('unclassified-leaf', () => {
  const leaves = allSchemaLeaves();

  it('walks all six schemas', () => {
    for (const prefix of ['factory:', 'policy:', 'agent:', 'pack:', 'lock:', 'models:']) {
      expect(leaves.some((l) => l.startsWith(prefix))).toBe(true);
    }
    expect(leaves.length).toBeGreaterThan(80);
  });

  it('every schema leaf has a row', () => {
    expect(unclassified(leaves, SUBSET_TABLE)).toEqual([]);
  });

  it('a new leaf without a row is caught', () => {
    expect(unclassified([...leaves, 'factory:spec.runners.default.limits.maxCpu'], SUBSET_TABLE)).toEqual([
      'factory:spec.runners.default.limits.maxCpu',
    ]);
  });

  it('every row names a schema leaf or container, once', () => {
    const nodes = new Set([...leaves, ...allSchemaContainers()]);
    const paths = SUBSET_TABLE.map((r) => r.path);
    expect(paths.filter((p) => !nodes.has(p))).toEqual([]);
    expect(paths.filter((p, i) => paths.indexOf(p) !== i)).toEqual([]);
  });

  it('every row has a reason; only enforced rows and inert containers narrow', () => {
    for (const row of SUBSET_TABLE) {
      expect(row.reason.length, row.path).toBeGreaterThan(10);
      if (row.narrow) expect(['enforced', 'inert'], row.path).toContain(row.class);
    }
  });
});

describe('the classes of plan §9', () => {
  const enforced = [
    'factory:spec.runners.default.harness.type',
    'factory:spec.runners.default.harness.version',
    'factory:spec.runners.default.model',
    'factory:spec.runners.default.limits.maxTurns',
    'factory:spec.runners.default.limits.timeoutMinutes',
    'factory:spec.lanes.*.triggers',
    'factory:spec.lanes.*.agent',
    'factory:spec.lanes.*.intake',
    'factory:spec.lanes.*.maxOpenPRs',
    'factory:spec.apps.*.repo',
    'policy:spec.apps.*.triggers',
    'policy:spec.areas[].apps',
    'policy:spec.areas[].paths',
    'policy:spec.areas[].maxTier',
    'policy:spec.mergeTiers.approveMerge.maxLines',
    'policy:spec.mergeTiers.approveMerge.require',
    'policy:spec.ceilings.maxTurns',
    'policy:spec.ceilings.timeoutMinutes',
    'policy:spec.ceilings.maxOpenPRs',
    'policy:spec.ceilings.models',
    'policy:spec.dataBoundaries.deny',
    'models:tiers.*',
    // v0.3 (plan-v0.3 §10 item 5): packs.core, packs.allow, pack policies, the lock, the pack manifest.
    'factory:spec.packs.*',
    'factory:spec.packs.*.git',
    'factory:spec.packs.*.ref',
    'factory:spec.policies',
    'policy:spec.packs',
    'policy:spec.packs.allow',
    'lock:',
    'lock:lockVersion',
    'lock:packs.*.git',
    'lock:packs.*.ref',
    'lock:packs.*.commit',
    'lock:packs.*.contentHash',
    'pack:',
    'pack:metadata.name',
    'pack:spec.requires.api',
  ];
  // v0.8 moved `runners.*` (for `next`), `apps.*.credentials` and `levels` to enforced. v1.x MAP
  // (wave 2 wiring): `apps.*.path` and `readers` are enforced (below); `environment` stays refused.
  const refused = [
    'agent:',
    'agent:spec.extends',
    'factory:spec.apps.*.environment',
    'policy:spec.areas[].ship',
    'policy:spec.areas[].build',
  ];

  it.each(enforced)('%s is enforced', (p) => expect(classOf(p)).toBe('enforced'));
  it.each(refused)('%s is refused', (p) => expect(classOf(p)).toBe('refused'));
});

describe('v0.8 moves (plan-v0.8 §4)', () => {
  const row = (p: string) => SUBSET_TABLE.find((r) => r.path === p);
  const narrow = (p: string, value: unknown, keys: string[] = []) =>
    row(p)?.narrow?.({ value, keys, docPath: [], factory: null }) ?? null;

  it.each([
    'policy:spec.levels',
    'policy:spec.levels.ship',
    'policy:spec.levels.build',
    'policy:spec.levels.propose',
    'policy:spec.apps.*.credentials',
    'policy:spec.apps.*.triggers',
    'policy:spec.dataBoundaries.history',
    'policy:spec.ceilings.models',
    'factory:spec.runners.*',
    'factory:spec.runners.*.harness.type',
    'factory:spec.runners.*.harness.version',
    'factory:spec.runners.*.model',
    'factory:spec.runners.*.sandbox',
    'factory:spec.runners.*.sandbox.isolation',
    'factory:spec.runners.*.sandbox.egress',
    'factory:spec.runners.*.sandbox.allowHosts',
    'factory:spec.runners.*.limits.maxTurns',
    'factory:spec.runners.*.limits.maxBudgetUsd',
    'factory:spec.runners.*.limits.timeoutMinutes',
  ])('%s: enforced', (p) => expect(classOf(p)).toBe('enforced'));

  it('mergeTiers.autoMerge stays report-only; areas[].ship/build and environment stay refused', () => {
    expect(classOf('policy:spec.mergeTiers.autoMerge')).toBe('report-only');
    for (const p of ['policy:spec.areas[].ship', 'policy:spec.areas[].build', 'factory:spec.apps.*.environment']) {
      expect(classOf(p), p).toBe('refused');
    }
  });

  it('v1.x MAP (wave 2 wiring): apps.*.path and readers are enforced by MAP rows with their narrowings', () => {
    expect(classOf('factory:spec.apps.*.path')).toBe('enforced');
    expect(classOf('policy:spec.apps.*.readers')).toBe('enforced');
    expect(narrow('factory:spec.apps.*.path', 'apps/web')).toBeNull();
    expect(narrow('factory:spec.apps.*.path', '../x')).toMatchObject({ refuse: expect.any(String) });
    expect(narrow('factory:spec.apps.*.path', '.github/x')).toMatchObject({ refuse: expect.any(String) });
    expect(narrow('policy:spec.apps.*.readers', ['*'], ['web'])).toBeNull();
    expect(narrow('policy:spec.apps.*.readers', ['*', 'api'], ['web'])).toMatchObject({ refuse: expect.any(String) });
    expect(narrow('policy:spec.apps.*.readers', ['web'], ['web'])).toMatchObject({ refuse: expect.any(String) });
  });

  it('apps.*.triggers admits request, the three event kinds, schedule and alert (v1.x TRG); backlog stays refused', () => {
    const p = 'policy:spec.apps.*.triggers';
    expect(narrow(p, [...ONBOARD_TRIGGERS])).toBeNull();
    expect(narrow(p, [])).toBeNull();
    expect(narrow(p, ['request', 'ci-failure'])).toBeNull();
    expect(narrow(p, [...APP_TRIGGERS])).toBeNull();
    for (const t of ['backlog', 'webhook']) {
      expect(narrow(p, ['request', t]), t).toMatchObject({ refuse: expect.stringContaining(`trigger ${t}`), at: [1] });
    }
  });

  it('dataBoundaries.history: none and aggregates; full stays refused', () => {
    const p = 'policy:spec.dataBoundaries.history';
    expect(narrow(p, 'none')).toBeNull();
    expect(narrow(p, 'aggregates')).toBeNull();
    expect(narrow(p, 'full')).toMatchObject({ refuse: expect.stringContaining('full') });
  });

  it('runners: next is the only runner beside default', () => {
    expect(narrow('factory:spec.runners.*', {}, ['next'])).toBeNull();
    for (const name of ['fast', 'deep', 'nexts']) {
      expect(narrow('factory:spec.runners.*', {}, [name]), name).toMatchObject({
        refuse: expect.stringContaining('default and next only'),
      });
    }
  });

  it('no enforced row still names decision 47 or v0.1 credentials', () => {
    for (const r of SUBSET_TABLE) expect(r.reason, r.path).not.toMatch(/decision 47|v0\.1 runs get no credentials/);
  });
});

describe('v0.7 moves (plan-v0.7 §4)', () => {
  const moved = [
    'factory:spec.runners.default.limits.maxBudgetUsd',
    'policy:spec.ceilings.maxBudgetUsd',
    'models:prices',
    'models:prices.*',
    'models:prices.*.input',
    'models:prices.*.output',
    'models:prices.*.cacheRead',
    'models:prices.*.cacheWrite',
    'models:prices.*.maxCallUsd',
    'models:monthlyBudgetUsd',
  ];
  it.each(moved)('%s: enforced', (p) => expect(classOf(p)).toBe('enforced'));

  it('no row still says route seat counts no dollars as a refusal', () => {
    for (const row of SUBSET_TABLE) if (row.class === 'refused') expect(row.reason, row.path).not.toMatch(/dollar/);
  });

  it('a price row has exactly the five keys of the api (no fee, markup or multiplier leaf)', () => {
    const leaves = allSchemaLeaves().filter((l) => l.startsWith('models:prices.*.'));
    expect(leaves.map((l) => l.slice('models:prices.*.'.length)).sort()).toEqual([...PRICE_ROW_KEYS].sort());
  });
});

describe('v0.6 moves (plan-v0.6 §4)', () => {
  const moved = [
    'factory:spec.runners.default.sandbox',
    'factory:spec.runners.default.sandbox.isolation',
    'factory:spec.runners.default.sandbox.egress',
    'factory:spec.runners.default.sandbox.allowHosts',
    'policy:spec.ceilings.isolation',
    'policy:spec.ceilings.egress',
    'policy:spec.ceilings.allowHosts',
  ];
  it.each(moved)('%s: refused → enforced', (p) => expect(classOf(p)).toBe('enforced'));

  it('no row still names the poc-vm sandbox or decision 55', () => {
    for (const row of SUBSET_TABLE) expect(row.reason, row.path).not.toMatch(/poc-vm|decision 55/);
  });

  it.each(['factory:spec.runners.default.sandbox.allowHosts', 'policy:spec.ceilings.allowHosts'])(
    '%s: public DNS names only (the plan refuses the rest, inv-53)',
    (p) => {
      const row = SUBSET_TABLE.find((r) => r.path === p);
      const narrow = (value: string[]) => row?.narrow?.({ value, keys: [], docPath: [], factory: null }) ?? null;
      expect(narrow([])).toBeNull();
      expect(narrow(['api.stripe.com', 'registry.npmjs.org'])).toBeNull();
      expect(narrow(['xn--bcher-kva.example', 'a1.b2.io'])).toBeNull();
      const refused: [string, string][] = [
        ['10.0.0.1', 'an IP literal'],
        ['169.254.169.254', 'an IP literal'],
        ['127.1', 'an IP literal'],
        ['0x7f.1', 'an IP literal'],
        ['2130706433', 'an IP literal'],
        ['example.123', 'an IP literal'],
        ['localhost', 'a single label'],
        ['metadata', 'a single label'],
        ['db.internal', 'a local-only name'],
        ['printer.local', 'a local-only name'],
        ['router.home.arpa', 'a local-only name'],
        ['1.0.0.127.in-addr.arpa', 'a local-only name'],
      ];
      for (const [host, why] of refused) {
        expect(narrow(['ok.example.com', host]), host).toMatchObject({ refuse: expect.stringContaining(why), at: [1] });
      }
    },
  );
});

describe('v0.5 moves (plan-v0.5 §4)', () => {
  it.each(['policy:spec.ceilings.maxRaisedPerDay', 'policy:spec.ceilings.maxOpenRaised'])('%s: inert → enforced', (p) =>
    expect(classOf(p)).toBe('enforced'),
  );

  it.each(['policy:spec.ceilings.tools', 'agent:spec.tools'])(
    '%s: refused → enforced for raise only (narrowed)',
    (p) => {
      const row = SUBSET_TABLE.find((r) => r.path === p);
      expect(row?.class).toBe('enforced');
      const narrow = (value: string[]) => row?.narrow?.({ value, keys: [], docPath: [], factory: null }) ?? null;
      expect(narrow(['raise'])).toBeNull();
      expect(narrow([])).toBeNull();
      expect(narrow(['raise', 'github'])).toMatchObject({ refuse: expect.stringContaining('github'), at: [1] });
      expect(narrow(['Raise'])).toMatchObject({ at: [0] });
    },
  );

  it('a local Agent file stays refused as a whole', () => {
    expect(classOf('agent:')).toBe('refused');
  });

  it('mergeTiers.autoMerge and its four leaves: refused → report-only', () => {
    for (const leaf of ['', '.apps', '.paths', '.maxLines', '.require']) {
      expect(classOf(`policy:spec.mergeTiers.autoMerge${leaf}`)).toBe('report-only');
    }
    expect(SUBSET_TABLE.filter((r) => r.class === 'report-only').map((r) => r.path)).toEqual([
      'policy:spec.mergeTiers.autoMerge',
      'policy:spec.mergeTiers.autoMerge.apps',
      'policy:spec.mergeTiers.autoMerge.paths',
      'policy:spec.mergeTiers.autoMerge.maxLines',
      'policy:spec.mergeTiers.autoMerge.require',
    ]);
  });

  it('no inert leaf remains', () => {
    expect(SUBSET_TABLE.filter((r) => r.class === 'inert')).toEqual([]);
  });
});

describe('v0.3 widening (plan-v0.3 §10 item 5)', () => {
  it('no packs, lock or pack leaf is inert', () => {
    const inertPacks = SUBSET_TABLE.filter(
      (r) => r.class === 'inert' && /^(factory:spec\.packs|policy:spec\.packs|lock:|pack:)/.test(r.path),
    );
    expect(inertPacks).toEqual([]);
  });

  it('a second app in another repo is enforced: its repo row has no single-app narrowing', () => {
    expect(SUBSET_TABLE.find((r) => r.path === 'factory:spec.apps.*.repo')?.class).toBe('enforced');
  });
});

describe('v0.2 widening', () => {
  it('the session lane maxOpenPRs is enforced with no narrowing: no inert session leaf remains', () => {
    const row = SUBSET_TABLE.find((r) => r.path === 'factory:spec.lanes.*.maxOpenPRs');
    expect(row?.class).toBe('enforced');
    expect(row?.narrow).toBeUndefined();
    expect(row?.reason).toContain('review slot');
  });
});
