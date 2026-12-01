// No owner, no auto-merge (plan-v0.8 3.4, delivery "After we leave" 1, inv-75): the service's side
// of `@asf/heartbeat`'s rule. It reads the control repo's CODEOWNERS at its default branch head
// (`Forge.codeowners`), names the owners of `.factory/**` (`factoryOwners`), resolves them to forge
// IDs, and matches them with the acts that keep an owner active (`store.ownerActivity`, opaque IDs
// mapped back with `store.forgeIdOf`). The pure rule is the heartbeat's; this file only gathers.
//
// Resolution (ours): `@<login>` resolves only for the configured owner (the forge has no login
// lookup: request V8-6 §1); `@<org>/<team>` through `Forge.teams` for the control repo's own
// organisation; e-mail addresses and any other handle resolve to nobody. Whatever cannot be read
// fails closed: the reading is `readable: false` and the status is "no owner", which can only add
// the blocker (report only, inv-43) and never sends the notice (`owner-notice.ts`).
import { OWNER_ACTIVE_WEEKS, type OwnerActivity, type OwnerStatus } from '@asf/api';
import { factoryOwners, ownerStatus, parseCodeowners } from '@asf/heartbeat';
import type { ServiceContext } from '../context.js';

const DAY_MS = 86_400_000;
/** One day more than the rule's 8 weeks, so an act exactly 8 weeks old is read. */
const ACTIVITY_LOOKBACK_MS = (OWNER_ACTIVE_WEEKS * 7 + 1) * DAY_MS;

export type OwnerDeps = Pick<ServiceContext, 'forge' | 'store' | 'config' | 'clock'>;

/** The rule's answer, and whether every fact behind it could be read. */
export interface OwnerReading {
  status: OwnerStatus;
  readable: boolean;
}

/** Unreadable facts: "no owner" (the stricter reading), never a notice. */
export const UNREADABLE_OWNER: OwnerReading = {
  status: { noOwner: true, reason: 'inactive', lastActivityAt: null },
  readable: false,
};

/** Forge IDs of the persons CODEOWNERS names for `.factory/**`; `named` false when it names nobody at all. */
export async function factoryOwnerIds(
  deps: Pick<OwnerDeps, 'forge' | 'config'>,
  codeowners: string | null,
): Promise<{ named: boolean; ids: Set<number> }> {
  const ids = new Set<number>();
  if (codeowners === null) return { named: false, ids };
  const owners = factoryOwners(parseCodeowners(codeowners));
  const named = owners.users.length + owners.teams.length + owners.emails.length > 0;
  const ownerLogin = `@${deps.config.owner.login}`.toLowerCase();
  for (const u of owners.users) if (u.toLowerCase() === ownerLogin) ids.add(deps.config.owner.id);
  const org = deps.config.controlRepo.owner.toLowerCase();
  const slugs = owners.teams
    .map((t) => t.slice(1).split('/') as [string, string])
    .filter(([o]) => o.toLowerCase() === org)
    .map(([, slug]) => slug.toLowerCase());
  if (slugs.length > 0) {
    // Any failure throws: the caller reads the whole status as unreadable (never a partial roster).
    const roster = await deps.forge.teams(deps.config.controlRepo.owner, slugs);
    for (const t of roster.teams) {
      if (!slugs.includes(t.slug.toLowerCase())) continue;
      for (const id of t.memberIds) ids.add(id);
    }
  }
  return { named, ids };
}

/** The no-owner rule now. Never throws: anything unreadable is `UNREADABLE_OWNER`. */
export async function readOwnerStatus(deps: OwnerDeps): Promise<OwnerReading> {
  try {
    const now = deps.clock.now();
    const control = deps.config.controlRepo;
    const head = await deps.forge.defaultBranch(control);
    const { named, ids } = await factoryOwnerIds(deps, await deps.forge.codeowners(control, head.sha));
    if (!named) return { status: { noOwner: true, reason: 'nobody-named', lastActivityAt: null }, readable: true };
    const acts = await deps.store.ownerActivity(new Date(now.getTime() - ACTIVITY_LOOKBACK_MS));
    // Owners and acts are matched on forge IDs, written as local tokens the rule only compares.
    const token = (id: number) => `f${id}`;
    const forgeIds = new Map<string, number | null>();
    const activity: OwnerActivity[] = [];
    for (const a of acts) {
      if (!forgeIds.has(a.person)) forgeIds.set(a.person, await deps.store.forgeIdOf(a.person));
      const id = forgeIds.get(a.person);
      if (id !== null && id !== undefined && ids.has(id)) activity.push({ ...a, person: token(id) });
    }
    if (ids.size === 0) {
      // Named, but nobody the service can resolve: no act of theirs can count.
      return { status: { noOwner: true, reason: 'inactive', lastActivityAt: null }, readable: true };
    }
    return { status: ownerStatus({ owners: [...ids].map(token), activity, now }), readable: true };
  } catch {
    return UNREADABLE_OWNER;
  }
}
