// Test fixtures for the publish module: a FakeForge repo, a stub of the store calls the
// publisher makes (log rows validated as the real store would), and tar builders, including a
// raw ustar writer for entries `tar-stream` will not produce.
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  type Brief,
  type EffectiveConfig,
  type ItemRoute,
  type LogEntryInput,
  type LogEventName,
  mask,
  parseLogEntry,
  type Repo,
  type Run,
  type RunLogEntry,
  type RunPatch,
  type RunStep,
  type RunStepKind,
  type WorkItem,
} from '@asf/api';
import { git, readTar, type TarEntry, tarFromEntries } from '@asf/seams';
import { FakeForge } from '@asf/seams/fakes';
import { createPublisher, type FactoryPublisher, type PublisherStore } from '../publisher.js';

export const REPO: Repo = { owner: 'owner', name: 'app' };

export interface SpecialEntry {
  path: string;
  mode: '100644' | '100755' | '120000' | '160000';
  /** Blob content (file or link target); for a gitlink, the commit ID. */
  content: string;
}

/** Commits `entries` on top of `parent` in `gitDir` (any mode, gitlinks included); returns the commit. */
export async function commitSpecial(gitDir: string, parent: string, entries: readonly SpecialEntry[]): Promise<string> {
  const tmp = await mkdtemp(join(tmpdir(), 'asf-test-index-'));
  const env = { GIT_INDEX_FILE: join(tmp, 'index') };
  try {
    await git(['read-tree', parent], { gitDir, env });
    for (const e of entries) {
      const id =
        e.mode === '160000'
          ? e.content
          : (await git(['hash-object', '-w', '--stdin'], { gitDir, env, input: e.content })).stdout.trim();
      await git(['update-index', '--add', '--cacheinfo', `${e.mode},${id},${e.path}`], { gitDir, env });
    }
    const tree = (await git(['write-tree'], { gitDir, env })).stdout.trim();
    return (await git(['commit-tree', tree, '-p', parent, '-m', 'special'], { gitDir, env })).stdout.trim();
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export class StubStore implements PublisherStore {
  readonly runs = new Map<string, Run>();
  readonly items = new Map<string, WorkItem>();
  readonly briefs = new Map<string, Brief>();
  readonly steps = new Map<string, RunStep>();
  readonly logs: LogEntryInput[] = [];
  readonly texts = new Map<string, string>();
  readonly stepCommits = new Map<string, string>();

  async getRun(id: string): Promise<Run | null> {
    return this.runs.get(id) ?? null;
  }
  async getWorkItem(id: string): Promise<WorkItem | null> {
    return this.items.get(id) ?? null;
  }
  async getBrief(id: string): Promise<Brief | null> {
    return this.briefs.get(id) ?? null;
  }
  async getText(id: string): Promise<string | null> {
    return this.texts.get(id) ?? null;
  }
  async getStep(id: string): Promise<RunStep | null> {
    return this.steps.get(id) ?? null;
  }
  async updateRun(id: string, patch: RunPatch): Promise<Run> {
    const r = this.runs.get(id);
    if (!r) throw new Error('no run');
    const next = { ...r, ...patch } as Run;
    this.runs.set(id, next);
    return next;
  }
  async recordPushedCommit(runId: string, stepId: string, commitSha: string): Promise<void> {
    const r = this.runs.get(runId);
    if (!r || this.steps.get(stepId)?.runId !== runId) throw new Error('no step');
    this.runs.set(runId, { ...r, headSha: commitSha });
    this.stepCommits.set(stepId, commitSha);
  }
  async appendLog(entry: LogEntryInput): Promise<number> {
    this.logs.push(parseLogEntry(entry));
    return this.logs.length;
  }
  /** The rows as the store reads them: the ID is the row's place, from 1. */
  private rows(): RunLogEntry[] {
    return this.logs.map((l, n) => ({ ...l, id: n + 1, at: new Date(0) }) as RunLogEntry);
  }
  async latestRunLog(f: { runId: string; event: LogEventName }): Promise<RunLogEntry | null> {
    return (
      this.rows()
        .filter((r) => r.runId === f.runId && r.event === f.event)
        .at(-1) ?? null
    );
  }
  async listLog(f: { runId?: string; afterId?: number; limit?: number }): Promise<RunLogEntry[]> {
    return this.rows()
      .filter((r) => (f.runId === undefined || r.runId === f.runId) && r.id > (f.afterId ?? 0))
      .slice(0, f.limit ?? 1000);
  }
}

export function configFor(deny: string[]): EffectiveConfig {
  return {
    commit: 'a'.repeat(40),
    runner: {
      harness: { type: 'claude-code', version: '2.0.0' },
      model: 'tier/coding-mid',
      maxTurns: 60,
      timeoutMinutes: 45,
    },
    lane: {
      name: 'development',
      triggers: ['request'],
      agent: 'core:implementer',
      intake: 'core:triage',
      maxOpenPRs: 2,
    },
    attended: null,
    apps: { 'my-app': { repo: REPO } },
    policy: {
      decisionDoors: ['cli', 'console'],
      name: 'local',
      apps: { 'my-app': { triggers: ['request'] } },
      areas: [],
      approveMerge: null,
      ceilings: { maxTurns: 80, timeoutMinutes: 60, maxOpenPRs: 3, models: ['tier/coding-mid'] },
      deny,
    },
    models: { provider: 'anthropic', plan: 'seat', tiers: { 'tier/coding-mid': 'model-x' } },
  };
}

export interface Env {
  forge: FakeForge;
  store: StubStore;
  publisher: FactoryPublisher;
  config: { current: EffectiveConfig | null };
  appCommit: string;
  runId: string;
  item: WorkItem;
  deny: string[];
  /** Starts a new step row for the run and returns its ID. */
  newStep(kind?: RunStepKind): string;
  /** The checkout of the run's current parent (head or app commit) as entries. */
  checkout(): Promise<Map<string, TarEntry>>;
  /** Runs one step (default `build`): checkout, `edit`, publish (with `extras`, such as the step's report). */
  step(
    edit: (files: Map<string, TarEntry>) => void,
    kind?: RunStepKind,
    extras?: Parameters<FactoryPublisher['publishStep']>[3],
  ): ReturnType<FactoryPublisher['publishStep']>;
  /** A file of the branch head (or null). */
  headFile(path: string): Promise<string | null>;
  /** Mode and ID of a path in the branch head's tree (or null). */
  headEntry(path: string): Promise<{ mode: string; id: string } | null>;
  run(): Run;
  cleanup(): Promise<void>;
}

export async function setup(i: {
  files: Record<string, string>;
  special?: SpecialEntry[];
  deny?: string[];
  title?: string;
  /** The item's route (default `brief`). */
  route?: ItemRoute;
  /** An `onboard` item's repository (`onboardRepo`; v0.8 inv-70: no request text). */
  onboardRepo?: Repo | null;
}): Promise<Env> {
  const forge = new FakeForge();
  await forge.addRepo(REPO, i.files);
  const origin = forge.originDir(REPO);
  let appCommit = (await git(['rev-parse', 'refs/heads/main'], { gitDir: origin })).stdout.trim();
  if (i.special?.length) {
    appCommit = await commitSpecial(origin, appCommit, i.special);
    await git(['update-ref', 'refs/heads/main', appCommit], { gitDir: origin });
  }
  const deny = i.deny ?? ['.env*', 'secrets/**'];
  const store = new StubStore();
  const config = { current: configFor(deny) as EffectiveConfig | null };
  const publisher = createPublisher({ store, forge, factory: { current: () => config.current }, mask });

  const itemId = randomUUID();
  const runId = randomUUID();
  const briefId = randomUUID();
  const now = new Date();
  const item: WorkItem = {
    id: itemId,
    key: 'ASF-7',
    app: 'my-app',
    requesterId: forge.owner.id,
    state: 'running',
    route: i.route ?? 'brief',
    ...(i.onboardRepo !== undefined ? { onboardRepo: i.onboardRepo } : {}),
    reason: null,
    parentId: null,
    createdAt: now,
    updatedAt: now,
  };
  store.items.set(itemId, item);
  store.briefs.set(briefId, {
    id: briefId,
    workItemId: itemId,
    version: 1,
    status: 'accepted',
    body: {
      route: i.route ?? 'brief',
      title: i.title ?? 'Add a greeting',
      intent: 'Say hello.',
      acceptance: ['It greets'],
      questions: [],
    },
    sha256: 'b'.repeat(64),
    acceptedBy: forge.owner.id,
    acceptedAt: now,
    expiresAt: now,
  });
  store.runs.set(runId, {
    id: runId,
    workItemId: itemId,
    briefId,
    app: 'my-app',
    lane: 'development',
    agent: 'core:implementer',
    trigger: 'request',
    state: 'running',
    waitKind: null,
    reason: null,
    route: 'seat',
    spendNote: 'seat, uncounted',
    isolationDelivered: 'poc-vm',
    egressDelivered: 'open',
    harnessType: 'claude-code',
    harnessVersion: '2.0.0',
    modelTier: 'tier/coding-mid',
    modelId: 'model-x',
    factoryCommit: 'a'.repeat(40),
    appCommit,
    branch: `factory/ASF-7-${runId}`,
    headSha: null,
    prNumber: null,
    tier: null,
    fixSteps: 0,
    turns: 0,
    wallMs: 0,
    claimedBy: null,
    claimedAt: null,
    expiresAt: null,
    attempts: 0,
    questionTextId: null,
    answerTextId: null,
    controlPrNumber: null,
    specsTextId: null,
    createdAt: now,
  });
  let seq = 0;
  const env: Env = {
    forge,
    store,
    publisher,
    config,
    appCommit,
    runId,
    item,
    deny,
    newStep(kind = 'build') {
      const id = randomUUID();
      seq += 1;
      store.steps.set(id, {
        id,
        runId,
        workItemId: itemId,
        seq,
        kind,
        state: 'ok',
        exitCode: 0,
        turns: 1,
        reportedCostUsd: null,
        commitSha: null,
        mcpTokenHash: null,
        startedAt: now,
        endedAt: now,
      });
      return id;
    },
    async checkout() {
      const r = env.run();
      const tar = await publisher.checkout({ repo: REPO, commit: r.headSha ?? r.appCommit, deny });
      return new Map((await readTar(tar)).map((e) => [e.path, e]));
    },
    async step(edit, kind, extras) {
      const files = await env.checkout();
      edit(files);
      return publisher.publishStep(runId, env.newStep(kind), tarFromEntries([...files.values()]), extras);
    },
    async headFile(path) {
      const r = await git(['cat-file', 'blob', `refs/heads/${env.run().branch}:${path}`], {
        gitDir: origin,
        check: false,
      });
      return r.code === 0 ? r.stdout : null;
    },
    async headEntry(path) {
      const r = await git(['ls-tree', '-z', `refs/heads/${env.run().branch}`, '--', path], { gitDir: origin });
      const rec = r.stdout.split('\0')[0];
      if (!rec) return null;
      const [mode, , id] = (rec.split('\t')[0] as string).split(' ');
      return { mode: mode as string, id: id as string };
    },
    run() {
      return store.runs.get(runId) as Run;
    },
    cleanup: () => forge.cleanup(),
  };
  return env;
}

export const file = (path: string, content: string, mode = 0o644): TarEntry => ({
  path,
  type: 'file',
  content: Buffer.from(content),
  mode,
});

// ---- raw ustar (hostile entries tar-stream refuses to write) ----

export interface RawEntry {
  /** Name bytes as stored (may be invalid UTF-8, absolute, …). At most 100 bytes. */
  name: Buffer | string;
  /** ustar type flag: '0' file, '1' hard link, '2' symlink, '3' char dev, '4' block dev, '5' dir, '6' fifo. */
  type: string;
  content?: Buffer | string;
  linkname?: string;
  /** Declared size, when it should differ from the content's. */
  size?: number;
  mode?: number;
}

function octal(n: number, width: number): string {
  return `${n.toString(8).padStart(width - 1, '0')}\0`;
}

export function rawTarBuffer(entries: readonly RawEntry[], opts: { endMarker?: boolean } = {}): Buffer {
  const blocks: Buffer[] = [];
  for (const e of entries) {
    const h = Buffer.alloc(512);
    const name = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name, 'utf8');
    name.copy(h, 0, 0, Math.min(100, name.length));
    h.write(octal(e.mode ?? 0o644, 8), 100, 'latin1');
    h.write(octal(0, 8), 108, 'latin1');
    h.write(octal(0, 8), 116, 'latin1');
    const content = e.content === undefined ? Buffer.alloc(0) : Buffer.from(e.content);
    h.write(octal(e.size ?? content.length, 12), 124, 'latin1');
    h.write(octal(0, 12), 136, 'latin1');
    h.write('        ', 148, 'latin1');
    h.write(e.type, 156, 'latin1');
    if (e.linkname) h.write(e.linkname, 157, 'utf8');
    h.write('ustar\0', 257, 'latin1');
    h.write('00', 263, 'latin1');
    let sum = 0;
    for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
    blocks.push(h, content);
    const pad = (512 - (content.length % 512)) % 512;
    if (pad) blocks.push(Buffer.alloc(pad));
  }
  if (opts.endMarker !== false) blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

export function rawTar(entries: readonly RawEntry[], opts: { endMarker?: boolean } = {}): Readable {
  return Readable.from([rawTarBuffer(entries, opts)]);
}
