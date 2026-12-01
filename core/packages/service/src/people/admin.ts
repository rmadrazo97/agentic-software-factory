// `factory-admin forget <id>` (plan-v0.8 3.5, C7): the people module's command for the table in
// `admin.ts`. Built in `forget.ts` over `store.forgetPerson`: it drops a person's link row; text-free
// log rows stay their 12 months.
export { FORGET_USAGE, forgetCommand } from './forget.js';
