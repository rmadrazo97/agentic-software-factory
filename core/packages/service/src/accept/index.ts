// v1.x ACC, the service side of the accept page (plan-v1.x §4 "ACC"; security 5, decision 24; wave 1
// wiring). Off while `DeployConfig.accept` is absent: `wiring.ts` loads `@asf/accept-screen` (by a
// dynamic import) and binds the page only when it is set (inv-X-1, X-2). This module imports no
// optional package: it builds the page's backend from the catalogue's own handlers, in process.
//
// - `brief(key)`: the `status` item view (its app and latest brief, masked as the doors see it) and
//   the credential names a run of the app gets (`Policy.apps.<app>.credentials`, names only). It
//   reads; it changes nothing (ACC-3: a GET changes nothing).
// - `accept(input)`: the catalogue's `accept`, unchanged, on the `cli` door with `via: 'page'`: the
//   service checks the typed key, the version and hash of the draft (ACC-2), and the forge session
//   with one `GET /user` and the person's level (ACC-1), and records `brief.accepted.via: page`.
// - The identity client: `accept.oauthClient` names a `github-app` or `oauth-app` entry of the
//   credential registry (D2); its secret is read from the entry's 0600 file here, never logged.
import {
  type AcceptBriefView,
  type ActionInput,
  type ActionOutput,
  ApiError,
  type DeployConfig,
  type DeployCredential,
} from '@asf/api';
import type { ServiceContext } from '../context.js';
import { appCredentialNames, CredentialRefused, readCredentialFile } from '../credentials/index.js';

/** The page's backend (`@asf/accept-screen`'s `AcceptBackend`, the same shape). */
export interface AcceptPageBackend {
  brief(key: string): Promise<AcceptBriefView | null>;
  accept(input: ActionInput<'accept'>): Promise<ActionOutput<'accept'>>;
}

/** The backend over the service's own handlers (the invoker), in process. */
export function acceptBackendFor(ctx: Pick<ServiceContext, 'invoker' | 'factory'>): AcceptPageBackend {
  return {
    async brief(key) {
      let s: ActionOutput<'status'>;
      try {
        s = await ctx.invoker.call('status', { key }, { door: 'cli' });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'not-found') return null;
        throw e;
      }
      if (s.kind !== 'item' || s.item.key !== key) return null;
      const config = ctx.factory.current();
      const credentials = config ? appCredentialNames(config, s.item.app) : [];
      return { key, app: s.item.app, brief: s.brief, credentials };
    },
    accept(input) {
      return ctx.invoker.call('accept', input, { door: 'cli', via: 'page' });
    },
  };
}

/** The identity client as the page needs it (`@asf/accept-screen`'s `IdentityClientCredential`). */
export interface AcceptIdentityClient {
  kind: 'github-app' | 'oauth-app';
  clientId: string;
  clientSecret: string;
}

/** Why the accept page's identity client could not be read (fixed text; X-4 names `accept`). */
export class AcceptIdentityError extends Error {
  override readonly name = 'AcceptIdentityError';
}

/**
 * The registry entry `accept.oauthClient` names, with its secret read from its 0600 file; null when
 * the page is off. A missing entry, another kind or an unreadable file throws (fail closed).
 */
export async function acceptIdentityFor(
  deploy: DeployConfig | null | undefined,
  read: (file: string) => Promise<string> = readCredentialFile,
): Promise<AcceptIdentityClient | null> {
  const accept = deploy?.accept;
  if (!accept) return null;
  const entry: DeployCredential | undefined = (deploy?.credentials ?? []).find((c) => c.name === accept.oauthClient);
  if (!entry) throw new AcceptIdentityError('accept.oauthClient names no credential registry entry');
  if (entry.kind !== 'github-app' && entry.kind !== 'oauth-app') {
    throw new AcceptIdentityError('accept.oauthClient must name a github-app or oauth-app entry');
  }
  let clientSecret: string;
  try {
    clientSecret = await read(entry.file);
  } catch (e) {
    throw new AcceptIdentityError(
      `accept.oauthClient: the client secret file is not readable (${e instanceof CredentialRefused ? e.rule : 'unreadable'})`,
    );
  }
  return { kind: entry.kind, clientId: entry.clientId, clientSecret };
}
