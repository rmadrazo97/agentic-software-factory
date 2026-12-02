// A thin wrapper over the reference `FakeSandbox` (plan §4) that plays the agent's side of a
// step where `fake-claude.mjs` cannot: it reads `get_step_input` through the real MCP door with
// the step's token (as `claude` would), records what each step was given, plants extra files in
// the worktree after a step (scenario d's case variants, m's denied path) and can freeze, as a
// crashed service process would (scenario k). Everything else is FakeSandbox, unchanged.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import type { Readable } from 'node:stream';
import { MCP_SERVER_NAME, type StepInput } from '@asf/api';
import { readStepInput } from '@asf/mcp';
import {
  type ExecReq,
  type ExecRes,
  type ProxySpec,
  type Refusal,
  readTar,
  type Sandbox,
  type SandboxHandle,
  SandboxRefused,
  STEP_DIRS,
  tarFromEntries,
} from '@asf/seams';
import type { FakeSandbox } from '@asf/seams/fakes';

/**
 * v0.3: `spec` and `onboard` steps (told apart by their output schema, as `fake-claude` does).
 * v0.5: `evidence`, the raise module's command check (`/bin/sh -e -s`, the script on stdin): no harness.
 */
export type ExecKind = 'triage' | 'build-or-fix' | 'verify' | 'version' | 'spec' | 'onboard' | 'evidence' | 'ask';

/** v0.6: one call of candidate A's four tools (`sh`, `read`, `write`, `edit`) in the microVM. */
export interface ToolExec {
  handle: SandboxHandle;
  argv: string[];
  env: Record<string, string>;
  cwdRel: string;
  res: ExecRes;
}

/** The fake harness's binary (`FakeHarness.binPath`): any other argv is a tool call or the evidence check. */
function isHarness(argv: readonly string[]): boolean {
  return (argv[0] ?? '').endsWith('/fake-claude.mjs');
}

export interface ExecRecord {
  kind: ExecKind;
  handle: SandboxHandle;
  argv: string[];
  env: Record<string, string>;
  stdin: string;
  /** Worktree paths (files) when the step started: what the checkout gave the agent. */
  worktree: string[];
  /** Every file under the step's `harness/` folder, path → content. */
  harnessFiles: Record<string, string>;
  /** v0.6: every file under the microVM's `kit/` folder (the onboard scripts), path → content. */
  kitFiles: Record<string, string>;
  /**
   * v0.2: the harness config the checkout gave the agent (`.claude/**`, `.mcp.json` at any depth),
   * path → content: what a session head may not steer (the protected overlay, invariant 5).
   */
  harnessConfig: Record<string, string>;
  /** What `get_step_input` served for the step's token, when the step has one. */
  input?: StepInput;
  /** The MCP door's refusal for the step's token, if it refused. */
  inputRefusal?: string;
}

function execKind(argv: readonly string[]): ExecKind {
  if (argv.includes('--version')) return 'version';
  if (argv.length === 3 && argv[0] === '/bin/sh' && argv[1] === '-e' && argv[2] === '-s') return 'evidence';
  const j = argv.indexOf('--json-schema');
  if (j >= 0) {
    try {
      const props = Object.keys((JSON.parse(argv[j + 1] ?? 'null') as { properties?: object }).properties ?? {});
      if (props.includes('status')) return 'spec';
      if (props.includes('level')) return 'onboard';
      // v0.6: on the seat box every kind has an empty `--tools` list, so the schema tells them apart.
      if (props.includes('route')) return 'triage';
      // v1.x ASK: the ask step's output holds `claims`.
      if (props.includes('claims')) return 'ask';
      if (props.includes('verdict')) return 'verify';
      if (props.includes('summary')) return 'build-or-fix';
    } catch {
      // not JSON: by tools below
    }
  }
  const i = argv.indexOf('--tools');
  const tools = i >= 0 ? (argv[i + 1] ?? '') : '';
  if (tools === '') return 'triage';
  return tools.includes('Edit') ? 'build-or-fix' : 'verify';
}

async function listFiles(root: string, dir = root): Promise<string[]> {
  const out: string[] = [];
  let entries: import('node:fs').Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === '.git' && dir === root) continue;
      out.push(...(await listFiles(root, p)));
    } else out.push(relative(root, p));
  }
  return out.sort();
}

/** `.claude/**` and `.mcp.json`, at any depth: the paths the session overlay takes from the protected head. */
function isHarnessConfig(path: string): boolean {
  const parts = path.split('/');
  return parts.slice(0, -1).includes('.claude') || parts.at(-1) === '.mcp.json';
}

export class ScriptedSandbox implements Sandbox {
  readonly adapter: string;
  readonly execs: ExecRecord[] = [];
  /** v0.6: the tool calls the seat box's `SandboxTools` made in the microVM. */
  readonly toolExecs: ToolExec[] = [];
  /** Read `get_step_input` before each step that has a token (default on). */
  readInputs = true;
  /** v0.4 (an): text every agent process writes to stderr besides its own (a canary). */
  extraStderr = '';
  /** Agent processes started (build, fix, verify, triage), for "the step is live" waits. */
  started = 0;
  private plants: Record<string, string>[] = [];
  /** v0.8 agentic defence: each step's package-manager user files, by run. */
  readonly pmFiles: { runId: string; files: Record<string, string> }[] = [];
  /** v1.x MAP: each reader mount (`readers/<app>/`) a step got, path → content, as given. */
  readonly readerFiles: { runId: string; dest: string; files: Record<string, string> }[] = [];
  private during: { kind: ExecKind; fn: () => Promise<void> | void }[] = [];
  private frozen = false;
  /** v0.6 (bd): the next creates are refused with these rules (e.g. no usable `/dev/kvm`). */
  refuseCreate: Refusal[] | null = null;
  /** v0.6: every create's proxy, in order (inv-47: none without one). */
  readonly creates: { runId: string; stepId: string; proxy: ProxySpec | null }[] = [];
  private released = false;
  private parked: (() => void)[] = [];

  constructor(readonly inner: FakeSandbox) {
    this.adapter = inner.adapter;
  }

  delivers() {
    return this.inner.delivers();
  }

  /** After the next build, fix, spec or onboard step's agent ends, these files appear in its worktree. */
  plantAfterNextEdit(files: Record<string, string>): void {
    this.plants.push(files);
  }

  /**
   * v0.2: runs `fn` while the next step of `kind` is live, after its agent ended and before the
   * service sees the result (e.g. a pull request made ready while a session review step runs).
   */
  duringNext(kind: ExecKind, fn: () => Promise<void> | void): void {
    this.during.push({ kind, fn });
  }

  /**
   * The service process "crashes": every call in flight or to come never returns. The real
   * processes in the sandbox are left as they are (the next service's recovery ends them).
   */
  freeze(): void {
    this.frozen = true;
  }

  /** Frozen calls now fail, so the dead service's stuck code can unwind and be stopped. */
  release(): void {
    this.released = true;
    for (const p of this.parked.splice(0)) p();
  }

  private guard<T>(p: () => Promise<T>): Promise<T> {
    if (this.frozen) return this.park();
    return p().then(
      (v) => (this.frozen ? this.park<T>() : v),
      (e: unknown) => (this.frozen ? this.park<T>() : Promise.reject(e)),
    );
  }

  private park<T>(): Promise<T> {
    const gone = () => new Error('service process is gone');
    if (this.released) return Promise.reject(gone());
    return new Promise<T>((_, reject) => {
      this.parked.push(() => reject(gone()));
    });
  }

  create(
    runId: string,
    stepId: string,
    opts: { image?: string; size?: string; proxy?: ProxySpec },
  ): Promise<SandboxHandle> {
    return this.guard(async () => {
      this.creates.push({ runId, stepId, proxy: opts.proxy ?? null });
      if (this.refuseCreate) throw new SandboxRefused(this.refuseCreate);
      return this.inner.create(runId, stepId, opts);
    });
  }

  putFiles(h: SandboxHandle, tar: Readable, destRel: string): Promise<void> {
    // v0.8 agentic defence: the package managers' user files (`pm/`) are recorded, as the step got them.
    if (destRel === 'pm') {
      return this.guard(async () => {
        const entries = await readTar(tar);
        const files: Record<string, string> = {};
        for (const e of entries) if (e.type === 'file') files[e.path] = e.content.toString('utf8');
        this.pmFiles.push({ runId: h.runId, files });
        await this.inner.putFiles(h, tarFromEntries(entries), destRel);
      });
    }
    // v1.x MAP: reader mounts are recorded too (what another repo's app gave the step).
    if (destRel.startsWith('readers/')) {
      return this.guard(async () => {
        const entries = await readTar(tar);
        const files: Record<string, string> = {};
        for (const e of entries) if (e.type === 'file') files[e.path] = e.content.toString('utf8');
        this.readerFiles.push({ runId: h.runId, dest: destRel, files });
        await this.inner.putFiles(h, tarFromEntries(entries), destRel);
      });
    }
    return this.guard(() => this.inner.putFiles(h, tar, destRel));
  }

  exec(h: SandboxHandle, req: ExecReq): Promise<ExecRes> {
    return this.guard(async () => {
      if (!isHarness(req.argv) && !(req.argv[0] === '/bin/sh' && req.argv[1] === '-e')) {
        const res = await this.inner.exec(h, req);
        this.toolExecs.push({ handle: h, argv: [...req.argv], env: { ...req.env }, cwdRel: req.cwdRel, res });
        return res;
      }
      const kind = execKind(req.argv);
      if (kind === 'version') return this.inner.exec(h, req);
      const dir = this.inner.pathOf(h);
      const harnessDir = join(dir, STEP_DIRS.harness);
      const harnessFiles: Record<string, string> = {};
      for (const f of await listFiles(harnessDir)) harnessFiles[f] = await readFile(join(harnessDir, f), 'utf8');
      const kitDir = join(dir, 'kit');
      const kitFiles: Record<string, string> = {};
      for (const f of await listFiles(kitDir)) kitFiles[f] = await readFile(join(kitDir, f), 'utf8');
      const worktreeDir = join(dir, STEP_DIRS.worktree);
      const worktree = await listFiles(worktreeDir);
      const harnessConfig: Record<string, string> = {};
      for (const f of worktree.filter(isHarnessConfig)) harnessConfig[f] = await readFile(join(worktreeDir, f), 'utf8');
      const rec: ExecRecord = {
        kind,
        handle: h,
        argv: [...req.argv],
        env: { ...req.env },
        stdin: req.stdin ?? '',
        worktree,
        harnessFiles,
        kitFiles,
        harnessConfig,
      };
      this.execs.push(rec);
      if (this.readInputs) await this.readInput(rec);
      const running = this.inner.exec(h, req);
      this.started += 1;
      const ran = await running;
      const res = this.extraStderr ? { ...ran, stderr: `${ran.stderr}${this.extraStderr}` } : ran;
      const i = this.during.findIndex((d) => d.kind === kind);
      if (i >= 0) await this.during.splice(i, 1)[0]?.fn();
      const plant = kind === 'build-or-fix' || kind === 'spec' || kind === 'onboard' ? this.plants.shift() : undefined;
      if (plant) {
        for (const [p, content] of Object.entries(plant)) {
          const target = join(dir, STEP_DIRS.worktree, p);
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, content);
        }
      }
      return res;
    });
  }

  /** What `claude` does first in a build, fix or verify step: `get_step_input` with its token. */
  private async readInput(rec: ExecRecord): Promise<void> {
    const raw = rec.harnessFiles['mcp.json'];
    if (!raw) return;
    const cfg = JSON.parse(raw) as {
      mcpServers: Record<string, { url: string; headers: { Authorization: string } } | undefined>;
    };
    const server = cfg.mcpServers[MCP_SERVER_NAME];
    if (!server) return;
    const token = server.headers.Authorization.replace(/^Bearer /, '');
    const r = await readStepInput({ url: server.url, token });
    if (r.ok) rec.input = r.input;
    else rec.inputRefusal = r.refusal;
  }

  getFiles(h: SandboxHandle, what: { kind: 'worktree'; srcRel: string }): Promise<Readable> {
    return this.guard(() => this.inner.getFiles(h, what));
  }

  destroy(h: SandboxHandle): Promise<void> {
    return this.guard(() => this.inner.destroy(h));
  }

  list(runId?: string): Promise<SandboxHandle[]> {
    return this.guard(() => this.inner.list(runId));
  }

  /** Steps of one kind, in order. */
  of(kind: ExecKind): ExecRecord[] {
    return this.execs.filter((e) => e.kind === kind);
  }
}
