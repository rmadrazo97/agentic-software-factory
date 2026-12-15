// plan-ofs §1.4 item 2, §14.1 (WP2c): parity over the whole corpus. For every entry the pair
// (EffectiveConfig, the full parsed service config) from the legacy inputs deep-equals the pair from
// the migrated inputs, after `normaliseForParity` on both sides (secret file paths are compared as
// paths) and `PARITY_IGNORED_PATHS` (each line of which names the owner question that would remove
// it). An entry the legacy loader refuses is refused on the OFS side too: by the tree load
// (`effectiveFromOfs`) or by the pin check of the `factory install` that follows (WP5 `checkPins`).
//
// Both sides load at the fake commit. The OFS side's locked packs are the legacy side's (the tree is
// not installed here, so there is no lock v2 to read them from), and its workers are stand-ins (see
// `support/ofs-parity.ts`).
import {
  applyParityIgnores,
  checkPins,
  codeSettingsFromOfs,
  effectiveFromOfs,
  normaliseForParity,
  PARITY_COMMIT,
  PARITY_IGNORED_PATHS,
  packsAllowOf,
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
const PENDING_PROFILE_ERRORS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'cloud-e2b-seat': {
    'unsupported-in-profile factory.yaml x-asf.deployment.pages.ours.file':
      'Q2: a page token file path stays in code (no page use in §7.3, no host key in WP6a); the profile refuses it, rightly',
    'unsupported-in-profile factory.yaml x-asf.deployment.pages.client.file':
      'Q2: a page token file path stays in code (no page use in §7.3, no host key in WP6a); the profile refuses it, rightly',
    'unsupported-in-profile factory.yaml x-asf.deployment.accept.listen.host':
      'Q2: accept.listen is a listener address (host, like hooks.listen), but WP6a has no host accept key',
    'unsupported-in-profile factory.yaml x-asf.deployment.accept.listen.port':
      'Q2: accept.listen is a listener address (host, like hooks.listen), but WP6a has no host accept key',
  },
};

/**
 * The OFS name of a legacy rule that `factory install` checks (WP5 `checkPins`, §8.4 steps 1–2)
 * rather than the tree load: the legacy resolver refused an unallowed pack URL at load.
 */
const INSTALL_CODE_OF_LEGACY: Readonly<Record<string, string>> = {
  'lock-pack-not-allowed': 'resolve.pack-not-allowed',
};

/** The pins `factory install` checks before any fetch: `x-asf.packs` and the effective `packs.allow`. */
function pinProblems(factory: Obj): string[] {
  const xa = (factory['x-asf'] ?? {}) as Obj;
  const packs = (xa.packs ?? {}) as Record<string, Obj>;
  const pins = Object.entries(packs).map(([alias, p]) => ({
    alias,
    git: String(p.git ?? ''),
    ref: String(p.ref ?? ''),
    ...(typeof p.path === 'string' ? { path: p.path } : {}),
  }));
  const policy = (xa.policy ?? {}) as { packs?: { allow?: string[] } };
  return checkPins(pins, packsAllowOf(policy.packs?.allow)).map((d) => INSTALL_CODE_OF_LEGACY[d.code] ?? d.code);
}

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
    expect(ofs.errors.filter((d) => !Object.hasOwn(PENDING_PROFILE_ERRORS[name] ?? {}, d))).toEqual([]);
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
    // The migrated tree's next step is `factory install`, whose pin check makes the pack refusals.
    const install = pinProblems(parse(ofsFiles.get('factory.yaml') ?? '') as Obj);
    if (e.meta.legacyProblems) {
      // WP2b's guardrail codes are the legacy rule names; install's are mapped above.
      expect([...(b.ok ? [] : b.problems.map((p) => p.code)), ...install]).toEqual(e.meta.legacyProblems);
      return;
    }
    expect(install).toEqual([]);
    if (!b.ok) throw new Error(`refused: ${b.problems.map((p) => `${p.code} ${p.file}`).join(', ')}`);
    expect(
      parityDiff(applyParityIgnores({ effective: a }, name), applyParityIgnores({ effective: b.config }, name)),
    ).toEqual([]);
  });

  it('the full parsed service config: legacy and code half + host.yaml are equal (secret file paths included)', async () => {
    if (!ofs.tree) throw new Error('the migrated tree does not load');
    // Every entry, refused trees too: the code half is read without A4 (`codeSettingsFromOfs`).
    const settings = codeSettingsFromOfs(ofs.tree);
    const a = normaliseForParity(await loadServiceConfig(privateFile(e.serviceText), FAKE_HOME));
    const factory = parse(ofsFiles.get('factory.yaml') ?? '') as Obj;
    const { service } = mergeForParity(settings, factory, e.hostRaw);
    const merged = normaliseForParity(await loadServiceConfig(privateFile(stringify(service)), FAKE_HOME));
    expect(parityDiff(applyParityIgnores({ service: a }, name), applyParityIgnores({ service: merged }, name))).toEqual(
      [],
    );
  });
});

describe('parity: the service-config half catches a swapped binding', () => {
  it.each([
    [
      'local-default',
      'ASF_DOOR_CLI_TOKEN',
      'ASF_DOOR_SLACK_TOKEN',
      ['service.apiTokenPath', 'service.slackApiTokenPath'],
    ],
    [
      'e2e-x1-anthropic-api',
      'ANTHROPIC_API_KEY',
      'GITHUB_APP_PRIVATE_KEY',
      ['service.deploy.modelKey.file', 'service.githubApp.privateKeyPath'],
    ],
  ])('%s: %s and %s with their files swapped differ from legacy', async (name, x, y, paths) => {
    const e = readParityEntry(name);
    const ofs = loadOfsSide(withPackPart(e.ofsFiles));
    if (!ofs.tree) throw new Error('the migrated tree does not load');
    const host = structuredClone(e.hostRaw) as { secrets: Record<string, { file: string }> };
    const [fx, fy] = [host.secrets[x]?.file, host.secrets[y]?.file];
    if (!fx || !fy) throw new Error(`${name} has no ${x} or ${y} file binding`);
    host.secrets[x] = { ...host.secrets[x], file: fy };
    host.secrets[y] = { ...host.secrets[y], file: fx };
    const factory = parse(withPackPart(e.ofsFiles).get('factory.yaml') ?? '') as Obj;
    const { service } = mergeForParity(codeSettingsFromOfs(ofs.tree), factory, host);
    const a = normaliseForParity(await loadServiceConfig(privateFile(e.serviceText), FAKE_HOME));
    const merged = normaliseForParity(await loadServiceConfig(privateFile(stringify(service)), FAKE_HOME));
    const diff = parityDiff(applyParityIgnores({ service: a }, name), applyParityIgnores({ service: merged }, name));
    expect(diff.sort()).toEqual([...paths].sort());
  });
});

describe('parity: the set-aside differences', () => {
  it('every PARITY_IGNORED_PATHS line and pending profile row names an owner question', () => {
    for (const ig of PARITY_IGNORED_PATHS) expect(ig.question).toMatch(/^Q\d+: /);
    for (const rows of Object.values(PENDING_PROFILE_ERRORS))
      for (const q of Object.values(rows)) expect(q).toMatch(/^Q\d+: /);
  });
});
