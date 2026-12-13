// Test helpers for `ask`: the in-memory log store, its contract suite, a forge with a read-access
// table (the proposed `canRead`), and a scripted answer runner that records what the "sandbox"
// received. Test code only: shipped code never imports this folder.
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Repo } from '@asf/api';
import { readTar } from '@asf/seams';
import type { AnswerRunner, AnswerStepInput } from '../contract.js';
import type { MountForge } from '../mount.js';

export { MemoryAskLogStore } from './memory-store.js';
export { askLogStoreContract } from './store-contract.js';

type ForgeReads = Pick<MountForge, 'defaultBranch' | 'mirror'>;

/**
 * A forge for `ask` tests: the two reads come from a real `FakeForge` (git repos on disk); the
 * access answer comes from a table of `owner/name` → forge user IDs. `down` makes every call
 * throw, as a forge outage does. Counts calls so a test can assert "nothing was touched".
 */
export class AccessForge implements MountForge {
  readonly readers = new Map<string, Set<number>>();
  down: 'none' | 'access' | 'reads' = 'none';
  calls = 0;
  constructor(private readonly inner: ForgeReads) {}

  allow(r: Repo, userId: number): void {
    const k = `${r.owner}/${r.name}`.toLowerCase();
    const s = this.readers.get(k) ?? new Set<number>();
    s.add(userId);
    this.readers.set(k, s);
  }

  async canRead(r: Repo, user: { login: string; id: number }): Promise<boolean> {
    this.calls += 1;
    if (this.down === 'access') throw new Error('forge down');
    return this.readers.get(`${r.owner}/${r.name}`.toLowerCase())?.has(user.id) ?? false;
  }

  async defaultBranch(r: Repo): Promise<{ name: string; sha: string }> {
    this.calls += 1;
    if (this.down === 'reads') throw new Error('forge down');
    return this.inner.defaultBranch(r);
  }

  async mirror(r: Repo): Promise<{ gitDir: string }> {
    this.calls += 1;
    if (this.down === 'reads') throw new Error('forge down');
    return this.inner.mirror(r);
  }
}

/** What one fake `answer` run received: the mount's files by sandbox path, and the step input. */
export interface RecordedRun {
  files: Map<string, string>;
  input: AnswerStepInput;
}

/**
 * The answer runner fake. `script` sees exactly what a sandbox would hold (the unpacked mount
 * tar) and the step input, and returns the step's structured output (or null for a failed run).
 */
export class ScriptedRunner implements AnswerRunner {
  readonly runs: RecordedRun[] = [];
  /** Run rows opened (D3), and those abandoned after a refused admit. */
  readonly opened: string[] = [];
  readonly abandoned: string[] = [];
  /** The opened runs ended `done` with no step. */
  readonly closed: string[] = [];
  /** Scripts `busy`: why no question starts now. */
  full: 'factory-busy' | 'factory-paused' | null = null;
  constructor(public script: (run: RecordedRun) => unknown | null) {}

  async busy(): Promise<'factory-busy' | 'factory-paused' | null> {
    return this.full;
  }

  async open(): Promise<{ runId: string }> {
    const runId = randomUUID();
    this.opened.push(runId);
    return { runId };
  }

  async abandon(runId: string, end: 'failed' | 'done' = 'failed'): Promise<void> {
    (end === 'done' ? this.closed : this.abandoned).push(runId);
  }

  async run(i: { runId: string; mountTar: Buffer; input: AnswerStepInput }): Promise<unknown | null> {
    const files = new Map<string, string>();
    for (const e of await readTar(Readable.from([i.mountTar]))) {
      if (e.type === 'file') files.set(e.path, Buffer.from(e.content).toString('utf8'));
    }
    const rec = { files, input: i.input };
    this.runs.push(rec);
    return this.script(rec);
  }
}
