// The four run-token tools of candidate A (plan §3.4, inv-56): `sh`, `read`, `write`, `edit`.
//
// Every call goes token hash → the step's binding → that step's microVM handle, and becomes one
// or more `Sandbox.exec` calls there. Nothing here touches a file or opens a process on the
// machine it runs on: the tools have no way to the seat box, its login or its listener, whatever
// a path or argv says. Each exec is an argv (never a shell string the tools build) with the
// step's fixed environment.
//
// The path rule: a lexical check here (`worktreeRelPath`), then, in the microVM, `realpath -m`
// of the worktree and of the path must differ by exactly the path, so no component is a symlink
// that resolves (an escaping one or any other); a link loop, which `realpath -m` leaves as is,
// resolves nowhere and the operation then fails on it (ELOOP). The check and the operation are two execs; nothing of the
// agent runs between them, because every exec ends by killing every process of the run (the
// sandbox seam's invariant) and calls of one step are serialised here.
import {
  EditInputSchema,
  type EditOutput,
  type ExecReq,
  type ExecRes,
  FILE_MAX_BYTES,
  ReadInputSchema,
  type ReadOutput,
  SANDBOX_TOOLS_BY_KIND,
  type Sandbox,
  SandboxError,
  type SandboxHandle,
  type SandboxToolName,
  type SandboxToolRefusal,
  type SandboxToolSink,
  SH_ARGV_MAX_BYTES,
  SH_STDERR_MAX_BYTES,
  SH_STDOUT_MAX_BYTES,
  SH_TIMEOUT_DEFAULT_S,
  ShInputSchema,
  type ShOutput,
  STEP_DIRS,
  type StepKind,
  type ToolResult,
  WriteInputSchema,
  type WriteOutput,
} from '@asf/seams';
import { parentRel, worktreeRelPath } from './worktree-path.js';

/** What a running step's token is bound to. */
export interface StepBinding {
  /** The step's microVM. */
  handle: SandboxHandle;
  kind: StepKind;
  /** Exactly the environment of every tool exec (PATH, HOME, LANG, the sandbox proxy variables). */
  env: Record<string, string>;
}

export interface SandboxToolsOptions {
  /** The microVM side (a `SeatGuardedSandbox` in wiring). */
  sandbox: Sandbox;
  /** Folder of the coreutils the path rule and file tools run in the microVM (default `/usr/bin`). */
  coreutilsDir?: string;
  /** Timeout of the tools' own execs (default 30 s). */
  opTimeoutMs?: number;
}

const HASH_RE = /^[0-9a-f]{64}$/;

class Refused extends Error {
  constructor(readonly code: SandboxToolRefusal) {
    super(code);
  }
}

/** UTF-8 text cut to at most `max` bytes on a character boundary. */
export function cutUtf8(s: string, max: number): { text: string; cut: boolean } {
  const buf = Buffer.from(s, 'utf8');
  if (buf.length <= max) return { text: s, cut: false };
  let end = max;
  while (end > 0 && ((buf[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return { text: buf.subarray(0, end).toString('utf8'), cut: true };
}

/** The tool sink the MCP door calls (see `SandboxToolSink`). */
export class SandboxTools implements SandboxToolSink {
  private readonly bindings = new Map<string, StepBinding>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly bin: (name: string) => string;
  private readonly opTimeoutMs: number;

  constructor(private readonly opts: SandboxToolsOptions) {
    const dir = opts.coreutilsDir ?? '/usr/bin';
    if (!dir.startsWith('/')) throw new TypeError('coreutilsDir must be absolute');
    this.bin = (name) => `${dir.replace(/\/$/, '')}/${name}`;
    this.opTimeoutMs = opts.opTimeoutMs ?? 30_000;
  }

  /**
   * Binds a running step's run-token hash to its microVM. Returns the unbind, which the service
   * calls when the step ends (after that the token is `not-running`). One token, one handle.
   */
  bind(tokenHash: string, b: StepBinding): () => void {
    if (!HASH_RE.test(tokenHash)) throw new TypeError('tokenHash must be lowercase SHA-256 hex');
    if (this.bindings.has(tokenHash)) throw new TypeError('token already bound');
    for (const other of this.bindings.values()) {
      if (other.handle.id === b.handle.id) throw new TypeError('sandbox already bound to another token');
    }
    const binding: StepBinding = { handle: { ...b.handle }, kind: b.kind, env: { ...b.env } };
    this.bindings.set(tokenHash, binding);
    return () => {
      if (this.bindings.get(tokenHash) === binding) this.bindings.delete(tokenHash);
    };
  }

  /** v0.7 (inv-69): the door serves the four tools only to a step bound to its microVM here. */
  serves(tokenHash: string): boolean {
    return this.bindings.has(tokenHash);
  }

  sh(tokenHash: string, input: unknown): Promise<ToolResult<ShOutput>> {
    return this.call(tokenHash, 'sh', async (b) => {
      const parsed = ShInputSchema.safeParse(input);
      if (!parsed.success) throw new Refused('bad-input');
      const i = parsed.data;
      if (i.argv.some((w) => w.includes('\0'))) throw new Refused('bad-input');
      if (i.argv.reduce((n, w) => n + Buffer.byteLength(w, 'utf8'), 0) > SH_ARGV_MAX_BYTES) {
        throw new Refused('bad-input');
      }
      if (i.stdin?.includes('\0')) throw new Refused('bad-input');
      let cwdRel: string = STEP_DIRS.worktree;
      if (i.cwd !== undefined) {
        const rel = worktreeRelPath(i.cwd);
        if (rel === null) throw new Refused('bad-path');
        await this.assertInside(b, rel);
        cwdRel = `${STEP_DIRS.worktree}/${rel}`;
      }
      const res = await this.exec(b, {
        argv: [...i.argv],
        env: { ...b.env },
        cwdRel,
        ...(i.stdin !== undefined ? { stdin: i.stdin } : {}),
        timeoutMs: (i.timeoutS ?? SH_TIMEOUT_DEFAULT_S) * 1000,
      });
      const out = cutUtf8(res.stdout, SH_STDOUT_MAX_BYTES);
      const err = cutUtf8(res.stderr, SH_STDERR_MAX_BYTES);
      return {
        exitCode: res.exitCode,
        timedOut: res.timedOut,
        stdout: out.text,
        stderr: err.text,
        stdoutCut: out.cut,
        stderrCut: err.cut,
      };
    });
  }

  read(tokenHash: string, input: unknown): Promise<ToolResult<ReadOutput>> {
    return this.call(tokenHash, 'read', async (b) => {
      const parsed = ReadInputSchema.safeParse(input);
      if (!parsed.success) throw new Refused('bad-input');
      const rel = worktreeRelPath(parsed.data.path);
      if (rel === null) throw new Refused('bad-path');
      await this.assertInside(b, rel);
      const offset = parsed.data.offset ?? 0;
      const content = await this.readRaw(b, rel, offset);
      const c = cutUtf8(content, FILE_MAX_BYTES);
      return { content: c.text, bytes: Buffer.byteLength(c.text, 'utf8'), cut: c.cut };
    });
  }

  write(tokenHash: string, input: unknown): Promise<ToolResult<WriteOutput>> {
    return this.call(tokenHash, 'write', async (b) => {
      const parsed = WriteInputSchema.safeParse(input);
      if (!parsed.success) throw new Refused('bad-input');
      const rel = worktreeRelPath(parsed.data.path);
      if (rel === null) throw new Refused('bad-path');
      const bytes = Buffer.byteLength(parsed.data.content, 'utf8');
      if (bytes > FILE_MAX_BYTES) throw new Refused('too-large');
      if (parsed.data.content.includes('\0')) throw new Refused('bad-input');
      await this.assertInside(b, rel);
      await this.writeRaw(b, rel, parsed.data.content);
      return { bytes };
    });
  }

  edit(tokenHash: string, input: unknown): Promise<ToolResult<EditOutput>> {
    return this.call(tokenHash, 'edit', async (b) => {
      const parsed = EditInputSchema.safeParse(input);
      if (!parsed.success) throw new Refused('bad-input');
      const { oldText, newText, replaceAll } = parsed.data;
      if (newText.includes('\0')) throw new Refused('bad-input');
      const rel = worktreeRelPath(parsed.data.path);
      if (rel === null) throw new Refused('bad-path');
      await this.assertInside(b, rel);
      const before = await this.readRaw(b, rel, 0);
      if (Buffer.byteLength(before, 'utf8') > FILE_MAX_BYTES) throw new Refused('too-large');
      // The seam decodes output as UTF-8: a file that is not valid UTF-8 would be rewritten.
      if (before.includes('�') || before.includes('\0')) throw new Refused('not-text');
      const parts = before.split(oldText);
      const n = parts.length - 1;
      if (n === 0) throw new Refused('no-match');
      if (n > 1 && replaceAll !== true) throw new Refused('not-unique');
      const after = parts.join(newText);
      if (Buffer.byteLength(after, 'utf8') > FILE_MAX_BYTES) throw new Refused('too-large');
      await this.writeRaw(b, rel, after);
      return { replacements: n };
    });
  }

  // ---- internals ----

  /** Serialises the calls of one token, checks the binding and the step kind, maps failures. */
  private call<T>(
    tokenHash: string,
    tool: SandboxToolName,
    fn: (b: StepBinding) => Promise<T>,
  ): Promise<ToolResult<T>> {
    const key = typeof tokenHash === 'string' && HASH_RE.test(tokenHash) ? tokenHash : null;
    const run = async (): Promise<ToolResult<T>> => {
      const b = key === null ? undefined : this.bindings.get(key);
      if (!b) return { ok: false, refusal: 'not-running' };
      if (!SANDBOX_TOOLS_BY_KIND[b.kind].includes(tool)) return { ok: false, refusal: 'not-allowed' };
      try {
        return { ok: true, value: await fn(b) };
      } catch (e) {
        if (e instanceof Refused) return { ok: false, refusal: e.code };
        // An ended or destroyed step reads as not running; anything else is the sandbox's fault.
        if (e instanceof SandboxError && e.code === 'unknown-handle') return { ok: false, refusal: 'not-running' };
        return { ok: false, refusal: 'unavailable' };
      }
    };
    if (key === null) return run();
    const prev = this.queues.get(key) ?? Promise.resolve();
    const next = prev.then(run, run);
    this.queues.set(key, next);
    void next.finally(() => {
      if (this.queues.get(key) === next) this.queues.delete(key);
    });
    return next;
  }

  private exec(b: StepBinding, req: ExecReq): Promise<ExecRes> {
    return this.opts.sandbox.exec(b.handle, req);
  }

  private op(b: StepBinding, argv: string[], stdin?: string): Promise<ExecRes> {
    return this.exec(b, {
      argv,
      env: { ...b.env },
      cwdRel: STEP_DIRS.worktree,
      ...(stdin !== undefined ? { stdin } : {}),
      timeoutMs: this.opTimeoutMs,
    });
  }

  /**
   * Refuses (`outside-worktree`) a path with any symlink component, the last one included. The
   * path need not exist (`realpath -m`). `./` keeps a leading `-` from reading as an option.
   */
  private async assertInside(b: StepBinding, rel: string): Promise<void> {
    const r = await this.op(b, [this.bin('realpath'), '-m', '--', '.', `./${rel}`]);
    if (r.timedOut || r.exitCode === null || r.exitCode === 126 || r.exitCode === 127) throw new Refused('unavailable');
    if (r.exitCode !== 0) throw new Refused('outside-worktree');
    const lines = r.stdout.split('\n');
    if (lines.length !== 3 || lines[2] !== '') throw new Refused('unavailable');
    const [base, target] = lines as [string, string];
    if (!base.startsWith('/')) throw new Refused('unavailable');
    const want = base === '/' ? `/${rel}` : `${base}/${rel}`;
    if (target !== want) throw new Refused('outside-worktree');
  }

  /** The file's text from byte `offset`, at most `FILE_MAX_BYTES + 1` bytes (so a cut shows). */
  private async readRaw(b: StepBinding, rel: string, offset: number): Promise<string> {
    const argv =
      offset > 0
        ? [this.bin('tail'), '-c', `+${offset + 1}`, `./${rel}`]
        : [this.bin('head'), '-c', String(FILE_MAX_BYTES + 1), `./${rel}`];
    const r = await this.op(b, argv);
    if (r.timedOut) throw new Refused('unavailable');
    if (r.exitCode !== 0) throw new Refused('not-found');
    return r.stdout;
  }

  private async writeRaw(b: StepBinding, rel: string, content: string): Promise<void> {
    const parent = parentRel(rel);
    if (parent !== null) {
      const m = await this.op(b, [this.bin('mkdir'), '-p', `./${parent}`]);
      if (m.timedOut) throw new Refused('unavailable');
      if (m.exitCode !== 0) throw new Refused('bad-path');
    }
    const t = await this.op(b, [this.bin('tee'), `./${rel}`], content);
    if (t.timedOut) throw new Refused('unavailable');
    if (t.exitCode !== 0) throw new Refused('bad-path');
  }
}
