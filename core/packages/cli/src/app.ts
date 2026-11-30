// `--app` defaults to the app whose repo matches the current folder's `origin` (plan §10). The
// CLI never guesses beyond that: no match, or more than one, is an error naming the apps.
import type { ApiClient } from '@asf/api';
import type { CliDeps } from './deps.js';
import { CliError } from './errors.js';

/** `owner/name` from a GitHub remote URL (https, ssh or scp form), lowercased; null otherwise. */
export function repoFromRemote(url: string): { owner: string; name: string } | null {
  const u = url.trim();
  const m =
    /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com(?::\d+)?\/|git@github\.com:)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(
      u,
    );
  if (!m?.[1] || !m[2]) return null;
  return { owner: m[1].toLowerCase(), name: m[2].toLowerCase() };
}

export async function resolveApp(deps: CliDeps, client: ApiClient, explicit: string | undefined): Promise<string> {
  if (explicit) return explicit;
  const config = await client.config({});
  const names = config.apps.map((a) => a.name).join(', ') || 'none';
  const origin = await deps.readOrigin(deps.cwd);
  const repo = origin ? repoFromRemote(origin) : null;
  if (!repo) {
    throw new CliError(`this folder has no GitHub origin; pass --app <name> (apps: ${names})`);
  }
  const matches = config.apps.filter(
    (a) => a.repo.owner.toLowerCase() === repo.owner && a.repo.name.toLowerCase() === repo.name,
  );
  const [only] = matches;
  if (matches.length === 1 && only) return only.name;
  if (matches.length === 0) {
    throw new CliError(`no app has repo ${repo.owner}/${repo.name}; pass --app <name> (apps: ${names})`);
  }
  throw new CliError(
    `more than one app has repo ${repo.owner}/${repo.name}; pass --app <name> (${matches.map((a) => a.name).join(', ')})`,
  );
}
