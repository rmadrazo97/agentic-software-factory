// Test code only. A `Sandbox` decorator that records everything sent through it (create options,
// every tar byte, every exec request), so a test can search it for what must never cross.
import { Readable } from 'node:stream';
import type { Delivered, Egress, ExecReq, ExecRes, ProxySpec, Sandbox, SandboxHandle } from '@asf/seams';

export interface Recorded {
  creates: { runId: string; stepId: string; opts: { image?: string; size?: string; proxy?: ProxySpec } }[];
  puts: { handle: SandboxHandle; destRel: string; tar: Buffer }[];
  execs: { handle: SandboxHandle; req: ExecReq; res?: ExecRes }[];
}

export class RecordingSandbox implements Sandbox {
  readonly adapter: string;
  readonly log: Recorded = { creates: [], puts: [], execs: [] };

  constructor(private readonly inner: Sandbox) {
    this.adapter = inner.adapter;
  }

  /** Everything recorded, as one text to search. */
  text(): string {
    return JSON.stringify({
      creates: this.log.creates,
      puts: this.log.puts.map((p) => ({ ...p, tar: p.tar.toString('latin1') })),
      execs: this.log.execs,
    });
  }

  delivers(): { isolation: Delivered; egress: Egress } {
    return this.inner.delivers();
  }

  create(runId: string, stepId: string, opts: { image?: string; size?: string; proxy?: ProxySpec }) {
    this.log.creates.push({ runId, stepId, opts: { ...opts } });
    return this.inner.create(runId, stepId, opts);
  }

  async putFiles(h: SandboxHandle, tar: Readable, destRel: string): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of tar) chunks.push(Buffer.from(c as Buffer));
    const buf = Buffer.concat(chunks);
    this.log.puts.push({ handle: h, destRel, tar: buf });
    return this.inner.putFiles(h, Readable.from([buf]), destRel);
  }

  async exec(h: SandboxHandle, req: ExecReq): Promise<ExecRes> {
    const entry: Recorded['execs'][number] = { handle: h, req: { ...req, env: { ...req.env } } };
    this.log.execs.push(entry);
    const res = await this.inner.exec(h, req);
    entry.res = res;
    return res;
  }

  getFiles(h: SandboxHandle, what: { kind: 'worktree'; srcRel: string }): Promise<Readable> {
    return this.inner.getFiles(h, what);
  }

  destroy(h: SandboxHandle): Promise<void> {
    return this.inner.destroy(h);
  }

  list(runId?: string): Promise<SandboxHandle[]> {
    return this.inner.list(runId);
  }
}

/** A decorator that gives every `create` without a proxy this one (to run seam suites through the guard). */
export class WithProxy implements Sandbox {
  readonly adapter: string;
  constructor(
    private readonly inner: Sandbox,
    private readonly proxy: ProxySpec,
  ) {
    this.adapter = inner.adapter;
  }
  delivers() {
    return this.inner.delivers();
  }
  create(runId: string, stepId: string, opts: { image?: string; size?: string; proxy?: ProxySpec }) {
    return this.inner.create(runId, stepId, { ...opts, proxy: opts.proxy ?? this.proxy });
  }
  putFiles(h: SandboxHandle, tar: Readable, destRel: string) {
    return this.inner.putFiles(h, tar, destRel);
  }
  exec(h: SandboxHandle, req: ExecReq) {
    return this.inner.exec(h, req);
  }
  getFiles(h: SandboxHandle, what: { kind: 'worktree'; srcRel: string }) {
    return this.inner.getFiles(h, what);
  }
  destroy(h: SandboxHandle) {
    return this.inner.destroy(h);
  }
  list(runId?: string) {
    return this.inner.list(runId);
  }
}
