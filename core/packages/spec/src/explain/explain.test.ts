// V4-3 acceptance (plan-v0.4 §3.3, §8): every leaf of the four spec examples has an origin; a
// bounded value names its ceiling; for an accepted tree the rows equal the service's
// `EffectiveConfig`. Also the target filter, refusals as `load` answers them, and `--diff`'s data.
import { join } from 'node:path';
import type { EffectiveConfig, ExplainRow, PolicySpec, Repo } from '@asf/api';
import { ExplainRowSchema, FACTORY_FILES } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { loadWithPack, spec } from '../loader.js';
import type { DocPath } from '../parse.js';
import { walkDocument } from '../schema-walk.js';
import type { SchemaName } from '../schemas.js';
import { EXAMPLES_DIR, readDirFiles, V01_FIXTURE_DIR } from '../testing/tree-files.js';
import type { V01Docs } from '../testing/v01.js';
import { v01Files } from '../testing/v01.js';
import { readTree } from '../tree.js';
import { diffExplainRows, explainTree } from './index.js';

const controlRepo: Repo = { owner: 'octocat', name: 'control' };
const COMMIT = 'c'.repeat(40);

const LOCK = [
  'lockVersion: 1',
  'packs:',
  '  core:',
  '    git: https://github.com/asf-packs/core',
  '    ref: v0.1.0',
  `    commit: ${'a'.repeat(40)}`,
  `    contentHash: sha256:${'b'.repeat(64)}`,
  '',
].join('\n');

// Issue 32 (AU-11): the core pack and the visual add-on, each pinned from a folder of one repo.
const PATH_LOCK = [
  'lockVersion: 1',
  'packs:',
  '  core:',
  '    git: https://github.com/asf-packs/core',
  '    ref: v0.1.0',
  `    commit: ${'a'.repeat(40)}`,
  `    contentHash: sha256:${'b'.repeat(64)}`,
  '    path: packs/core',
  '  visual:',
  '    git: https://github.com/asf-packs/core',
  '    ref: v0.1.0',
  `    commit: ${'a'.repeat(40)}`,
  `    contentHash: sha256:${'d'.repeat(64)}`,
  '    path: packs/visual',
  '',
].join('\n');

function pathPacks(d: V01Docs): void {
  d.factory.spec.packs = {
    core: { git: 'https://github.com/asf-packs/core', ref: 'v0.1.0', path: 'packs/core' },
    visual: { git: 'https://github.com/asf-packs/core', ref: 'v0.1.0', path: 'packs/visual' },
  };
}

/** The service's path: only FACTORY_FILES. */
function serviceFiles(all: Map<string, Buffer | null>): Map<string, Buffer | null> {
  return new Map(FACTORY_FILES.map((f) => [f, all.get(f) ?? null]));
}

function rowsOf(files: Map<string, Buffer | null>, target?: string, packPolicies?: PolicySpec[]): ExplainRow[] {
  const r = spec.explain(files, target, { controlRepo, ...(packPolicies ? { packPolicies } : {}) });
  if (!r.ok) throw new Error(`refused: ${r.problems.map((p) => p.rule).join(', ')}`);
  return r.rows;
}

const at = (file: string, line: number) => ({ file, line });
const F = '.factory/factory.yaml';
const P = '.factory/policies/local.yaml';
const M = '.factory/models.yaml';

/** The line of `ceilings.<key>` in the generated (block style) local policy. */
function local(key: string, edit?: (d: V01Docs) => void): { file: string; line: number } {
  const text = (v01Files(edit).get(P) as Buffer).toString('utf8').split('\n');
  const ceilings = text.findIndex((l) => l.trim() === 'ceilings:');
  return at(P, text.findIndex((l, i) => i > ceilings && l.trim().startsWith(`${key}:`)) + 1);
}

describe('the v0.1 files of plan §9', () => {
  it('explain every effective value with its origin and the ceiling that bounds it', () => {
    expect(rowsOf(readDirFiles(V01_FIXTURE_DIR))).toEqual([
      { path: 'runner.harness.type', value: 'claude-code', origin: at(F, 10) },
      { path: 'runner.harness.version', value: '2.1.7', origin: at(F, 10) },
      {
        path: 'runner.model',
        value: 'tier/coding-mid',
        origin: at(F, 11),
        bound: { by: 'policy.ceilings.models', value: ['tier/coding-mid'] },
      },
      { path: 'runner.maxTurns', value: 60, origin: at(F, 12), bound: { by: 'policy.ceilings.maxTurns', value: 80 } },
      {
        path: 'runner.timeoutMinutes',
        value: 45,
        origin: at(F, 12),
        bound: { by: 'policy.ceilings.timeoutMinutes', value: 60 },
      },
      { path: 'lane.name', value: 'development', origin: at(F, 14) },
      { path: 'lane.triggers', value: ['request'], origin: at(F, 14) },
      { path: 'lane.agent', value: 'core:implementer', origin: at(F, 14) },
      { path: 'lane.intake', value: 'core:triage', origin: at(F, 14) },
      { path: 'lane.maxOpenPRs', value: 2, origin: at(F, 14), bound: { by: 'policy.ceilings.maxOpenPRs', value: 3 } },
      // v0.6: no sandbox block: the spec's defaults, bounded by the built-in ceilings.
      {
        path: 'lane.sandbox.isolation',
        value: 'vm',
        origin: 'built-in',
        bound: { by: 'policy.ceilings.isolation', value: 'vm' },
      },
      {
        path: 'lane.sandbox.egress',
        value: 'package-mirrors',
        origin: 'built-in',
        bound: { by: 'policy.ceilings.egress', value: 'package-mirrors' },
      },
      { path: 'lane.sandbox.allowHosts', value: [], origin: 'built-in' },
      {
        path: 'attended.maxOpenPRs',
        value: 2,
        origin: at(F, 15),
        bound: { by: 'policy.ceilings.maxOpenPRs', value: 3 },
      },
      { path: 'apps.my-app.repo', value: 'octocat/control', origin: at(F, 17) },
      { path: 'apps.my-app.triggers', value: ['request'], origin: at(P, 5) },
      { path: 'pack', value: null, origin: at(F, 6) },
      { path: 'policy.name', value: 'local', origin: at(P, 3) },
      { path: 'policy.apps.my-app.triggers', value: ['request'], origin: at(P, 5) },
      { path: 'policy.areas', value: [], origin: 'built-in' },
      { path: 'policy.approveMerge.maxLines', value: 200, origin: at(P, 6) },
      { path: 'policy.approveMerge.require', value: ['factory/verify'], origin: at(P, 6) },
      // v0.5: no auto-merge tier, no ceilings.tools (so no raise tool), the built-in raise caps.
      { path: 'policy.autoMerge', value: null, origin: 'built-in' },
      { path: 'policy.ceilings.tools', value: null, origin: 'built-in' },
      { path: 'policy.ceilings.models', value: ['tier/coding-mid'], origin: at(P, 7) },
      // v0.6: the built-in egress and floor; no policy lists a host.
      { path: 'policy.ceilings.egress', value: 'package-mirrors', origin: 'built-in' },
      { path: 'policy.ceilings.allowHosts', value: [], origin: 'built-in' },
      { path: 'policy.ceilings.maxTurns', value: 80, origin: at(P, 7) },
      { path: 'policy.ceilings.timeoutMinutes', value: 60, origin: at(P, 7) },
      { path: 'policy.ceilings.maxOpenPRs', value: 3, origin: at(P, 7) },
      { path: 'policy.ceilings.maxRaisedPerDay', value: 2, origin: 'built-in' },
      { path: 'policy.ceilings.maxOpenRaised', value: 3, origin: 'built-in' },
      { path: 'policy.ceilings.isolation', value: 'vm', origin: 'built-in' },
      { path: 'policy.deny', value: ['.env*', 'secrets/**'], origin: at(P, 8) },
      // v0.8: the service carries the history (the built-in default).
      { path: 'policy.history', value: 'aggregates', origin: 'built-in' },
      { path: 'policy.packsAllow', value: ['https://github.com/asf-packs/'], origin: 'built-in' },
      // GH-115 part 1: the default decision doors.
      { path: 'policy.decisionDoors', value: ['cli', 'console'], origin: 'built-in' },
      { path: 'models.provider', value: 'anthropic', origin: at(M, 2) },
      { path: 'models.plan', value: 'seat', origin: at(M, 3) },
      { path: 'models.tiers.tier/coding-mid', value: 'model-id-from-setup', origin: at(M, 4) },
    ]);
  });

  it('are the same through FACTORY_FILES only (what the service reads), and every row fits the wire schema', () => {
    const all = readDirFiles(V01_FIXTURE_DIR);
    const rows = rowsOf(serviceFiles(all));
    expect(rows).toEqual(rowsOf(all));
    for (const r of rows) expect(ExplainRowSchema.parse(r)).toEqual(r);
  });

  it('show `repo: .` as `.` when the control repo is not given', () => {
    const r = spec.explain(readDirFiles(V01_FIXTURE_DIR));
    expect(r.ok && r.rows.find((x) => x.path === 'apps.my-app.repo')?.value).toBe('.');
  });
});

// ---- rows equal EffectiveConfig ----

/** Rebuilds an object from rows (independent of the module's own flattening). */
function unflatten(rows: readonly ExplainRow[]): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const r of rows) {
    const segs = r.path.split('.').flatMap((s) => {
      const m = /^([^[]+)\[(\d+)\]$/.exec(s);
      return m ? [m[1] as string, Number(m[2])] : [s];
    });
    let node: Record<string | number, unknown> = root;
    segs.forEach((seg, i) => {
      if (i === segs.length - 1) {
        node[seg] = r.value;
        return;
      }
      const next = segs[i + 1];
      node[seg] ??= typeof next === 'number' ? [] : {};
      node = node[seg] as Record<string | number, unknown>;
    });
  }
  return root;
}

/** EffectiveConfig as explain shows it: no commit, a repo as `owner/name`, no empty objects. */
function shown(config: EffectiveConfig): Record<string, unknown> {
  const { commit: _commit, ...rest } = structuredClone(config) as EffectiveConfig;
  const apps = Object.fromEntries(
    Object.entries(rest.apps).map(([n, a]) => [n, { ...a, repo: `${a.repo.owner}/${a.repo.name}` }]),
  );
  const policy: Record<string, unknown> = { ...rest.policy };
  if (Object.keys(rest.policy.apps).length === 0) delete policy.apps;
  return JSON.parse(JSON.stringify({ ...rest, apps, policy })) as Record<string, unknown>;
}

const VARIANTS: Record<string, { edit?: (d: V01Docs) => void; extra?: Record<string, string | null> }> = {
  fixture: {},
  'no ceilings set (each ceiling falls back to the setting it bounds)': {
    edit: (d) => {
      delete d.policy.spec.ceilings;
    },
  },
  'session lane larger than the request lane, no ceiling': {
    edit: (d) => {
      delete d.policy.spec.ceilings;
      if (d.factory.spec.lanes.attended) d.factory.spec.lanes.attended.maxOpenPRs = 4;
    },
  },
  'no session lane, no approve-merge tier, no deny list': {
    edit: (d) => {
      delete d.factory.spec.lanes.attended;
      delete d.policy.spec.mergeTiers;
      delete d.policy.spec.dataBoundaries;
    },
  },
  'areas, one without maxTier (dropped by the effective config)': {
    edit: (d) => {
      d.policy.spec.areas = [
        { paths: ['docs/**'] },
        { apps: ['my-app'], paths: ['db/**', 'api/**'], maxTier: 'full-review' },
        { paths: ['infra/**'], maxTier: 'full-review' },
      ];
    },
  },
  'an app gate with no triggers, a second app, local packs.allow': {
    edit: (d) => {
      d.factory.spec.apps = { 'my-app': { repo: '.' }, web: { repo: 'https://github.com/octocat/web' } };
      d.policy.spec.apps = { 'my-app': {}, web: { triggers: [] } };
      d.policy.spec.packs = { allow: ['https://github.com/asf-packs/core'] };
    },
  },
  'a lock that agrees': { extra: { '.factory/factory.lock': LOCK } },
  // Issue 32 (AU-11, AU-19): the core pack and the visual add-on pinned from folders (`path`).
  'packs pinned from folders (path), with a visual add-on': {
    edit: pathPacks,
    extra: { '.factory/factory.lock': PATH_LOCK },
  },
};

describe('rows equal the service EffectiveConfig', () => {
  it.each(Object.keys(VARIANTS))('%s', (name) => {
    const v = VARIANTS[name] ?? {};
    const files = serviceFiles(v01Files(v.edit, v.extra));
    const loaded = spec.load({ files, commit: COMMIT, controlRepo });
    if (!loaded.ok) throw new Error(loaded.problems.map((p) => p.rule).join(', '));
    const rows = rowsOf(files);
    expect(unflatten(rows)).toEqual(shown(loaded.config));
    expect(new Set(rows.map((r) => r.path)).size).toBe(rows.length);
  });

  it('a ceiling no policy sets takes the origin of the setting it falls back to, and bounds nothing', () => {
    const rows = rowsOf(v01Files(VARIANTS['no ceilings set (each ceiling falls back to the setting it bounds)']?.edit));
    const row = (p: string) => rows.find((r) => r.path === p);
    expect(row('policy.ceilings.maxTurns')).toEqual({
      path: 'policy.ceilings.maxTurns',
      value: 60,
      origin: row('runner.maxTurns')?.origin,
    });
    expect(row('policy.ceilings.maxOpenPRs')?.origin).toEqual(row('lane.maxOpenPRs')?.origin);
    expect(row('policy.ceilings.models')?.value).toEqual(['tier/coding-mid']);
    expect(row('runner.maxTurns')?.bound).toBeUndefined();
    expect(row('lane.maxOpenPRs')?.bound).toBeUndefined();
  });

  it('a lock that agrees is the pack, from the lock lines', () => {
    const rows = rowsOf(v01Files(undefined, { '.factory/factory.lock': LOCK }), 'pack');
    expect(rows.map((r) => [r.path, r.origin])).toEqual([
      ['pack.alias', at('.factory/factory.lock', 3)],
      ['pack.git', at('.factory/factory.lock', 4)],
      ['pack.ref', at('.factory/factory.lock', 5)],
      ['pack.commit', at('.factory/factory.lock', 6)],
      ['pack.contentHash', at('.factory/factory.lock', 7)],
    ]);
    // Issue 32: a pack at the repo root (no `path`) has no path row, effective or as written.
    const all = explainTree(v01Files(undefined, { '.factory/factory.lock': LOCK }), { controlRepo }).rows;
    expect(all.map((r) => r.path).filter((p) => p.endsWith('.path'))).toEqual([]);
  });

  it('issue 32: packs pinned from folders explain their path, from factory.yaml and the lock', () => {
    const files = v01Files(pathPacks, { '.factory/factory.lock': PATH_LOCK });
    const L = '.factory/factory.lock';
    const yaml = (files.get(F) as Buffer).toString('utf8').split('\n');
    const line = (needle: string, from = 0) => yaml.findIndex((l, i) => i >= from && l.includes(needle)) + 1;
    // Every row, factory.yaml's and the lock's as written included (explainTree, under the full spec).
    const all = explainTree(files, { controlRepo }).rows;
    const pick = (rows: readonly ExplainRow[], prefix: string) =>
      rows.filter((r) => r.path.startsWith(prefix)).map((r) => [r.path, r.value, r.origin]);
    const visualAt = line('visual:');
    expect(pick(all, 'packs.')).toEqual([
      ['packs.core.git', 'https://github.com/asf-packs/core', at(F, line('git:'))],
      ['packs.core.ref', 'v0.1.0', at(F, line('ref:'))],
      ['packs.core.path', 'packs/core', at(F, line('path: packs/core'))],
      ['packs.visual.git', 'https://github.com/asf-packs/core', at(F, line('git:', visualAt))],
      ['packs.visual.ref', 'v0.1.0', at(F, line('ref:', visualAt))],
      ['packs.visual.path', 'packs/visual', at(F, line('path: packs/visual'))],
    ]);
    expect(pick(all, 'lock.').filter(([p]) => String(p).endsWith('.path'))).toEqual([
      ['lock.core.path', 'packs/core', at(L, 8)],
      ['lock.visual.path', 'packs/visual', at(L, 14)],
    ]);
    for (const r of all) expect(ExplainRowSchema.parse(r)).toEqual(r);
    // The effective rows (what `factory explain` prints): the core pack's path and the visual add-on.
    const rows = rowsOf(files);
    expect(pick(rows, 'pack.path')).toEqual([['pack.path', 'packs/core', at(L, 8)]]);
    expect(pick(rows, 'addOnPacks.')).toEqual([
      ['addOnPacks.visual.alias', 'visual', at(L, 9)],
      ['addOnPacks.visual.git', 'https://github.com/asf-packs/core', at(L, 10)],
      ['addOnPacks.visual.ref', 'v0.1.0', at(L, 11)],
      ['addOnPacks.visual.commit', 'a'.repeat(40), at(L, 12)],
      ['addOnPacks.visual.contentHash', `sha256:${'d'.repeat(64)}`, at(L, 13)],
      ['addOnPacks.visual.path', 'packs/visual', at(L, 14)],
    ]);
    // The check guide 08 step 2 runs.
    expect(spec.explain(files, 'policy.autopilot', { controlRepo }).ok).toBe(true);
  });

  it('values the service does not carry are not rows (levels); v0.5 carries the raise caps, v0.6 the egress, v0.8 the history', () => {
    const edit = (d: V01Docs) => {
      d.policy.spec.ceilings = { ...d.policy.spec.ceilings, maxRaisedPerDay: 1 };
    };
    const files = v01Files(edit);
    const rows = rowsOf(files);
    // No policy sets levels: the effective policy carries none, so no row.
    expect(rows.map((r) => r.path).filter((p) => p.startsWith('policy.levels'))).toEqual([]);
    expect(rows.find((r) => r.path === 'policy.history')?.origin).toBe('built-in');
    expect(rows.find((r) => r.path === 'policy.ceilings.egress')?.origin).toBe('built-in');
    expect(rows.find((r) => r.path === 'policy.ceilings.maxRaisedPerDay')).toEqual({
      path: 'policy.ceilings.maxRaisedPerDay',
      value: 1,
      origin: local('maxRaisedPerDay', edit),
    });
    // The full-spec report shows the history too.
    const full = explainTree(files, { controlRepo }).rows;
    expect(full.find((r) => r.path === 'policy.history')?.origin).toBe('built-in');
  });

  it('v0.5: an auto-merge tier and ceilings.tools are rows equal to the effective config', () => {
    const edit = (d: V01Docs) => {
      d.policy.spec.mergeTiers = {
        ...d.policy.spec.mergeTiers,
        autoMerge: { paths: ['docs/**'], maxLines: 40 },
      };
      d.policy.spec.ceilings = { ...d.policy.spec.ceilings, tools: ['raise'] };
    };
    const rows = rowsOf(v01Files(edit), 'policy');
    const value = (path: string) => rows.find((r) => r.path === path)?.value;
    expect(value('policy.autoMerge.apps')).toBeNull(); // omitted: every app
    expect(value('policy.autoMerge.paths')).toEqual(['docs/**']);
    expect(value('policy.autoMerge.maxLines')).toBe(40);
    expect(value('policy.autoMerge.require')).toEqual([]);
    expect(value('policy.ceilings.tools')).toEqual(['raise']);
    expect(rows.find((r) => r.path === 'policy.autoMerge')).toBeUndefined();
  });
});

describe('pack policies', () => {
  const listed = (d: V01Docs) => {
    d.factory.spec.policies = ['local', 'core:baseline'];
  };

  it('combine as origin `pack` and tighten the bound they set', () => {
    const rows = rowsOf(v01Files(listed), undefined, [{ ceilings: { maxOpenPRs: 2, maxTurns: 90 } }]);
    const row = (p: string) => rows.find((r) => r.path === p);
    expect(row('policy.ceilings.maxOpenPRs')).toEqual({ path: 'policy.ceilings.maxOpenPRs', value: 2, origin: 'pack' });
    expect(row('lane.maxOpenPRs')?.bound).toEqual({ by: 'policy.ceilings.maxOpenPRs', value: 2 });
    // A pack can only tighten: the local 80 stays, from the local file.
    expect(row('policy.ceilings.maxTurns')).toEqual({
      path: 'policy.ceilings.maxTurns',
      value: 80,
      origin: local('maxTurns', listed),
    });
  });

  it('equal the service config applied with the pack', () => {
    const files = serviceFiles(v01Files(listed));
    const packs: PolicySpec[] = [{ ceilings: { maxOpenPRs: 2 }, dataBoundaries: { deny: ['vendor/**'] } }];
    // `load` refuses a listed pack policy it has not been given; the service applies with the pack.
    expect(spec.load({ files, commit: COMMIT, controlRepo }).ok).toBe(false);
    const applied = loadWithPack({
      files,
      commit: COMMIT,
      controlRepo,
      packPolicies: new Map(packs.map((p) => ['baseline', p])),
    });
    if (!applied.ok) throw new Error(applied.problems.map((p) => p.rule).join(', '));
    const rows = rowsOf(files, undefined, packs);
    expect(unflatten(rows)).toEqual(shown(applied.config));
    expect(rows.find((r) => r.path === 'policy.deny')).toEqual({
      path: 'policy.deny',
      value: ['.env*', 'secrets/**', 'vendor/**'],
      origin: 'pack',
    });
  });

  it('request V4-3: a map by name combines like the list, and a listed name missing from it is refused', () => {
    const spec2: PolicySpec = { ceilings: { maxOpenPRs: 2, maxTurns: 90 } };
    const byMap = spec.explain(v01Files(listed), undefined, {
      controlRepo,
      packPolicies: new Map([['baseline', spec2]]),
    });
    expect(byMap).toEqual(spec.explain(v01Files(listed), undefined, { controlRepo, packPolicies: [spec2] }));
    const missing = spec.explain(v01Files(listed), undefined, {
      controlRepo,
      packPolicies: new Map([['other', spec2]]),
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.problems.map((p) => p.rule)).toContain('resolve.ref-dangling');
  });

  it('without them, the rows hold the local policy only (the pack is checked when it is fetched)', () => {
    const rows = rowsOf(v01Files(listed));
    expect(rows.find((r) => r.path === 'policy.ceilings.maxOpenPRs')?.origin).toEqual(local('maxOpenPRs', listed));
  });
});

// ---- every leaf of the four spec examples ----

const EXAMPLES = ['hello-world', 'multi-app', 'startup', 'pack'];

type PolicyDoc = { spec: { areas?: { paths: string[] }[] } };

/** The row a manifest leaf is explained by (a policy leaf: the combined policy's row). */
function rowPathOf(
  kind: SchemaName,
  file: string,
  docPath: DocPath,
  rows: readonly ExplainRow[],
  readArea: (file: string, i: number) => unknown,
): string | null {
  const [top, ...rest] = docPath.map(String);
  if (top === 'apiVersion' || top === 'kind') return null; // the envelope: the document's type, not a value
  const fileName = /([^/]+)\.(yaml|md)$/.exec(file)?.[1] ?? '';
  const packRepo = !file.startsWith('.factory/');
  switch (kind) {
    case 'factory': {
      if (top === 'metadata') return 'name';
      const [block, key, ...leaf] = rest;
      if (block === 'policies') return 'policies';
      // v0.7: the dollar cap keeps its `limits.` segment (`EffectiveRunner.limits.maxBudgetUsd`).
      if (block === 'runners') {
        const nested = leaf[0] === 'harness' || leaf.at(-1) === 'maxBudgetUsd';
        return `runners.${key}.${nested ? leaf.join('.') : leaf.at(-1)}`;
      }
      return `${block}.${key}.${leaf.join('.')}`;
    }
    case 'policy': {
      const prefix = packRepo ? `policy/${fileName}` : 'policy';
      if (top === 'metadata') return packRepo ? `${prefix}.` : 'policy.name';
      const [block, ...leaf] = rest;
      if (block === 'mergeTiers')
        return `${prefix}.${leaf[0] === 'autoMerge' ? 'autoMerge' : 'approveMerge'}.${leaf[1]}`;
      if (block === 'dataBoundaries') return `${prefix}.${leaf[0] === 'deny' ? 'deny' : 'history'}`;
      if (block === 'packs') return `${prefix}.packsAllow`;
      if (block === 'areas') {
        // The combined area with the same paths and apps (the table merges areas by identity).
        const area = Number(leaf[0]);
        const doc = readArea(file, area);
        const match = rows.find(
          (r) => /^policy\.areas\[\d+\]\.paths$/.test(r.path) && JSON.stringify(r.value) === JSON.stringify(doc),
        );
        return match ? match.path.replace(/paths$/, leaf[1] as string) : `${prefix}.areas[?]`;
      }
      return `${prefix}.${[block, ...leaf].join('.')}`;
    }
    case 'agent':
      return top === 'metadata' ? `agent/${fileName}.` : `agent/${fileName}.${rest.join('.')}`;
    case 'models':
      return `models.${[top, ...rest].join('.')}`;
    case 'lock':
      return top === 'lockVersion' ? 'lock.lockVersion' : `lock.${rest.join('.')}`;
    case 'pack':
      return top === 'metadata' ? 'name' : rest.join('.');
  }
}

describe('every leaf of the four spec examples has an origin', () => {
  it.each(EXAMPLES)('%s', (name) => {
    const files = readDirFiles(join(EXAMPLES_DIR, name));
    const report = explainTree(files, { controlRepo });
    // v0.1 refuses each example (examples.test.ts); explain still reads them under the full spec.
    expect(report.problems.length).toBeGreaterThan(0);
    expect(spec.explain(files).ok).toBe(false);
    const rows = report.rows;
    for (const r of rows) {
      expect(ExplainRowSchema.parse(r)).toEqual(r);
      if (typeof r.origin === 'object') expect(files.has(r.origin.file)).toBe(true);
    }
    const tree = readTree(files).tree;
    const readArea = (file: string, i: number): unknown => {
      const doc = tree.manifests.find((x) => x.path === file)?.parsed.value as PolicyDoc | undefined;
      return doc?.spec.areas?.[i]?.paths;
    };
    let leaves = 0;
    for (const m of tree.manifests) {
      walkDocument(m.kind, m.parsed.value, (n) => {
        if (!n.leaf) return true;
        const path = rowPathOf(m.kind, m.path, n.docPath, rows, readArea);
        if (path === null) return true;
        leaves++;
        const row = path.endsWith('.') ? rows.find((r) => r.path.startsWith(path)) : rows.find((r) => r.path === path);
        expect(row, `${m.path} ${n.docPath.join('.')} → ${path}`).toBeDefined();
        return true;
      });
    }
    expect(leaves).toBeGreaterThan(5);
  });

  it('startup: a value restated by a local file is that file; a block no file sets is built-in', () => {
    const rows = explainTree(readDirFiles(join(EXAMPLES_DIR, 'startup'))).rows;
    const row = (p: string) => rows.find((r) => r.path === p);
    const acme = '.factory/policies/acme.yaml';
    expect(row('policy.ceilings.egress')?.origin).toEqual(at(acme, 26)); // equals the built-in, stated
    expect(row('policy.ceilings.isolation')).toEqual({
      path: 'policy.ceilings.isolation',
      value: 'vm',
      origin: 'built-in',
    });
    expect(row('policy.history')?.origin).toBe('built-in');
    expect(row('runners.deep.egress')).toEqual({
      path: 'runners.deep.egress',
      value: 'none',
      origin: at(F, 28),
      bound: { by: 'policy.ceilings.egress', value: 'package-mirrors' },
    });
    expect(row('agent/implementer.tools')?.bound).toEqual({
      by: 'policy.ceilings.tools',
      value: ['github', 'playwright', 'sentry'],
    });
    expect(row('agent/architect.runner')?.value).toBe('deep');
  });

  it('pack: each pack policy on its own; an agent with no runner runs on default', () => {
    const rows = explainTree(readDirFiles(join(EXAMPLES_DIR, 'pack'))).rows;
    expect(rows.filter((r) => r.path.startsWith('policy/'))).toEqual([
      {
        path: 'policy/reviewer-baseline.ceilings.egress',
        value: 'none',
        origin: at('policies/reviewer-baseline.yaml', 8),
      },
      {
        path: 'policy/reviewer-baseline.ceilings.maxBudgetUsd',
        value: 3,
        origin: at('policies/reviewer-baseline.yaml', 9),
      },
    ]);
    expect(rows.find((r) => r.path === 'agent/reviewer.runner')?.origin).toBe('built-in');
  });
});

describe('target', () => {
  const files = readDirFiles(V01_FIXTURE_DIR);

  it('keeps the rows under a dotted prefix, never a longer name', () => {
    expect(rowsOf(files, 'policy.ceilings').map((r) => r.path)).toEqual([
      'policy.ceilings.tools',
      'policy.ceilings.models',
      'policy.ceilings.egress',
      'policy.ceilings.allowHosts',
      'policy.ceilings.maxTurns',
      'policy.ceilings.timeoutMinutes',
      'policy.ceilings.maxOpenPRs',
      'policy.ceilings.maxRaisedPerDay',
      'policy.ceilings.maxOpenRaised',
      'policy.ceilings.isolation',
    ]);
    expect(rowsOf(files, 'lane').every((r) => r.path.startsWith('lane.'))).toBe(true);
    expect(rowsOf(files, 'runner.maxTurns').map((r) => r.path)).toEqual(['runner.maxTurns']);
  });

  it('an agent target on v0.1 (no local agents) has no rows; in the full spec it has the agent', () => {
    expect(rowsOf(files, 'agent/build')).toEqual([]);
    const startup = explainTree(readDirFiles(join(EXAMPLES_DIR, 'startup'))).rows;
    const architect = startup.filter((r) => r.path.startsWith('agent/architect.')).map((r) => r.path);
    expect(architect).toEqual([
      'agent/architect.description',
      'agent/architect.runner',
      'agent/architect.skills',
      'agent/architect.tools',
    ]);
  });
});

describe('refusals', () => {
  it('an invalid tree answers the problems load answers', () => {
    const files = serviceFiles(
      v01Files((d) => {
        d.factory.spec.runners.default.limits = { maxTurns: 100, timeoutMinutes: 45 };
      }),
    );
    const loaded = spec.load({ files, commit: COMMIT, controlRepo });
    const explained = spec.explain(files, undefined, { controlRepo });
    expect(loaded.ok).toBe(false);
    expect(explained).toEqual({ ok: false, problems: loaded.ok ? [] : loaded.problems });
  });

  it('a file that does not parse leaves no rows', () => {
    const files = v01Files(undefined, { '.factory/models.yaml': 'provider: [' });
    const report = explainTree(files);
    expect(report.rows).toEqual([]);
    expect(report.problems.map((p) => p.layer)).toEqual(['parse']);
    expect(spec.explain(files).ok).toBe(false);
  });
});

describe('--diff data', () => {
  const before = rowsOf(readDirFiles(V01_FIXTURE_DIR));

  it('lowering the lane maxOpenPRs is one changed row, with both origins', () => {
    const after = rowsOf(
      v01Files((d) => {
        const lane = d.factory.spec.lanes.development;
        if (lane) lane.maxOpenPRs = 1;
      }),
    );
    const changes = diffExplainRows(before, after);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.path).toBe('lane.maxOpenPRs');
    expect(changes[0]?.before).toMatchObject({ value: 2, origin: at(F, 14) });
    expect(changes[0]?.after).toMatchObject({ value: 1, origin: { file: F } });
  });

  it('lowering a ceiling changes it and the bound of each value it bounds', () => {
    const text = readDirFiles(V01_FIXTURE_DIR);
    const policy = (text.get(P) as Buffer).toString('utf8').replace('maxOpenPRs: 3', 'maxOpenPRs: 2');
    const after = rowsOf(new Map([...text, [P, Buffer.from(policy)]]));
    expect(diffExplainRows(before, after).map((c) => c.path)).toEqual([
      'lane.maxOpenPRs',
      'attended.maxOpenPRs',
      'policy.ceilings.maxOpenPRs',
    ]);
  });

  it('an origin that only moved lines is no change; one that moves to another source is', () => {
    const text = readDirFiles(V01_FIXTURE_DIR);
    const moved = `# a comment above\n${(text.get(F) as Buffer).toString('utf8')}`;
    const after = rowsOf(new Map([...text, [F, Buffer.from(moved)]]));
    expect(after.find((r) => r.path === 'lane.maxOpenPRs')?.origin).toEqual(at(F, 15));
    expect(diffExplainRows(before, after)).toEqual([]);
    const restated = rowsOf(
      v01Files(undefined, {
        '.factory/policies/local.yaml': `${(readDirFiles(V01_FIXTURE_DIR).get(P) as Buffer).toString('utf8')}  packs: { allow: ["https://github.com/asf-packs/"] }\n`,
      }),
    );
    expect(diffExplainRows(before, restated).map((c) => [c.path, c.before?.origin, c.after?.origin])).toEqual([
      ['policy.packsAllow', 'built-in', at(P, 9)],
    ]);
  });

  it('added and removed rows are changes', () => {
    const withLock = rowsOf(v01Files(undefined, { '.factory/factory.lock': LOCK }));
    const changes = diffExplainRows(before, withLock);
    expect(changes.filter((c) => c.before === null).map((c) => c.path)).toContain('pack.commit');
    expect(changes.filter((c) => c.after === null).map((c) => c.path)).toEqual(['pack']);
  });
});

it('the rows of a v0.1 tree are YAML-independent: flow and block style explain the same values', () => {
  const block = v01Files();
  const flow = readDirFiles(V01_FIXTURE_DIR);
  const values = (rows: ExplainRow[]) => rows.map((r) => [r.path, r.value, r.bound ?? null]);
  expect(values(rowsOf(block))).toEqual(values(rowsOf(flow)));
});
