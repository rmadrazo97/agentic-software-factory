// The account an install serves (plan-v0.8 §1, 3.1, §10.2; decision 47's scope; v0.8 correctness
// review 1). On a client's organisation (`deploy.organisation`) the app repos are the organisation's,
// not the configured owner's: the owner is a person, the organisation is the account. Without
// `deploy.organisation` (v0.1 to v0.7, and ring 0 on a personal account) the account is the owner's.
import type { Repo } from '@asf/api';
import type { ServiceConfig } from './context.js';

/** The linked account: its login, and its forge ID when the config knows it (the owner's own account). */
export function linkedAccount(config: Pick<ServiceConfig, 'owner' | 'deploy'>): { login: string; id: number | null } {
  const org = config.deploy?.organisation;
  if (org && org.toLowerCase() !== config.owner.login.toLowerCase()) return { login: org, id: null };
  return { login: config.owner.login, id: config.owner.id };
}

/**
 * Whether `repo` is in the linked account: its owner login matches (case-insensitive, as on the
 * forge) and, when the account's ID is known and the installation's owner ID was read, that matches
 * too. An organisation's ID is not in the config, so there the App's installation (the client's own
 * App, installed on that organisation alone, C1) and the login decide.
 */
export function inLinkedAccount(
  config: Pick<ServiceConfig, 'owner' | 'deploy'>,
  repo: Pick<Repo, 'owner'>,
  installationOwnerId?: number,
): boolean {
  const a = linkedAccount(config);
  if (repo.owner.toLowerCase() !== a.login.toLowerCase()) return false;
  return a.id === null || installationOwnerId === undefined || installationOwnerId === a.id;
}
