// `factory-admin forget <id>` (plan-v0.8 3.5; C7): drops the person_ids link row, so the opaque
// ID in log rows names no one. Host-only (admin.ts is not a door). Text-free log rows stay their
// 12 months; nothing else is deleted. Output is fixed text: it never prints a forge ID or login.
import { z } from 'zod';
import type { AdminCommand } from '../admin-command.js';
import type { PersonStore } from './types.js';

const OpaqueIdSchema = z.uuid();

export const FORGET_USAGE = 'factory-admin forget <opaque-id>';

export const forgetCommand: AdminCommand<{ store: Pick<PersonStore, 'forgetPerson'> }> = {
  name: 'forget',
  usage: FORGET_USAGE,
  async run(args, deps) {
    const [id, ...rest] = args;
    if (id === undefined || rest.length > 0) return { code: 2, out: `usage: ${FORGET_USAGE}` };
    // Lower case only: the store compares uuids, and a person must not be forgotten by accident
    // through a near-miss string.
    if (!OpaqueIdSchema.safeParse(id).success || id !== id.toLowerCase()) {
      return { code: 2, out: 'not an opaque person ID (a lower-case UUID)' };
    }
    const done = await deps.store.forgetPerson(id);
    return done
      ? { code: 0, out: 'forgotten: the link row is gone; log rows keep the opaque ID only' }
      : { code: 1, out: 'no such person (already forgotten or never seen)' };
  },
};
