// `factory-admin` (plan-v0.8 3.1): a host-only binary in the service image, not a door. One command
// table: `tracker export` (`items/admin.ts`), `forget <id>` (`people/admin.ts`) and the operations
// commands `restore --check`, `dump`, `health` (`ops/admin.ts`). Nothing here listens or reads a
// network request: it runs from a root shell on the host, under the client's grant. Output is codes,
// counts and IDs only. The binary's entry is `ops/factory-admin.ts` (the Dockerfile's
// `factory-admin` runs `dist/ops/factory-admin.js`): it opens the store and the two seams
// (`wiring.adminAdapters`), then calls `runAdmin`.
import { ADMIN_EXIT, type AdminCommand, type AdminDeps, type AdminExit } from './admin-command.js';
import { trackerExportCommand } from './items/admin.js';
import { OPS_ADMIN_COMMANDS } from './ops/admin.js';
import { forgetCommand } from './people/admin.js';
import { depWatchCommand } from './watch/admin.js';

export { ADMIN_EXIT, type AdminCommand, type AdminDeps, type AdminExit, type AdminIo } from './admin-command.js';

/** The command table: one row per command, in `help` order. */
export const ADMIN_COMMANDS: readonly AdminCommand[] = [
  trackerExportCommand,
  forgetCommand,
  ...OPS_ADMIN_COMMANDS,
  depWatchCommand,
];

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
