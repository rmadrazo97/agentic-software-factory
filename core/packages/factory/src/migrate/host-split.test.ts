// plan-ofs WP8b: setup's host split is migrate's. For every parity corpus entry, the host half of
// the keys setup writes (`service.yaml` without the owner's `deploy:` and `run:` blocks, which
// setup never renders) is key for key, and binding for binding, the `host.yaml` migrate gives.
import { describe, expect, it } from 'vitest';
import { convertLegacy } from './convert.js';
import { hostOfServiceConfig } from './host-split.js';
import { controlRepoOf, corpusNames, readCorpusEntry } from './testing/corpus.js';

describe('plan-ofs WP8b: hostOfServiceConfig', () => {
  it.each(corpusNames())('%s: setup’s keys split exactly as migrate splits them', (name) => {
    const e = readCorpusEntry(name);
    const migrated = convertLegacy(e.tree, e.host, { controlRepo: controlRepoOf(e.meta) }).host;
    const { deploy: _d, run: _r, ...setupOwned } = e.host.service as Record<string, unknown>;
    const mine = hostOfServiceConfig(setupOwned);
    const { secrets, ...keys } = mine;
    expect(Object.keys(keys).length).toBeGreaterThan(0);
    for (const [k, v] of Object.entries(keys)) expect(v, k).toEqual(migrated[k]);
    const theirs = (migrated.secrets ?? {}) as Record<string, unknown>;
    for (const [n, b] of Object.entries((secrets ?? {}) as Record<string, unknown>)) expect(b, n).toEqual(theirs[n]);
  });

  it('keys that move into code are not in it', () => {
    const host = hostOfServiceConfig({
      controlRepo: 'o/r',
      owner: { login: 'o', id: 1 },
      dailyRunCap: 5,
      extraUsageOffConfirmedAt: '2026-12-01',
      run: { maxLiveSteps: 2 },
      apiTokenPath: '/a',
    });
    expect(Object.keys(host)).toEqual(['controlRepo', 'owner', 'secrets']);
    expect(host.secrets).toEqual({ ASF_DOOR_CLI_TOKEN: { file: '/a', use: 'door-cli' } });
  });
});
