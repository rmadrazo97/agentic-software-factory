// `factory onboard <repo> --name <app>` (v0.3 §3.4 step 1) and `factory brief <key>` (v0.3 §3.6:
// `getStepInput` with a key: the item's accepted brief).
import { type ApiClient, OnboardRepoUrlSchema, repoOfOnboardUrl } from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { renderAcceptedBrief } from '../render.js';

/**
 * The repo URL as the service takes it: `https://github.com/<owner>/<name>`. A trailing `/` or
 * `.git` (as a clone URL is often copied) is dropped; anything else must already be that form.
 */
export function onboardUrl(raw: string): string {
  const u = raw
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');
  if (!OnboardRepoUrlSchema.safeParse(u).success || !repoOfOnboardUrl(u)) {
    throw new CliError('the repo must be https://github.com/<owner>/<name>');
  }
  return u;
}

export async function onboardCommand(
  deps: CliDeps,
  client: ApiClient,
  repo: string,
  o: { name: string },
): Promise<ExitCode> {
  const url = onboardUrl(repo);
  const r = await client.onboard({ repo: url, name: o.name });
  deps.io.out(`${r.key}: the onboarding estimate for ${url} as app ${o.name} is ready (state ${r.state}).`);
  deps.io.out(`Read and accept it in your terminal: factory accept ${r.key}`);
  return EXIT.ok;
}

export async function briefCommand(
  deps: CliDeps,
  client: ApiClient,
  key: string,
  o: { json?: boolean },
): Promise<ExitCode> {
  const input = await client.getStepInput({ key });
  if (input.kind !== 'session') throw new CliError('the service answered brief with another kind of input');
  deps.io.out(o.json ? JSON.stringify(input, null, 2) : renderAcceptedBrief(input));
  return EXIT.ok;
}
