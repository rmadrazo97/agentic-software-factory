// The ports `people/**` takes, narrowed to what it calls: `Forge.teams` and `Forge.permission` (seams) and the
// store's three person-ID queries (`LaunchStore`, V8-0; built by V8-1).
import type { StoreQueries } from '@asf/api';
import type { Forge } from '@asf/seams';

/** `Forge.teams(org, only)`: the linked organisation's members and the named teams, one snapshot. */
export type ForgeTeams = Pick<Forge, 'teams'>;

/** What `createPeople` reads: `teams`, and `permission` (decision 60's writers) where the forge has it. */
export type ForgePeople = ForgeTeams & Partial<Pick<Forge, 'permission'>>;

/** `store.personId`, `forgeIdOf`, `forgetPerson`: the only link between a forge ID and an opaque ID. */
export type PersonStore = Pick<StoreQueries, 'personId' | 'forgeIdOf' | 'forgetPerson'>;
