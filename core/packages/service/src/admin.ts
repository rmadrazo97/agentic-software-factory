// `factory-admin` (plan-v0.8 3.1): a host-only binary in the service image, not a door. One command
// table; V8-4 (`items/admin.ts`: `tracker export`), V8-8 (`people/admin.ts`: `forget <id>`) and
// V8-11 (`ops/admin.ts`: `restore --check --identity <file>`) each export their command, and V8-0's
// scaffolds of the three refuse until then. Nothing here listens or reads a network request: it runs
// from a root shell on the host, under the client's grant. Output is codes, counts and IDs only.
// V8-11 adds the binary's entry (it opens the store and the two seams, then calls `runAdmin`).
import { ADMIN_EXIT, type AdminCommand, type AdminDeps, type AdminExit } from './admin-command.js';
import { trackerExportCommand } from './items/admin.js';
import { restoreCheckCommand } from './ops/admin.js';
import { forgetCommand } from './people/admin.js';

export { ADMIN_EXIT, type AdminCommand, type AdminDeps, type AdminExit, type AdminIo } from './admin-command.js';

/** The command table: one row per command, in `help` order. */
export const ADMIN_COMMANDS: readonly AdminCommand[] = [trackerExportCommand, forgetCommand, restoreCheckCommand];

/** Runs `factory-admin <command> [args]`; never throws (a throw is exit 1 with a fixed line). */
export async function runAdmin(argv: readonly string[], deps: AdminDeps): Promise<AdminExit> {
  const [name, ...args] = argv;
  if (name === undefined || name === 'help' || name === '--help') {
    for (const c of ADMIN_COMMANDS) deps.io.out(c.usage);
    return name === undefined ? ADMIN_EXIT.usage : ADMIN_EXIT.ok;
  }
  const command = ADMIN_COMMANDS.find((c) => c.name === name);
  if (!command) {
    deps.io.err('unknown command; factory-admin help lists them');
    return ADMIN_EXIT.usage;
  }
  try {
    const r = await command.run(args, deps);
    if (r.out !== '') (r.code === ADMIN_EXIT.ok ? deps.io.out : deps.io.err)(r.out);
    return r.code;
  } catch (e) {
    deps.io.err(`${command.name} failed: ${e instanceof Error ? e.name : 'error'}`);
    return ADMIN_EXIT.failed;
  }
}
