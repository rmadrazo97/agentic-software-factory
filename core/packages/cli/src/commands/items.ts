// `factory onboard <repo> --name <app> [--color <c>] [--related <app>,...]` (v0.3 §3.4 step 1) and `factory brief <key>` (v0.3 §3.6:
// `getStepInput` with a key: the item's accepted brief).
import {
  type ApiClient,
  ApiError,
  type AppColor,
  acceptCommand,
  OnboardRepoUrlSchema,
  repoOfOnboardUrl,
} from '@asf/api';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { renderAcceptedBrief, renderBrief } from '../render.js';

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
  o: { name: string; color?: AppColor; related?: string[] },
): Promise<ExitCode> {
  const url = onboardUrl(repo);
  const r = await client.onboard({
    repo: url,
    name: o.name,
    ...(o.color !== undefined ? { display: { color: o.color } } : {}),
    ...(o.related?.length ? { related: o.related } : {}),
  });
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
  let input: Awaited<ReturnType<ApiClient['getStepInput']>>;
  try {
    input = await client.getStepInput({ key });
  } catch (e) {
    // AU-9 (issue #7): an item whose brief is still a draft (a fresh onboarding estimate, a new
    // request) shows it read-only, marked as a draft; accepting stays `factory accept <key>`.
    if (await printDraft(deps, client, key, o, e)) return EXIT.ok;
    throw e;
  }
  if (input.kind !== 'session') throw new CliError('the service answered brief with another kind of input');
  deps.io.out(o.json ? JSON.stringify(input, null, 2) : renderAcceptedBrief(input));
  return EXIT.ok;
}

/** AU-9 (issue #7): prints the item's draft brief after a not-found; false when there is none. */
async function printDraft(
  deps: CliDeps,
  client: ApiClient,
  key: string,
  o: { json?: boolean },
  e: unknown,
): Promise<boolean> {
  if (!(e instanceof ApiError) || (e.code !== 'not-found' && e.code !== 'conflict')) return false;
  let b: Extract<Awaited<ReturnType<ApiClient['status']>>, { kind: 'item' }>['brief'];
  try {
    const s = await client.status({ key });
    b = s.kind === 'item' ? s.brief : null;
  } catch {
    return false;
  }
  if (b?.status !== 'draft') return false;
  if (o.json) {
    deps.io.out(JSON.stringify({ kind: 'draft', key, brief: b }, null, 2));
    return true;
  }
  deps.io.out(`DRAFT, not accepted: read only. Accept it in your own terminal: ${acceptCommand(key)}`);
  deps.io.out('');
  deps.io.out(renderBrief(key, b));
  return true;
}
