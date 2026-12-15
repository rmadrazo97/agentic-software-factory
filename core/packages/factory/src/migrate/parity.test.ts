// plan-ofs §1.4 item 2, §14.1 (WP2c): parity over the whole corpus. For every entry, the pair
// (EffectiveConfig, the full parsed service config) from the legacy inputs deep-equals the pair from
// the migrated inputs, except PARITY_IGNORED_PATHS (empty), after the two legacy-side
// normalisations. Plus ConfigView deep-equal; packFromVendored deep-equal loadPack (WP4).
//
// The OFS side needs WP2b (`fromOfs`, the copied combine/effective) and the host merge. Neither is
// merged yet, so the suite is written against the names the plan gives them and skipped:
// enabled once WP2b merges. Both modules are loaded with a computed `import()`, so this file
// type-checks and builds before they exist. What can run today runs in corpus.test.ts: the legacy
// side loads, convert reproduces the goldens, and the host split round-trips service.yaml.
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EffectiveConfig } from '@asf/api';
import { validateFactory } from '@asf/spec';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { normaliseLegacyServiceConfig, PARITY_COMMIT, PARITY_IGNORED_PATHS, parityDiff } from './parity.js';
import { controlRepoOf, corpusNames, readCorpusEntry, readDir } from './testing/corpus.js';

/**
 * The WP2b surface this suite needs, as plan-ofs names it (§5.9 `fromOfs`; §11.1 step 6
 * `FactoryApi.load`, then `mergeHost`). Adjust to the merged signatures when rebasing onto WP2b.
 */
interface Wp2bApi {
  /** A5 (§6.1): the OFS tree (files relative to `.factory/`) → `EffectiveConfig` and the code half of the service config. */
  fromOfs(input: {
    files: ReadonlyMap<string, string>;
    commit: string;
    controlRepo: { owner: string; name: string };
  }): { ok: true; config: EffectiveConfig; codeHalf: unknown } | { ok: false; problems: { rule: string }[] };
  /** §7.1a: the code half + `host.yaml` → the object `loadServiceConfig` returns today. */
  mergeHost(codeHalf: unknown, host: unknown): unknown;
}

/** The legacy service config parser (`@asf/service`), loaded only when the suite runs. */
interface LegacyServiceApi {
  /** Today's loader: it fills the default token paths and the pack cache, and expands `~`. */
  loadServiceConfig(path: string, home?: string): Promise<unknown>;
}

// Computed specifiers: no build-time dependency on modules that do not exist yet (WP2b) or that
// @asf/factory must not depend on statically (@asf/service; asked in the WP2c PR).
const FACTORY_ENTRY = ['..', 'index.js'].join('/');
const SERVICE_ENTRY = ['@asf', 'service'].join('/');
const loadWp2b = async (): Promise<Wp2bApi> => (await import(/* @vite-ignore */ FACTORY_ENTRY)) as unknown as Wp2bApi;
const loadService = async (): Promise<LegacyServiceApi> =>
  (await import(/* @vite-ignore */ SERVICE_ENTRY)) as unknown as LegacyServiceApi;

const names = corpusNames();

// enabled once WP2b merges
describe.skip('parity: legacy inputs vs migrated inputs (plan-ofs §1.4 item 2)', () => {
  it('ignores no path', () => {
    expect(PARITY_IGNORED_PATHS).toEqual([]);
  });

  describe.each(names)('corpus entry %s', (name) => {
    const e = readCorpusEntry(name);
    const controlRepo = controlRepoOf(e.meta);
    const ofsFiles = readDir(join(e.dir, 'expected-ofs', '.factory'));
    const host = parse(readFileSync(join(e.dir, 'expected-host.yaml'), 'utf8')) as unknown;
    const legacy = validateFactory(new Map([...e.legacyFiles].map(([p, t]) => [`.factory/${p}`, Buffer.from(t)])), {
      commit: PARITY_COMMIT,
      controlRepo,
    });

    it('EffectiveConfig: the legacy loader and fromOfs agree (or both refuse, with the same rules)', async () => {
      const b = (await loadWp2b()).fromOfs({ files: ofsFiles, commit: PARITY_COMMIT, controlRepo });
      if (e.meta.legacyProblems) {
        expect(b.ok).toBe(false);
        if (!b.ok) expect(b.problems.map((p) => p.rule)).toEqual(e.meta.legacyProblems);
        return;
      }
      expect(b.ok).toBe(true);
      if (b.ok) expect(parityDiff(legacy.config, b.config)).toEqual([]);
    });

    it('the full parsed service config: legacy (normalised) and code half + host.yaml agree', async () => {
      if (e.meta.legacyProblems) return;
      const wp2b = await loadWp2b();
      const b = wp2b.fromOfs({ files: ofsFiles, commit: PARITY_COMMIT, controlRepo });
      expect(b.ok).toBe(true);
      if (!b.ok) return;
      // The fake service.yaml goes to a 0600 file in a temp folder: the loader reads only such files.
      const file = join(mkdtempSync(join(tmpdir(), 'asf-parity-')), 'service.yaml');
      writeFileSync(file, stringify(e.host.service));
      chmodSync(file, 0o600);
      const a = normaliseLegacyServiceConfig(await (await loadService()).loadServiceConfig(file, '/home/fake'));
      expect(parityDiff(a, wp2b.mergeHost(b.codeHalf, host))).toEqual([]);
    });

    it.todo('ConfigView: legacy and migrated agree (buildConfigView over both applied configs)');
    it.todo('packFromVendored deep-equals loadPack and loadAddOnPack of the same pack commit (WP4)');
  });
});
