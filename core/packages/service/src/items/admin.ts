// `factory-admin tracker export` (plan-v0.8 3.2, Ring 0 migration): one tracker issue per open item
// and the key mapping. SCAFFOLD (V8-0): refuses until V8-4 builds it; V8-14's second migration
// waits for it.
import { ADMIN_EXIT, type AdminCommand } from '../admin-command.js';

export const trackerExportCommand: AdminCommand = {
  name: 'tracker',
  usage: 'tracker export',
  async run() {
    return { code: ADMIN_EXIT.notBuilt, out: 'tracker export is not built yet' };
  },
};
