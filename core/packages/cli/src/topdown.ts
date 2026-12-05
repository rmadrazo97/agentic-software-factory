// AU-14 (plan-autonomy §3, owner 2026-12-05: "scaffold information from less detail to more detail
// based on what the user asks, but at first it should be top-down"). The CLI's human output starts
// with a one-line verdict and at most six summary lines; `--detail` (or `-v`) prints today's full
// output, and `--json` is unchanged. This module is the mechanism only, kept in the render layer so
// the commands themselves do not change: it buffers what a command prints, records what the API
// client, `validate` and `explain` answered, and after the command hands the records to the
// command's summary (`render-topdown.ts`). A command without a summary, a summary that does not
// recognise its records, `--json`, `--watch`, `--wait` (a prompt follows), `--detail` or
// `ASF_DETAIL=1` all print exactly what the command printed.
import { type ApiClient, DEFAULT_INSTANCE } from '@asf/api';
import { Command, InvalidArgumentError } from 'commander';
import type { Connection } from './connect.js';
import type { CliDeps, SpecExplain, SpecValidate } from './deps.js';
import type { ExitCode } from './errors.js';
import { DIGEST_AUDIENCES, type DigestAudience } from './render-digest-depths.js';
import { type ApiCall, SUMMARIES, type SummaryInput } from './render-topdown.js';

/** Set to `1` (or `true`): every command prints its full output, as `--detail` does. */
export const DETAIL_ENV = 'ASF_DETAIL';

/** The commands that print a verdict and a summary first (the rest are short already). */
export const TOP_DOWN_COMMANDS = Object.keys(SUMMARIES);

/** Options under which the command prints what it always printed. */
const PASS_THROUGH_OPTIONS = ['detail', 'json', 'watch', 'wait'] as const;

export interface TopDown {
  /** The deps every command gets: `io.out` goes to the current sink; validate and explain are recorded. */
  deps: CliDeps;
  /** The connection with a recording client (the raw client stays available to summaries). */
  connection(c: Connection): Connection;
  /** Runs one command action, top-down unless an option or the command asks for the full output. */
  around(args: readonly unknown[], fn: () => Promise<ExitCode>): Promise<ExitCode>;
  /** Adds `--detail`/`-v` to the top-down commands and `--for` to `digest`. */
  addOptions(program: Command): void;
}

function parseAudience(v: string): DigestAudience {
  if ((DIGEST_AUDIENCES as readonly string[]).includes(v)) return v as DigestAudience;
  throw new InvalidArgumentError(`one of ${DIGEST_AUDIENCES.join(', ')}`);
}

function recordingClient(client: ApiClient, record: (c: ApiCall) => void): ApiClient {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const v: unknown = Reflect.get(target, prop, receiver);
      if (typeof v !== 'function') return v;
      return async (...a: unknown[]) => {
        const output: unknown = await (v as (...x: unknown[]) => Promise<unknown>).apply(target, a);
        record(
          prop === 'call' ? { name: String(a[0]), input: a[1], output } : { name: String(prop), input: a[0], output },
        );
        return output;
      };
    },
  });
}

export function createTopDown(base: CliDeps): TopDown {
  let buffer: string[] | null = null;
  let calls: ApiCall[] = [];
  let reports: ReturnType<SpecValidate>[] = [];
  let explains: ReturnType<SpecExplain>[] = [];
  let raw: ApiClient | null = null;
  const probes = new Map<number, boolean>();

  const deps: CliDeps = {
    ...base,
    io: {
      ...base.io,
      out: (text) => (buffer ? buffer.push(text) : base.io.out(text)),
      // A prompt shows what was buffered first, so the person reads it before answering.
      prompt: (q) => {
        flush();
        return base.io.prompt(q);
      },
    },
    loadValidator: async () => {
      const v = await base.loadValidator();
      return ((...a: Parameters<SpecValidate>) => {
        const r = v(...a);
        reports.push(r);
        return r;
      }) as SpecValidate;
    },
    // AU-11: `factory instances` probes each API port; the summary reads the answers.
    ...(base.probePort
      ? {
          probePort: async (port: number) => {
            const up = await (base.probePort as (p: number) => Promise<boolean>)(port);
            probes.set(port, up);
            return up;
          },
        }
      : {}),
    loadSpecExplain: async () => {
      const e = await base.loadSpecExplain();
      return ((...a: Parameters<SpecExplain>) => {
        const r = e(...a);
        explains.push(r);
        return r;
      }) as SpecExplain;
    },
  };

  function flush(): void {
    const b = buffer;
    buffer = null;
    for (const t of b ?? []) base.io.out(t);
  }

  function detailAsked(opts: Record<string, unknown>): boolean {
    if (PASS_THROUGH_OPTIONS.some((o) => opts[o] === true)) return true;
    // An explicit depth (`digest --for`) is a request for that view, whatever the default is.
    if (opts.for !== undefined) return false;
    const env = (base.env[DETAIL_ENV] ?? '').toLowerCase();
    return env === '1' || env === 'true';
  }

  return {
    deps,
    connection(c) {
      raw = c.client;
      return { ...c, client: recordingClient(c.client, (call) => calls.push(call)) };
    },
    async around(args, fn) {
      const cmd = args.at(-1);
      const summary = cmd instanceof Command ? SUMMARIES[cmd.name()] : undefined;
      if (!(cmd instanceof Command) || !summary) return fn();
      const opts = cmd.opts() as Record<string, unknown>;
      if (detailAsked(opts)) return fn();
      calls = [];
      reports = [];
      explains = [];
      probes.clear();
      buffer = [];
      let code: ExitCode;
      try {
        code = await fn();
      } catch (e) {
        // A failure shows everything printed before it, then the error (as without top-down).
        flush();
        throw e;
      }
      const lines = (buffer ?? []).flatMap((t) => t.split('\n'));
      buffer = null;
      const input: SummaryInput = {
        command: cmd.name(),
        positional: cmd.processedArgs.filter((a): a is string => typeof a === 'string'),
        opts,
        code,
        calls,
        reports,
        explains,
        lines,
        client: raw,
        now: base.now(),
        homeDir: base.homeDir,
        instance: base.instance ?? DEFAULT_INSTANCE,
        probes,
      };
      let out: string[] | null;
      try {
        out = await summary(input);
      } catch {
        out = null;
      }
      for (const t of out ?? lines) base.io.out(t);
      return code;
    },
    addOptions(program) {
      for (const c of program.commands) {
        if (!TOP_DOWN_COMMANDS.includes(c.name())) continue;
        c.option('-v, --detail', 'print the full output (default: a one-line verdict and a short summary)');
        if (c.name() === 'digest') {
          c.option(
            '--for <audience>',
            `one depth: ${DIGEST_AUDIENCES.join(', ')} (default: a short summary of the three)`,
            parseAudience,
          );
        }
      }
    },
  };
}
