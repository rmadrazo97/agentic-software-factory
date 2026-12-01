// `factory-admin forget <id>` (plan-v0.8 3.5, C7): drops a person's link row; text-free log rows
// stay their 12 months. SCAFFOLD (V8-0): refuses until V8-8 builds it over `store.forgetPerson`.
import { ADMIN_EXIT, type AdminCommand } from '../admin-command.js';

export const forgetCommand: AdminCommand = {
  name: 'forget',
  usage: 'forget <opaque id>',
  async run() {
    return { code: ADMIN_EXIT.notBuilt, out: 'forget is not built yet' };
  },
};
