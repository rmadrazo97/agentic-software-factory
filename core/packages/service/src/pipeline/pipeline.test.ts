// The pipeline read on fixture control repos (FakeForge): an OFS tree's `factory.yaml` blueprint at the
// applied commit (never a newer head), a legacy tree's pinned core pack fragment, worker front matter,
// masking, the stage-to-step-kind table, the errors, and that only the `cli` and `console` doors reach it.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  ApiError,
  type AppStepStatsGroup,
  createApiClient,
  type EffectiveConfig,
  HTTP_ACTION_NAMES,
  type LockedPack,
  mask,
  OPTIONAL_ACTIONS,
  type PackTreeEntry,
  type PipelineOutput,
  type PipelineStageStats,
  type Repo,
} from '@asf/api';
import { commitFiles, git, revParse } from '@asf/seams';
import { FakeClock, FakeForge } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACTION_OWNERS, type ServiceLogger } from '../context.js';
import { createHttpApi } from '../http.js';
import { createPackSource } from '../packs/source.js';
import { DEFAULT_PACK_TREE_LIMITS, readPackTree } from '../packs/tree.js';
import { type PipelineCtx, readPipeline } from './index.js';
import { STAGE_STEPS } from './stats.js';

/** The tree hash as `SpecApi.treeHash` defines it (as packs.test.ts): sorted `<mode> <path> <blob>` lines. */
function treeHashOf(entries: readonly PackTreeEntry[]): string {
  const lines = [...entries]
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))
    .map((e) => `${e.mode} ${e.path} ${e.blobSha}\n`)
    .join('');
  return `sha256:${createHash('sha256').update(lines).digest('hex')}`;
}

const PACKS = new URL('../../../../../packs/', import.meta.url);
const CORE = readFileSync(new URL('core/ofs/blueprint.yaml', PACKS), 'utf8');
const worker = (w: string) => readFileSync(new URL(`core/ofs/workers/${w}/worker.md`, PACKS));
const CONTROL: Repo = { owner: 'o', name: 'control' };
const NOW = '2026-12-20T09:00:00Z';
const LOCK: LockedPack = {
  alias: 'core',
  git: 'https://github.com/acme/factory',
  ref: 'v1.2.3',
  commit: 'b'.repeat(40),
  contentHash: `sha256:${'c'.repeat(64)}`,
  path: 'packs/core',
};
/** The factory.yaml `ofsTree(CORE)` writes. */
const CORE_IN_FACTORY = `schemaVersion: "0.1"\nname: f\nblueprint:\n${CORE.split('\n')
  .map((l) => (l === '' ? l : `  ${l}`))
  .join('\n')}`;
const SECRET = 'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

const group = (o: Partial<AppStepStatsGroup> & Pick<AppStepStatsGroup, 'kind'>): AppStepStatsGroup => ({
  inRun: true,
  agent: null,
  started: 0,
  running: 0,
  medianMs: null,
  recent: [],
  ...o,
});

describe('the pipeline read', () => {
  let forge: FakeForge;
  let ctx: PipelineCtx;
  let state: {
    commit: string;
    pack: LockedPack | null;
    packReads: number;
    packFiles: Map<string, Uint8Array> | null;
    groups: AppStepStatsGroup[];
    reviewWaits: number;
    asked: { app: string; since: Date; recent: number }[];
    warnings: string[];
  };

  const ofsTree = (blueprintYaml: string, more: Record<string, string | Buffer> = {}) => ({
    '.factory/factory.yaml': `schemaVersion: "0.1"\nname: f\nblueprint:\n${blueprintYaml
      .split('\n')
      .map((l) => (l === '' ? l : `  ${l}`))
      .join('\n')}`,
    ...more,
  });

  beforeEach(async () => {
    forge = new FakeForge();
    state = {
      commit: '',
      pack: LOCK,
      packReads: 0,
      packFiles: null,
      groups: [],
      reviewWaits: 0,
      asked: [],
      warnings: [],
    };
    const log = (level: string) => (event: string, fields?: object) => {
      if (level === 'warn') state.warnings.push(JSON.stringify({ event, ...fields }));
    };
    ctx = {
      forge,
      mask,
      clock: new FakeClock(NOW),
      log: { info: log('info'), warn: log('warn'), error: log('error') },
      config: { controlRepo: CONTROL },
      factory: {
        current: () =>
          ({
            commit: state.commit,
            apps: { web: { repo: { owner: 'o', name: 'web' } } },
            policy: { apps: {} },
            pack: state.pack,
          }) as unknown as EffectiveConfig,
      },
      store: {
        appStepStats: async (app: string, o: { since: Date; recent: number }) => {
          state.asked.push({ app, ...o });
          return { groups: state.groups, reviewWaits: state.reviewWaits };
        },
      },
      packFiles: async (l: LockedPack) => {
        state.packReads += 1;
        if (!state.packFiles || l.commit !== LOCK.commit) throw new Error('fetch');
        return state.packFiles;
      },
    } as unknown as PipelineCtx;
  });
  afterEach(() => forge.cleanup());

  const read = async () => {
    const out = await readPipeline(ctx, { app: 'web' });
    expect(OPTIONAL_ACTIONS.pipeline.output.safeParse(out).success).toBe(true);
    return out;
  };

  it('an OFS tree: factory.yaml’s blueprint at the applied commit, its workers, the lines in that file', async () => {
    await forge.addRepo(
      CONTROL,
      ofsTree(CORE, {
        '.factory/workers/implement/worker.md': worker('implement'),
        '.factory/workers/foreman/worker.md': worker('foreman'),
      }),
      { private: true },
    );
    const gitDir = forge.originDir(CONTROL);
    state.commit = (await revParse(gitDir, 'refs/heads/main')) as string;
    // A newer head (not applied) is not what is read.
    await commitFiles(gitDir, {
      parent: state.commit,
      files: ofsTree('stages:\n  other:\n    worker: x\n'),
      message: 'newer',
    }).then((c) => git(['update-ref', 'refs/heads/main', c], { gitDir }));
    const out = await read();
    expect(out.source).toEqual({
      path: '.factory/factory.yaml',
      repo: 'o/control',
      ref: state.commit,
      url: `https://github.com/o/control/blob/${state.commit}/.factory/factory.yaml`,
    });
    expect(out.stages).toHaveLength(15);
    expect(out.worker).toBe('foreman');
    expect(out.start).toBe('triage');
    // Only the `blueprint:` block is served, from its line in the file; lines are file line numbers.
    expect(out.firstLine).toBe(3);
    expect(out.yaml.startsWith('blueprint:\n')).toBe(true);
    expect(out.yaml).not.toContain('schemaVersion');
    const file = CORE_IN_FACTORY;
    const triage = out.stages[0];
    expect(file.split('\n')[(triage?.lines?.[0] ?? 0) - 1]).toBe('    triage:');
    expect(out.yaml.split('\n')[(triage?.lines?.[0] ?? 0) - out.firstLine]).toBe('    triage:');
    expect(out.workers.implement).toEqual({
      description: "Turns one accepted brief into a tested change in the app's checkout.",
      role: 'implement',
      agentRef: 'core:implementer',
    });
    expect(out.workers.foreman?.role).toBe('foreman');
    expect(out.workers.sre).toEqual({ description: null, role: null, agentRef: null });
    expect(state.packReads).toBe(0);
    expect(state.asked).toEqual([{ app: 'web', since: new Date('2026-11-20T09:00:00Z'), recent: 12 }]);
  });

  it('a legacy tree: the pinned core pack’s fragment at the locked commit, cached by lock entry', async () => {
    await forge.addRepo(CONTROL, { '.factory/factory.yaml': 'apiVersion: asf.dev/v1alpha1\nkind: Factory\n' });
    state.commit = (await revParse(forge.originDir(CONTROL), 'refs/heads/main')) as string;
    state.packFiles = new Map([
      ['ofs/blueprint.yaml', new TextEncoder().encode(CORE)],
      ['ofs/workers/sre/worker.md', new Uint8Array(readFileSync(new URL('core/ofs/workers/sre/worker.md', PACKS)))],
    ]);
    const out = await read();
    expect(out.source).toEqual({
      path: 'packs/core/ofs/blueprint.yaml',
      repo: 'acme/factory',
      ref: LOCK.commit,
      url: `https://github.com/acme/factory/blob/${LOCK.commit}/packs/core/ofs/blueprint.yaml`,
    });
    expect(out.yaml).toBe(CORE);
    expect(out.truncated).toBe(false);
    expect(out.stages.map((s) => s.id)).toContain('context-review');
    expect(out.workers.sre?.agentRef).toBe('core:sre');
    await read();
    expect(state.packReads).toBe(1);
  });

  it('a legacy tree with no readable fragment is unavailable; an unknown app is not-found', async () => {
    await forge.addRepo(CONTROL, { '.factory/factory.yaml': 'apiVersion: asf.dev/v1alpha1\n' });
    state.commit = (await revParse(forge.originDir(CONTROL), 'refs/heads/main')) as string;
    await expect(readPipeline(ctx, { app: 'web' })).rejects.toMatchObject({ code: 'unavailable' });
    state.pack = null;
    await expect(readPipeline(ctx, { app: 'web' })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(readPipeline(ctx, { app: 'nope' })).rejects.toMatchObject({ code: 'not-found' });
    expect(state.warnings.join('\n')).not.toContain('apiVersion');
  });

  it('an OFS install never falls back to the pack: a failed read or an unparseable blueprint is unavailable', async () => {
    // A blueprint the reader refuses (an anchor), in a tree that is OFS by its content.
    await forge.addRepo(CONTROL, ofsTree('stages: &x\n  a: {}\n'));
    state.commit = (await revParse(forge.originDir(CONTROL), 'refs/heads/main')) as string;
    state.packFiles = new Map([['ofs/blueprint.yaml', new TextEncoder().encode(CORE)]]);
    await expect(readPipeline(ctx, { app: 'web' })).rejects.toMatchObject({ code: 'unavailable' });
    // The applied version is OFS: a factory.yaml that does not even parse is unavailable, not legacy.
    (ctx.factory as { operations?: () => object }).operations = () => ({});
    const gitDir0 = forge.originDir(CONTROL);
    state.commit = await commitFiles(gitDir0, {
      parent: (await revParse(gitDir0, 'refs/heads/main')) as string,
      files: { '.factory/factory.yaml': 'schemaVersion: "0.1"\nblueprint: [\n' },
      message: 'broken',
    });
    await expect(readPipeline(ctx, { app: 'web' })).rejects.toMatchObject({ code: 'unavailable' });
    // The applied version is OFS but the tree cannot be read at its commit.
    (ctx.factory as { operations?: () => object }).operations = () => ({});
    state.commit = 'f'.repeat(40);
    await expect(readPipeline(ctx, { app: 'web' })).rejects.toMatchObject({ code: 'unavailable' });
    // An OFS tree with no `blueprint` at all.
    const gitDir = forge.originDir(CONTROL);
    state.commit = await commitFiles(gitDir, {
      parent: (await revParse(gitDir, 'refs/heads/main')) as string,
      files: { '.factory/factory.yaml': 'schemaVersion: "0.1"\nname: f\n' },
      message: 'no blueprint',
    });
    await expect(readPipeline(ctx, { app: 'web' })).rejects.toMatchObject({ code: 'unavailable' });
    expect(state.packReads).toBe(0);
  });

  it('the text is masked, and lines index the masked text', async () => {
    await forge.addRepo(CONTROL, ofsTree(`# token ${SECRET}\n${CORE}`));
    state.commit = (await revParse(forge.originDir(CONTROL), 'refs/heads/main')) as string;
    const out = await read();
    expect(out.yaml).not.toContain(SECRET);
    const lines = out.yaml.split('\n');
    for (const s of out.stages) expect(lines[(s.lines?.[0] ?? 0) - out.firstLine]?.trim()).toBe(`${s.id}:`);
  });

  it('stats: the table, by what the store records; null where it cannot tell a stage apart', async () => {
    await forge.addRepo(CONTROL, ofsTree(CORE));
    state.commit = (await revParse(forge.originDir(CONTROL), 'refs/heads/main')) as string;
    state.groups = [
      group({ kind: 'triage', inRun: false, started: 4, medianMs: 1000, recent: ['ok', 'failed', 'ok'] }),
      group({ kind: 'build', started: 3, running: 1, medianMs: 60_000, recent: ['ok', 'killed', 'running'] }),
      group({ kind: 'build', agent: 'core:sre', started: 2, recent: ['ok', 'ok'] }),
      group({ kind: 'verify', started: 5 }),
      group({ kind: 'verify', inRun: false, started: 7 }),
      group({ kind: 'fix', started: 1 }),
      group({ kind: 'fix', agent: 'core:sre', started: 9 }),
      group({ kind: 'undo', started: 2 }),
    ];
    state.reviewWaits = 3;
    const out = await read();
    const counted = (steps30d: number, o: Partial<PipelineStageStats> = {}): PipelineStageStats => ({
      steps30d,
      live: 0,
      medianMs: null,
      recent: [],
      wait: false,
      includes: [],
      ...o,
    });
    // Every stage of the core blueprint, in full.
    expect({ ...out.stats }).toEqual({
      triage: counted(4, { medianMs: 1000, recent: ['passed', 'failed', 'passed'] }),
      spec: counted(0),
      build: counted(3, { live: 1, medianMs: 60_000, recent: ['passed', 'failed', 'running'] }),
      verify: counted(5, { includes: ['review'] }),
      fix: counted(1, { includes: ['conflict-fix'] }),
      review: null,
      // Merge is a wait: no step; the runs in the review wait now.
      merge: counted(0, { live: 3, wait: true }),
      'conflict-fix': null,
      'event-fix': counted(9, { includes: ['event-conflict-fix'] }),
      'event-conflict-fix': null,
      'event-build': counted(2, { recent: ['passed', 'passed'] }),
      session: counted(7),
      ask: counted(0),
      onboard: counted(0),
      'context-review': null,
    });
    expect([...STAGE_STEPS.keys()].sort()).toEqual(
      ['ask', 'build', 'event-build', 'event-fix', 'fix', 'onboard', 'session', 'spec', 'triage', 'verify'].sort(),
    );
  });

  it('a scan stage counts its worker’s agent’s scan steps, read from the worker’s front matter', async () => {
    await forge.addRepo(
      CONTROL,
      ofsTree(
        'stages:\n  scan-scanner:\n    worker: scanner\n  scan-other:\n    worker: nobody\n  scan-a:\n    worker: twin\n  scan-b:\n    worker: twin\n',
        {
          '.factory/workers/twin/worker.md': '---\nx-asf:\n  agentRef: security:twin\n---\n',
          '.factory/workers/scanner/worker.md': '---\ndescription: Scans.\nx-asf:\n  agentRef: security:scanner\n---\n',
        },
      ),
    );
    state.commit = (await revParse(forge.originDir(CONTROL), 'refs/heads/main')) as string;
    state.groups = [
      group({ kind: 'scan', agent: 'security:scanner', started: 3 }),
      group({ kind: 'scan', agent: 'security:log-triage', started: 8 }),
    ];
    const out = await read();
    expect(out.stats['scan-scanner']?.steps30d).toBe(3);
    expect(out.stats['scan-other']).toBeNull();
    // Two scan stages of one agent cannot be told apart: neither is counted.
    expect(out.stats['scan-a']).toBeNull();
    expect(out.stats['scan-b']).toBeNull();
  });
});

describe('a legacy tree through the real pack source', () => {
  it('reads packs/core/ofs/blueprint.yaml and the workers at the locked commit, checked as at apply', async () => {
    const forge = new FakeForge();
    try {
      const packRepoName: Repo = { owner: 'acme', name: 'factory' };
      await forge.addRepo(packRepoName, {
        'README.md': 'factory\n',
        'packs/core/pack.yaml': 'name: core\n',
        'packs/core/ofs/blueprint.yaml': CORE,
        'packs/core/ofs/workers/implement/worker.md': worker('implement'),
        'packs/other/ofs/blueprint.yaml': 'stages: {}\n',
      });
      await forge.addRepo(CONTROL, { '.factory/factory.yaml': 'apiVersion: asf.dev/v1alpha1\n' });
      const commit = (await revParse(forge.originDir(packRepoName), 'refs/heads/main')) as string;
      const { gitDir } = await forge.mirror(packRepoName);
      const tree = await readPackTree(gitDir, commit, DEFAULT_PACK_TREE_LIMITS, 'packs/core');
      const lock: LockedPack = {
        alias: 'core',
        git: 'https://github.com/acme/factory',
        ref: commit,
        commit,
        contentHash: treeHashOf(tree.entries),
        path: 'packs/core',
      };
      const source = createPackSource({
        forge,
        treeHash: treeHashOf,
        loadPack: () => {
          throw new Error('not loaded');
        },
      });
      const config = {
        commit: (await revParse(forge.originDir(CONTROL), 'refs/heads/main')) as string,
        apps: { web: { repo: { owner: 'o', name: 'web' } } },
        policy: { apps: {}, packsAllow: ['https://github.com/acme'] },
        pack: lock,
      } as unknown as EffectiveConfig;
      const ctx = {
        forge,
        mask,
        clock: new FakeClock(NOW),
        log: { info() {}, warn() {}, error() {} },
        config: { controlRepo: CONTROL },
        factory: { current: () => config },
        store: { appStepStats: async () => ({ groups: [], reviewWaits: 0 }) },
        packFiles: source.ofsPackFiles.bind(source),
      } as unknown as PipelineCtx;
      const out = await readPipeline(ctx, { app: 'web' });
      expect(OPTIONAL_ACTIONS.pipeline.output.safeParse(out).success).toBe(true);
      expect(out.source.path).toBe('packs/core/ofs/blueprint.yaml');
      expect(out.yaml).toBe(CORE);
      expect(out.workers.implement?.agentRef).toBe('core:implementer');
      // A lock whose hash does not match is refused by the pack source: no blueprint.
      config.pack = { ...lock, contentHash: `sha256:${'0'.repeat(64)}` };
      await expect(readPipeline(ctx, { app: 'web' })).rejects.toMatchObject({ code: 'unavailable' });
    } finally {
      await forge.cleanup();
    }
  });
});

describe('the doors', () => {
  const TOKEN = 'T'.repeat(48);
  const SLACK = 'S'.repeat(48);
  const quiet: ServiceLogger = { info() {}, warn() {}, error() {} };
  const out: PipelineOutput = {
    source: { path: 'packs/core/ofs/blueprint.yaml', repo: null, ref: 'a'.repeat(40), url: null },
    yaml: 'stages: {}\n',
    truncated: false,
    firstLine: 1,
    stagesTruncated: false,
    worker: '',
    start: '',
    stages: [],
    workers: {},
    stats: {},
  };

  it('the cli reaches it; mcp, the session door and slack are refused before any handler', async () => {
    const seen: string[] = [];
    const api = createHttpApi({
      apiToken: TOKEN,
      slackApiToken: SLACK,
      owner: { login: 'octo', id: 4242 },
      log: quiet,
      optional: {
        pipeline: async (_i, caller) => {
          seen.push(`pipeline@${caller.door}`);
          return out;
        },
      },
    });
    for (const name of HTTP_ACTION_NAMES) {
      api.forModule(ACTION_OWNERS[name]).handle(name, async () => {
        throw new ApiError('not-found', 'stub');
      });
    }
    const url = await api.listen(0);
    try {
      expect(api.optionalActions()).toContain('pipeline');
      const cli = createApiClient({ baseUrl: url, apiToken: TOKEN, door: { kind: 'cli' } });
      expect(await cli.pipeline?.({ app: 'web' })).toEqual(out);
      for (const who of [
        { door: 'mcp' as const },
        { door: 'mcp' as const, sessionUserId: 4242 },
        { door: 'slack' as const },
      ]) {
        await expect(api.invokeOptional('pipeline', { app: 'web' }, who)).rejects.toMatchObject({
          code: 'forbidden',
          rule: 'door',
        });
      }
      const res = await fetch(`${url}/v1/pipeline`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${SLACK}` },
        body: JSON.stringify({ app: 'web' }),
      });
      expect(res.status).toBe(403);
      expect(seen).toEqual(['pipeline@cli']);
    } finally {
      await api.close();
    }
  });
});
