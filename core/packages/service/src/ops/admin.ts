// `factory-admin restore --check --identity <file>` (plan-v0.8 3.1, inv-82): restores the latest
// dump into a scratch Postgres and compares row counts; the client's contact supplies the key file,
// which is never stored. SCAFFOLD (V8-0): refuses until V8-11 builds it; until one check passes no
// lane but `session` starts (`install-incomplete`).
import { ADMIN_EXIT, type AdminCommand } from '../admin-command.js';

export const restoreCheckCommand: AdminCommand = {
  name: 'restore',
  usage: 'restore --check --identity <file>',
  async run() {
    return { code: ADMIN_EXIT.notBuilt, out: 'restore --check is not built yet' };
  },
};
