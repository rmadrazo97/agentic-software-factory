// MAP-1 (who reads what) and MAP-2 (a pack cannot widen readers).
import { describe, expect, it } from 'vitest';
import { combineReadersFloor, intersectReaders, readableApps, readersWidening } from './readers.js';
import { API, exampleConfig, MOBILE, makeConfig, PLATFORM } from './testing/fixtures.js';

describe('MAP-1: a run reads its own app and the apps that list it; default none', () => {
  const config = exampleConfig();
  it.each([
    [['web'], ['api', 'shared']],
    [['mobile'], ['api', 'shared']],
    [['admin'], ['shared']],
    [['api'], ['shared']],
    [['shared'], []],
    [
      ['web', 'admin'],
      ['api', 'shared'],
    ],
  ])('run on %j reads %j', (run, want) => {
    expect(readableApps(config, run)).toEqual({ ok: true, apps: want });
  });

  it('reads nothing by default: no readers anywhere', () => {
    const plain = makeConfig({
      apps: { a: { repo: API }, b: { repo: MOBILE } },
      policyApps: { a: { triggers: ['request'] }, b: { triggers: ['request'] } },
    });
    expect(readableApps(plain, ['a'])).toEqual({ ok: true, apps: [] });
  });

  it('an app with no Policy.apps entry is read by nobody', () => {
    const c = makeConfig({
      apps: { a: { repo: API }, b: { repo: MOBILE } },
      policyApps: { a: { triggers: ['request'], readers: ['b'] } },
    });
    expect(readableApps(c, ['a'])).toEqual({ ok: true, apps: [] });
    expect(readableApps(c, ['b'])).toEqual({ ok: true, apps: ['a'] });
  });

  it('an empty readers list grants nothing', () => {
    const c = makeConfig({
      apps: { a: { repo: API }, b: { repo: MOBILE } },
      policyApps: { a: { triggers: [], readers: [] }, b: { triggers: [] } },
    });
    expect(readableApps(c, ['b'])).toEqual({ ok: true, apps: [] });
  });

  it('refuses an unknown run app or none at all, and reads nothing then', () => {
    expect(readableApps(config, ['nope'])).toEqual({ ok: false, unknown: ['nope'] });
    expect(readableApps(config, [])).toEqual({ ok: false, unknown: [] });
    // `__proto__` and friends are not apps.
    expect(readableApps(config, ['constructor'])).toEqual({ ok: false, unknown: ['constructor'] });
  });

  it('never lists the run app itself, even under "*"', () => {
    expect(readableApps(config, ['shared'])).toEqual({ ok: true, apps: [] });
  });

  it('holds for every pair over a random grant table', () => {
    const names = ['a', 'b', 'c', 'd', 'e'];
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let n = 0; n < 300; n++) {
      const policyApps: Record<string, { triggers: string[]; readers?: string[] }> = {};
      for (const x of names) {
        const r = rnd();
        if (r < 0.2) continue; // no entry
        if (r < 0.4) policyApps[x] = { triggers: [] };
        else if (r < 0.5) policyApps[x] = { triggers: [], readers: ['*'] };
        else policyApps[x] = { triggers: [], readers: names.filter((y) => y !== x && rnd() < 0.4) };
      }
      const c = makeConfig({
        apps: Object.fromEntries(names.map((x) => [x, { repo: { owner: 'o', name: x } }])),
        policyApps,
      });
      for (const run of names) {
        const got = readableApps(c, [run]);
        if (!got.ok) throw new Error('unexpected');
        for (const other of names) {
          const readers = policyApps[other]?.readers;
          const want = other !== run && readers !== undefined && (readers.includes('*') || readers.includes(run));
          expect(got.apps.includes(other)).toBe(want);
        }
      }
    }
  });

  it('the same answer whatever repos hold the apps', () => {
    const c = exampleConfig({
      apps: {
        shared: { repo: PLATFORM },
        web: { repo: PLATFORM, path: 'apps/web' },
        admin: { repo: PLATFORM, path: 'apps/admin' },
        api: { repo: PLATFORM, path: 'services/api' },
        mobile: { repo: MOBILE },
      },
    });
    expect(readableApps(c, ['admin'])).toEqual({ ok: true, apps: ['shared'] });
  });
});

describe('MAP-2: a pack cannot widen readers', () => {
  it.each([
    // local, pack, combined
    [undefined, undefined, undefined],
    [undefined, ['*'], undefined],
    [undefined, ['web'], undefined],
    [[], ['web'], []],
    [['web'], ['*'], ['web']],
    [['web'], ['web', 'mobile'], ['web']],
    [['web', 'mobile'], ['mobile'], ['mobile']],
    [['*'], ['web'], ['web']],
    [['*'], ['*'], ['*']],
    [['web'], undefined, ['web']],
    [['web'], [], []],
  ])('local %j, pack %j → %j', (local, pack, want) => {
    expect(combineReadersFloor(local, pack)).toEqual(want);
  });

  it('intersects "*" as everything, unset as no constraint', () => {
    expect(intersectReaders(['*'], ['a', 'a'])).toEqual(['a']);
    expect(intersectReaders(undefined, ['a'])).toEqual(['a']);
    expect(intersectReaders(['a', 'b'], ['b', 'c'])).toEqual(['b']);
  });

  it('flags every grant beyond the local policies', () => {
    expect(
      readersWidening(
        { api: { readers: ['web'] }, shared: { readers: ['*'] }, mobile: {} },
        {
          api: { readers: ['web', 'mobile'] },
          shared: { readers: ['*'] },
          mobile: { readers: ['web'] },
          ghost: { readers: ['*'] },
        },
      ),
    ).toEqual([
      { app: 'api', reader: 'mobile' },
      { app: 'ghost', reader: '*' },
      { app: 'mobile', reader: 'web' },
    ]);
    expect(readersWidening({ api: { readers: ['web'] } }, { api: { readers: ['*'] } })).toEqual([
      { app: 'api', reader: '*' },
    ]);
  });

  it('the floor never widens: random local and pack lists', () => {
    const pool = ['*', 'a', 'b', 'c'];
    let seed = 11;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const pick = (): string[] | undefined => (rnd() < 0.25 ? undefined : pool.filter(() => rnd() < 0.4));
    for (let n = 0; n < 2000; n++) {
      const local = pick();
      let combined = local;
      for (let k = 0; k < 3; k++) combined = combineReadersFloor(combined, pick());
      const localGate = local === undefined ? {} : { readers: local };
      const out = combined === undefined ? {} : { readers: combined };
      expect(readersWidening({ x: localGate }, { x: out })).toEqual([]);
    }
  });
});
