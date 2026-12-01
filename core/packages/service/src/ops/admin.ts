// V8-11's `factory-admin` commands (plan-v0.8 3.1; request ahead-v08-ops 5). Host-only, run with
// `docker compose exec -T service factory-admin …` (deploy/install.sh); output is codes, counts and
// ages only.
//
//   restore --check --identity -          the restore check (inv-82); the identity on stdin only (install.sh
//                                         pipes it), never a file: a file would have to be copied into the
//                                         container's writable layer (v0.8 security review 7); never stored
//   dump [--if-older-hours N]             one encrypted dump now (install.sh's first: N = 20)
//   health                                the `GET /healthz` fields, as JSON
//
// Decision 63: no host command records an offered release; the service reads the update bot's open
// pull request through the forge (`ops/offer.ts`).
import { ADMIN_EXIT, type AdminCommand, type AdminDeps } from '../admin-command.js';
import { createHealthz } from '../health.js';
import { type DbTools, pgCliTools } from './db-tools.js';
import { runDump } from './dump.js';
import { IDENTITY_MAX_BYTES, runRestoreCheck } from './restore.js';

/** What the ops commands take beyond `AdminDeps`; the defaults are the real ones. */
export interface OpsAdminOptions {
  tools?: (deps: AdminDeps) => DbTools;
  /** The identity file's bytes from stdin; refuses a terminal. */
  readStdin?: () => Promise<Buffer>;
  env?: Readonly<Record<string, string | undefined>>;
}

const quietLog = { info() {}, warn() {}, error() {} };

/** Reads stdin up to the identity limit (+1, so a larger input is refused rather than cut). */
export async function readStdinLimited(limit = IDENTITY_MAX_BYTES + 1): Promise<Buffer> {
  if (process.stdin.isTTY) throw new Error('stdin is a terminal');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of process.stdin) {
    const b = Buffer.from(c as Uint8Array);
    chunks.push(b);
    size += b.length;
    if (size >= limit) break;
  }
  return Buffer.concat(chunks).subarray(0, limit);
}

function toolsOf(o: OpsAdminOptions, deps: AdminDeps): DbTools {
  return o.tools ? o.tools(deps) : pgCliTools({ url: deps.config.postgres.url });
}

const RESTORE_USAGE = 'restore --check --identity -';

export function makeRestoreCheckCommand(o: OpsAdminOptions = {}): AdminCommand {
  return {
    name: 'restore',
    usage: RESTORE_USAGE,
    async run(args, deps) {
      const i = args.indexOf('--identity');
      const source = i >= 0 ? args[i + 1] : undefined;
      if (!args.includes('--check') || source === undefined || args.length !== 3) {
        return { code: ADMIN_EXIT.usage, out: `usage: factory-admin ${RESTORE_USAGE}` };
      }
      // Stdin only (security review 7): a key file inside the container would stay in its layer.
      if (source !== '-') {
        return { code: ADMIN_EXIT.usage, out: 'pipe the identity on stdin (--identity -); a file is refused' };
      }
      let identity: Buffer;
      try {
        identity = await (o.readStdin ?? readStdinLimited)();
      } catch {
        return { code: ADMIN_EXIT.usage, out: 'the identity could not be read (pipe it on stdin: --identity -)' };
      }
      const r = await runRestoreCheck(
        {
          store: deps.store,
          dumpStore: deps.dumpStore,
          tools: toolsOf(o, deps),
          now: () => deps.clock.now(),
          log: quietLog,
        },
        identity,
      );
      return r.ok
        ? { code: ADMIN_EXIT.ok, out: `restore check passed: ${r.dump} (${r.tables} tables, row counts equal)` }
        : {
            code: ADMIN_EXIT.failed,
            out: `restore check failed: ${r.failure}${r.dump ? ` (${r.dump}, ${r.mismatched} of ${r.tables} tables differ)` : ''}`,
          };
    },
  };
}

export function makeDumpCommand(o: OpsAdminOptions = {}): AdminCommand {
  return {
    name: 'dump',
    usage: 'dump [--if-older-hours N]',
    async run(args, deps) {
      let ifOlderHours: number | undefined;
      if (args.length > 0) {
        const n = args[1];
        if (args[0] !== '--if-older-hours' || args.length !== 2 || n === undefined || !/^[0-9]{1,4}$/.test(n)) {
          return { code: ADMIN_EXIT.usage, out: 'usage: factory-admin dump [--if-older-hours N]' };
        }
        ifOlderHours = Number(n);
      }
      const r = await runDump(
        {
          dump: deps.config.deploy?.dump,
          store: deps.store,
          dumpStore: deps.dumpStore,
          tools: toolsOf(o, deps),
          now: () => deps.clock.now(),
          log: quietLog,
        },
        ifOlderHours === undefined ? {} : { ifOlderHours },
      );
      if (r.status === 'done') return { code: ADMIN_EXIT.ok, out: `dump stored: ${r.name} (${r.tables} tables)` };
      if (r.status === 'skipped') return { code: ADMIN_EXIT.ok, out: `dump skipped: the last is ${r.ageHours} h old` };
      return { code: ADMIN_EXIT.failed, out: `dump failed: ${r.reason}` };
    },
  };
}

export function makeHealthCommand(o: OpsAdminOptions = {}): AdminCommand {
  return {
    name: 'health',
    usage: 'health',
    async run(args, deps) {
      if (args.length > 0) return { code: ADMIN_EXIT.usage, out: 'usage: factory-admin health' };
      const healthz = createHealthz({
        // This process probes nothing: the isolation line is the service's (`GET /healthz`).
        health: {
          async report() {
            const b = await deps.store.exportBacklog().catch(() => null);
            const now = deps.clock.now();
            return {
              vm: { status: 'unknown', rule: 'not-probed' },
              ...(b
                ? {
                    export: {
                      on: deps.config.telemetry?.enabled === true,
                      backlog: b.rows,
                      oldestAgeSeconds:
                        b.oldestAt === null
                          ? null
                          : Math.max(0, Math.floor((now.getTime() - b.oldestAt.getTime()) / 1000)),
                    },
                  }
                : {}),
            };
          },
        },
        store: deps.store,
        now: () => deps.clock.now(),
        ...(o.env ? { env: o.env } : {}),
      });
      return { code: ADMIN_EXIT.ok, out: JSON.stringify(await healthz.read()) };
    },
  };
}

/** `restore --check` (the name V8-0's table imports). */
export const restoreCheckCommand: AdminCommand = makeRestoreCheckCommand();
export const dumpCommand: AdminCommand = makeDumpCommand();
export const healthCommand: AdminCommand = makeHealthCommand();
/** V8-11's rows of `ADMIN_COMMANDS` (request V8-11 §2: `admin.ts` lists all of them). */
export const OPS_ADMIN_COMMANDS: readonly AdminCommand[] = [restoreCheckCommand, dumpCommand, healthCommand];
