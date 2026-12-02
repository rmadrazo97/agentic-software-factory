// v1.x ACC (wave 1 wiring): the page's backend over the service's own handlers, and the identity
// client read from the credential registry (fail closed, naming `accept`, never echoing a value).
import { ApiError, type DeployConfig } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../context.js';
import { AcceptIdentityError, acceptBackendFor, acceptIdentityFor } from './index.js';

const entry = {
  name: 'accept-identity',
  kind: 'github-app' as const,
  clientId: 'Iv1.acceptpage01',
  file: '/secrets/accept',
  owner: 'platform',
  rotatesOn: 'on-departure',
  production: false as const,
};
const deploy = (o: Partial<DeployConfig> = {}) =>
  ({
    accept: { url: 'http://127.0.0.1:7463', oauthClient: 'accept-identity' },
    credentials: [entry],
    ...o,
  }) as unknown as DeployConfig;

describe('acceptIdentityFor', () => {
  it('off without DeployConfig.accept; else the named client and its secret from the file', async () => {
    expect(await acceptIdentityFor({} as DeployConfig, async () => 'x')).toBeNull();
    expect(await acceptIdentityFor(deploy(), async (f) => (f === entry.file ? 'the-secret' : ''))).toEqual({
      kind: 'github-app',
      clientId: 'Iv1.acceptpage01',
      clientSecret: 'the-secret',
    });
  });

  it.each([
    ['no such entry', deploy({ credentials: [] })],
    ['an entry of another kind', deploy({ credentials: [{ ...entry, kind: 'hook-secret' } as never] })],
  ])('refuses %s, naming accept', async (_n, d) => {
    await expect(acceptIdentityFor(d, async () => 'x')).rejects.toThrow(AcceptIdentityError);
    await expect(acceptIdentityFor(d, async () => 'x')).rejects.toThrow(/accept\.oauthClient/);
  });

  it('an unreadable secret file refuses, and the message holds no path or value', async () => {
    const e = await acceptIdentityFor(deploy(), async () => {
      throw new Error('/secrets/accept: nope');
    }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AcceptIdentityError);
    expect((e as Error).message).not.toContain('/secrets');
  });
});

describe('acceptBackendFor', () => {
  const view = {
    kind: 'item' as const,
    item: { key: 'GH-1', app: 'shop' },
    brief: { title: 't' },
  };
  function ctx(status: () => Promise<unknown>) {
    const calls: { name: string; input: unknown; caller: unknown }[] = [];
    const c = {
      invoker: {
        call: async (name: string, input: unknown, caller: unknown) => {
          calls.push({ name, input, caller });
          return name === 'status' ? status() : { key: 'GH-1', runId: 'r', state: 'queued' };
        },
      },
      factory: { current: () => ({ policy: { apps: { shop: { credentials: ['stripe-test', 'a-key'] } } } }) },
    } as unknown as Pick<ServiceContext, 'invoker' | 'factory'>;
    return { c, calls };
  }

  it('the brief view: the status item view, and the names (only) of the app’s credentials, sorted', async () => {
    const { c, calls } = ctx(async () => view);
    expect(await acceptBackendFor(c).brief('GH-1')).toEqual({
      key: 'GH-1',
      app: 'shop',
      brief: { title: 't' },
      credentials: ['a-key', 'stripe-test'],
    });
    expect(calls).toEqual([{ name: 'status', input: { key: 'GH-1' }, caller: { door: 'cli' } }]);
  });

  it('no item: null; accept goes to the catalogue’s accept on the cli door, marked via page', async () => {
    const { c, calls } = ctx(async () => {
      throw new ApiError('not-found', 'no such item');
    });
    expect(await acceptBackendFor(c).brief('GH-9')).toBeNull();
    const input = { key: 'GH-1', confirmKey: 'GH-1', version: 1, sha256: 'a'.repeat(64), userToken: 'ghu_x' };
    await acceptBackendFor(c).accept(input);
    expect(calls.at(-1)).toEqual({ name: 'accept', input, caller: { door: 'cli', via: 'page' } });
  });
});
