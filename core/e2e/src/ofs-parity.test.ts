// plan-ofs §1.4 item 2, §14.1 (WP2c): parity over the whole corpus. For every entry the pair
// (EffectiveConfig, the full parsed service config) from the legacy inputs deep-equals the pair from
// the migrated inputs, after the two legacy-side normalisations and `PARITY_IGNORED_PATHS` (each
// line of which names the owner question that would remove it). An entry the legacy loader refuses
// is refused on the OFS side too.
//
// Both sides load at the fake commit. The OFS side's locked packs are the legacy side's (lock v2
// and `packFromVendored` are WP4/WP5), and its workers are stand-ins (see `support/ofs-parity.ts`).
import {
  applyParityIgnores,
  effectiveFromOfs,
  normaliseLegacyServiceConfig,
  PARITY_COMMIT,
  PARITY_IGNORED_PATHS,
  parityDiff,
} from '@asf/factory';
import { loadServiceConfig } from '@asf/service';
import { validateFactory } from '@asf/spec';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import {
  corpusNames,
  FAKE_HOME,
  loadOfsSide,
  mergeForParity,
  privateFile,
  readParityEntry,
  withPackPart,
} from './support/ofs-parity.js';

type Obj = Record<string, unknown>;

/**
 * A1–A3 errors the migrated tree still gets where the legacy tree is accepted: the profile table
 * (WP2a) refuses a key the host split (WP6a) puts in code. Each names its owner question; the
 * entry's EffectiveConfig is still compared (A4 and A5 run on the tree as loaded).
 */
const PENDING_PROFILE_ERRORS: Readonly<Record<string, string>> = {
  'unsupported-in-profile factory.yaml x-asf.deployment.environment':
    'Q5: WP6a moves environment to x-asf.deployment.environment; the profile table has no row for it',
  'unsupported-in-profile factory.yaml x-asf.deployment.spikeS3':
    'Q5: WP6a moves spikeS3.settingsMayLoadMidRun to x-asf.deployment.spikeS3; the profile table has no row for it',
  'unsupported-in-profile factory.yaml x-asf.deployment.credentials[].secret':
    'Q5: row 18 and WP6a checks name credentials[].secret; the profile table and deployment schema still have file',
  'unsupported-in-profile factory.yaml x-asf.deployment.pages.ours.file':
    'Q5: pages keep their token file in code (no page use in §7.3); the profile table refuses pages.*.file',
  'unsupported-in-profile factory.yaml x-asf.deployment.pages.client.file':
    'Q5: pages keep their token file in code (no page use in §7.3); the profile table refuses pages.*.file',
  'unsupported-in-profile factory.yaml x-asf.deployment.accept.listen.host':
    'Q5: WP6a has no host accept key, so accept.listen stays in code; the profile table refuses it',
  'unsupported-in-profile factory.yaml x-asf.deployment.accept.listen.port':
    'Q5: WP6a has no host accept key, so accept.listen stays in code; the profile table refuses it',
};

/**
 * Legacy refusals the OFS side cannot make yet, by corpus entry, each naming what would add it.
 * The entry's EffectiveConfig comparison expects the OFS side to accept until then.
 */
const PENDING_REFUSALS: Readonly<Record<string, string>> = {
  'e2e-ah-pack-url':
    'WP5: resolve.pack-not-allowed checks a pinned pack against packs.allow at pack resolution, which lock v2 brings',
};

describe.each(corpusNames())('parity: corpus entry %s', (name) => {
  const e = readParityEntry(name);
  const legacy = validateFactory(new Map([...e.legacyFiles].map(([p, t]) => [`.factory/${p}`, Buffer.from(t)])), {
    commit: PARITY_COMMIT,
    controlRepo: e.controlRepo,
  });
  const ofsFiles = withPackPart(e.ofsFiles);
  const ofs = loadOfsSide(ofsFiles);

  it('the legacy loader accepts the tree, or refuses it with the recorded rules', () => {
    expect(legacy.problems.map((p) => p.rule)).toEqual(e.meta.legacyProblems ?? []);
  });

  it('the migrated tree loads (O1–O5, A1–A3) with no error but the pending profile rows', () => {
    expect(ofs.tree).not.toBeNull();
    expect(ofs.errors.filter((d) => !Object.hasOwn(PENDING_PROFILE_ERRORS, d))).toEqual([]);
  });

  it('EffectiveConfig: legacy and migrated are equal, or both refuse', () => {
    if (!ofs.tree) throw new Error('the migrated tree does not load');
    const a = legacy.config;
    const packs = a
      ? {
          pack: a.pack ?? null,
          ...(a.addOnPacks?.security ? { security: a.addOnPacks.security } : {}),
          ...(a.addOnPacks?.['new-product'] ? { newProduct: a.addOnPacks['new-product'] } : {}),
          ...(a.addOnPacks?.visual ? { visual: a.addOnPacks.visual } : {}),
          ...(a.lane.agentTools ? { agentTools: a.lane.agentTools } : {}),
        }
      : { pack: null };
    const b = effectiveFromOfs(ofs.tree, { commit: PARITY_COMMIT, controlRepo: e.controlRepo, packs });
    if (e.meta.legacyProblems) {
      expect(b.ok).toBe(Object.hasOwn(PENDING_REFUSALS, name));
      // WP2b's guardrail codes are the legacy rule names.
      if (!b.ok) expect(b.problems.map((p) => p.code)).toEqual(e.meta.legacyProblems);
      return;
    }
    if (!b.ok) throw new Error(`refused: ${b.problems.map((p) => `${p.code} ${p.file}`).join(', ')}`);
    expect(
      parityDiff(applyParityIgnores({ effective: a }, name), applyParityIgnores({ effective: b.config }, name)),
    ).toEqual([]);
  });

  it('the full parsed service config: legacy (normalised) and code half + host.yaml are equal', async () => {
    if (e.meta.legacyProblems) return;
    if (!ofs.tree) throw new Error('the migrated tree does not load');
    const b = effectiveFromOfs(ofs.tree, { commit: PARITY_COMMIT, controlRepo: e.controlRepo, packs: { pack: null } });
    if (!b.ok) throw new Error(`refused: ${b.problems.map((p) => `${p.code} ${p.file}`).join(', ')}`);
    const a = normaliseLegacyServiceConfig(await loadServiceConfig(privateFile(e.serviceText), FAKE_HOME));
    const factory = parse(ofsFiles.get('factory.yaml') ?? '') as Obj;
    const { service } = mergeForParity(b.settings, factory, e.hostRaw);
    const merged = normaliseLegacyServiceConfig(await loadServiceConfig(privateFile(stringify(service)), FAKE_HOME));
    expect(parityDiff(applyParityIgnores({ service: a }, name), applyParityIgnores({ service: merged }, name))).toEqual(
      [],
    );
  });
});

describe('parity: the set-aside differences', () => {
  it('every PARITY_IGNORED_PATHS line and pending profile row names an owner question', () => {
    for (const ig of PARITY_IGNORED_PATHS) expect(ig.question).toMatch(/^Q\d+: /);
    for (const q of Object.values(PENDING_PROFILE_ERRORS)) expect(q).toMatch(/^Q\d+: /);
    for (const q of Object.values(PENDING_REFUSALS)) expect(q).toMatch(/^WP\d+: /);
  });
});
