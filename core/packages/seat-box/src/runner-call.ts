// One call of the seat runner through its channel: spawn the channel's fixed argv, feed stdin,
// collect bounded output. The only module here that starts a process, and what it starts is the
// channel (ssh to the seat box in wiring), never anything a tool call or launch plan names.
import { spawn } from 'node:child_process';

export interface CallInput {
  argv: readonly string[];
  env: Record<string, string>;
  stdin?: Buffer;
  /** Stdout bytes kept; the rest is drained. */
  stdoutKeep: number;
  /** Stderr bytes kept from the start. */
  stderrKeep: number;
  /** Host-side backstop: the call is killed after this long. */
  backstopMs: number;
}

export interface CallResult {
  code: number | null;
  stdout: Buffer;
  stderrHead: Buffer;
  /** The last bytes of stderr, where the runner's status line is. */
  stderrTail: Buffer;
  stderrBytes: number;
  spawnError?: Error;
  backstop: boolean;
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

export function callRunner(i: CallInput): Promise<CallResult> {
  return new Promise((resolve) => {
    const [cmd, ...args] = i.argv;
    const out = new Head(i.stdoutKeep);
    const errHead = new Head(i.stderrKeep);
    let tail = Buffer.alloc(0);
    let spawnError: Error | undefined;
    let backstop = false;
    let settled = false;
    if (cmd === undefined) {
      resolve({
        code: null,
        stdout: Buffer.alloc(0),
        stderrHead: Buffer.alloc(0),
        stderrTail: Buffer.alloc(0),
        stderrBytes: 0,
        spawnError: new Error('empty channel argv'),
        backstop,
      });
      return;
    }
    const child = spawn(cmd, args, { env: i.env, stdio: ['pipe', 'pipe', 'pipe'] });
    const kill = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    };
    const timer = setTimeout(() => {
      backstop = true;
      kill();
    }, i.backstopMs);
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code,
        stdout: out.bytes(),
        stderrHead: errHead.bytes(),
        stderrTail: tail,
        stderrBytes: errHead.total,
        ...(spawnError ? { spawnError } : {}),
        backstop,
      });
    };
    child.on('error', (e) => {
      spawnError = e;
      finish(null);
    });
    child.on('close', (code) => finish(code));
    // A process the channel left behind can hold the pipes open after the channel exits: stop
    // waiting for it.
    child.on('exit', (code) => {
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish(code);
      }, 2000).unref();
    });
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => {
      errHead.push(c);
      tail = Buffer.concat([tail, c.subarray(Math.max(0, c.length - TAIL_BYTES))]);
      if (tail.length > TAIL_BYTES) tail = tail.subarray(tail.length - TAIL_BYTES);
    });
    // The runner may refuse before reading its input; a closed pipe is not an error here.
    child.stdin.on('error', () => {});
    child.stdin.end(i.stdin ?? Buffer.alloc(0));
  });
}

/** Decodes at most `cap` bytes of UTF-8, cut on a character boundary. */
export function utf8Capped(buf: Buffer, cap: number): string {
  let end = Math.min(buf.length, cap);
  if (end < buf.length) while (end > 0 && ((buf[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return buf.subarray(0, end).toString('utf8');
}
