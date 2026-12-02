// The spec rows (refused → enforced) and the start-up check (inv-X-3, inv-X-4).
import { describe, expect, it } from 'vitest';
import { checkMultiApp, formatMapProblem, multiAppOn } from './check.js';
import { MAP_MODULE } from './contract.js';
import {
  appEnvironmentNarrow,
  appPathNarrow,
  appRootKey,
  MAP_SUBSET_ROWS,
  readersNarrow,
  type SubsetValueLike,
} from './subset.js';
import { API, exampleConfig, MOBILE, makeConfig, PLATFORM } from './testing/fixtures.js';

const factory = {
  spec: {
    apps: {
      shared: { repo: '.' },
      web: { repo: 'https://github.com/acme/platform', path: 'apps/web' },
      api: { repo: 'https://github.com/acme/api' },
    },
  },
};
const v = (value: unknown, keys: string[] = ['api'], f: SubsetValueLike['factory'] = factory): SubsetValueLike => ({
  value,
  keys,
  docPath: [],
  factory: f,
});

describe('subset rows', () => {
  it('moves exactly the three refused rows, each enforced with a narrowing', () => {
    expect(MAP_SUBSET_ROWS.map((r) => [r.path, r.class])).toEqual([
      ['factory:spec.apps.*.path', 'enforced'],
      ['factory:spec.apps.*.environment', 'enforced'],
      ['policy:spec.apps.*.readers', 'enforced'],
    ]);
  });

  it.each([
    ['apps/web', null],
    ['apps/web/', null],
    ['../web', 'refuse'],
    ['.github/web', 'refuse'],
  ])('path %j', (p, want) => {
    const got = appPathNarrow(v(p));
    expect(got === null ? null : 'refuse' in got ? 'refuse' : 'inert').toBe(want);
  });

  it.each([
    ['tools/dev/devcontainer.json', null],
    ['Dockerfile', 'refuse'],
    ['/abs/devcontainer.json', 'refuse'],
  ])('environment %j', (p, want) => {
    const got = appEnvironmentNarrow(v(p));
    expect(got === null ? null : 'refuse' in got ? 'refuse' : 'inert').toBe(want);
  });

  it.each([
    [['web'], null],
    [['*'], null],
    [[], null],
    [['*', 'web'], { refuse: 'readers lists "*" with other names' }],
    [['web', 'api'], { refuse: 'app api lists itself as a reader: a run always reads its own app', at: [1] }],
    [['ghost'], { refuse: 'reader ghost is not an app in factory.yaml', at: [0] }],
  ])('readers %j', (list, want) => {
    const got = readersNarrow(v(list));
    if (want === null) expect(got).toBeNull();
    else expect(got).toMatchObject(want);
  });

  it('cannot check names without a Factory manifest, and leaves that to guardrails', () => {
    expect(readersNarrow(v(['ghost'], ['api'], null))).toBeNull();
  });

  it('keys duplicate roots without the trailing slash', () => {
    expect(appRootKey('https://github.com/Acme/Platform.git', 'apps/web/')).toBe(
      appRootKey('https://github.com/acme/platform', 'apps/web'),
    );
    expect(appRootKey('https://github.com/acme/platform', undefined)).not.toBe(
      appRootKey('https://github.com/acme/platform', 'apps/web'),
    );
  });
});

describe('inv-X-1 and the switch: off means the three fields are absent', () => {
  it('is off on a v0.8-shaped config and on with any one field', () => {
    expect(multiAppOn(makeConfig())).toBe(false);
    expect(multiAppOn(makeConfig({ apps: { app: { repo: API, path: null, environment: null } } }))).toBe(false);
    expect(multiAppOn(makeConfig({ apps: { app: { repo: API, path: 'a' } } }))).toBe(true);
    expect(multiAppOn(makeConfig({ apps: { app: { repo: API, environment: 'devcontainer.json' } } }))).toBe(true);
    expect(multiAppOn(makeConfig({ policyApps: { app: { triggers: [], readers: [] } } }))).toBe(true);
  });

  it('finds no problem on a v0.8-shaped config or on the example', () => {
    expect(checkMultiApp(makeConfig(), { app: {} })).toEqual([]);
    const ex = exampleConfig();
    expect(checkMultiApp(ex, ex.policy.apps)).toEqual([]);
  });
});

describe('inv-X-4: on and misconfigured fails closed and names itself', () => {
  it('names every problem with the module, its code and the app', () => {
    const config = makeConfig({
      apps: {
        a: { repo: PLATFORM, path: 'apps/x' },
        b: { repo: PLATFORM, path: 'apps/x/' },
        c: { repo: API, path: '.github/c' },
        d: { repo: MOBILE, environment: 'Dockerfile' },
      },
      policyApps: {
        a: { triggers: [], readers: ['ghost'] },
        b: { triggers: [], readers: ['b'] },
        c: { triggers: [], readers: ['*'] },
        d: { triggers: [] },
      },
    });
    const local = { a: { readers: ['ghost'] }, b: { readers: ['b'] }, d: {} };
    const got = checkMultiApp(config, local);
    expect(got.map((p) => [p.app, p.code])).toEqual([
      ['a', 'duplicate-root'],
      ['a', 'unknown-reader'],
      ['b', 'duplicate-root'],
      ['b', 'unknown-reader'],
      ['c', 'bad-root'],
      ['c', 'readers-widened'],
      ['d', 'bad-environment'],
    ]);
    expect(got.every((p) => p.module === MAP_MODULE)).toBe(true);
    expect(formatMapProblem(got[0] as (typeof got)[number])).toBe('MAP: duplicate-root (app a)');
  });

  it('refuses a fan of more reader mounts than the cap', () => {
    const apps: Record<string, { repo: { owner: string; name: string } }> = { run: { repo: API } };
    const gates: Record<string, { triggers: string[]; readers?: string[] }> = { run: { triggers: [] } };
    for (let i = 0; i < 9; i++) {
      apps[`r${i}`] = { repo: { owner: 'acme', name: `r${i}` } };
      gates[`r${i}`] = { triggers: [], readers: ['run'] };
    }
    const config = makeConfig({ apps, policyApps: gates });
    expect(checkMultiApp(config, gates).map((p) => [p.app, p.code])).toEqual([['run', 'readers-over-cap']]);
  });
});

describe('inv-X-3: a pack alone cannot switch MAP on', () => {
  it('a readers grant only a pack made is refused at start-up', () => {
    const config = makeConfig({
      apps: { a: { repo: API }, b: { repo: MOBILE } },
      policyApps: { a: { triggers: [], readers: ['b'] }, b: { triggers: [] } },
    });
    expect(checkMultiApp(config, { a: {}, b: {} }).map((p) => p.code)).toEqual(['readers-widened']);
  });
});
