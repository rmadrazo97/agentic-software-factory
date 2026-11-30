// One call of the runner through the channel: spawn, feed stdin, collect bounded output.
import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';

export interface CallInput {
  argv: readonly string[];
  env: Record<string, string>;
  /** Bytes, a stream (its error ends the call), or nothing (stdin is closed). */
  stdin?: Buffer | Readable;
  /** Stdout bytes kept; the rest is drained. */
  stdoutKeep: number;
  /** Stdout bytes beyond which the call is killed (`overCap`). */
  stdoutKill?: number;
  /** Stderr bytes kept from the start. */
  stderrKeep: number;
  /** Host-side backstop: the call is killed after this long (`backstop`). */
  backstopMs?: number;
}

export interface CallResult {
  code: number | null;
  stdout: Buffer;
  stdoutBytes: number;
  stderrHead: Buffer;
  /** The last bytes of stderr, where the runner's status line is. */
  stderrTail: Buffer;
  stderrBytes: number;
  spawnError?: Error;
  inputError?: Error;
  backstop: boolean;
  overCap: boolean;
}

const TAIL_BYTES = 256;

class Head {
  private readonly chunks: Buffer[] = [];
  private kept = 0;
  total = 0;
  constructor(private readonly keep: number) {}
  push(c: Buffer): void {
    this.total += c.length;
    if (this.kept >= this.keep) return;
    const take = c.subarray(0, this.keep - this.kept);
    this.chunks.push(take);
    this.kept += take.length;
  }
  bytes(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

class Tail {
  private buf = Buffer.alloc(0);
  push(c: Buffer): void {
    this.buf = Buffer.concat([this.buf, c.subarray(Math.max(0, c.length - TAIL_BYTES))]);
    if (this.buf.length > TAIL_BYTES) this.buf = this.buf.subarray(this.buf.length - TAIL_BYTES);
  }
  bytes(): Buffer {
    return this.buf;
  }
}

export function callRunner(i: CallInput): Promise<CallResult> {
  return new Promise((resolve) => {
    const [cmd, ...args] = i.argv;
    const out = new Head(i.stdoutKeep);
    const errHead = new Head(i.stderrKeep);
    const errTail = new Tail();
    let spawnError: Error | undefined;
    let inputError: Error | undefined;
    let backstop = false;
    let overCap = false;
    let settled = false;
    if (cmd === undefined) {
      resolve({
        code: null,
        stdout: Buffer.alloc(0),
        stdoutBytes: 0,
        stderrHead: Buffer.alloc(0),
        stderrTail: Buffer.alloc(0),
        stderrBytes: 0,
        spawnError: new Error('empty channel argv'),
        backstop,
        overCap,
      });
      return;
    }
    const child = spawn(cmd, args, { env: i.env, stdio: ['pipe', 'pipe', 'pipe'] });
    const kill = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    };
    const timer =
      i.backstopMs === undefined
        ? null
        : setTimeout(() => {
            backstop = true;
            kill();
          }, i.backstopMs);
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({
        code,
        stdout: out.bytes(),
        stdoutBytes: out.total,
        stderrHead: errHead.bytes(),
        stderrTail: errTail.bytes(),
        stderrBytes: errHead.total,
        spawnError,
        inputError,
        backstop,
        overCap,
      });
    };
    child.on('error', (e) => {
      spawnError = e;
      finish(null);
    });
    child.on('close', (code) => finish(code));
    // A process the channel left behind can hold the pipes open after the channel exits (a killed
    // `ssh` never does; a killed local script's children may): stop waiting for them.
    child.on('exit', (code) => {
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish(code);
      }, 2000).unref();
    });
    child.stdout.on('data', (c: Buffer) => {
      out.push(c);
      if (i.stdoutKill !== undefined && out.total > i.stdoutKill && !overCap) {
        overCap = true;
        kill();
      }
    });
    child.stderr.on('data', (c: Buffer) => {
      errHead.push(c);
      errTail.push(c);
    });
    // The runner may refuse before reading its input; a closed pipe is not an error here.
    child.stdin.on('error', () => {});
    const src = i.stdin;
    if (src === undefined) child.stdin.end();
    else if (Buffer.isBuffer(src)) child.stdin.end(src);
    else {
      src.on('error', (e: Error) => {
        inputError = e;
        kill();
      });
      src.pipe(child.stdin);
    }
  });
}

/** Decodes at most `cap` bytes of UTF-8, cut on a character boundary. */
export function utf8Capped(buf: Buffer, cap: number): string {
  const s = buf.toString('utf8');
  if (Buffer.byteLength(s) <= cap) return s;
  const enc = Buffer.from(s, 'utf8');
  let end = cap;
  while (end > 0 && ((enc[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return enc.subarray(0, end).toString('utf8');
}
