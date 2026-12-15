// Onboarding level 1 marks an app `untested: true`: requests run, but no auto-accept rule accepts
// its briefs and auto-merge never merges it. A migrated (OFS) install must keep that mark, so the
// legacy tree and the converted tree give the same Policy entry, and the service's auto-accept and
// auto-merge read it from the OFS effective config.
import type { Brief, EffectiveConfig, WorkItem } from '@asf/api';
import { convertLegacy, effectiveFromOfs, PARITY_COMMIT } from '@asf/factory';
import { autoAcceptRuleFor, reviewsOptional } from '@asf/service';
import { validateFactory } from '@asf/spec';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { loadOfsSide, readParityEntry, withPackPart } from './support/ofs-parity.js';

type Obj = Record<string, unknown>;
const APP = 'console';
const MARK = { triggers: ['request'], reviews: 'optional', untested: true };
const NOW = new Date('2026-12-15T09:00:00Z');

const e = readParityEntry('local-default');

/** The legacy policy with `APP` onboarded at level 1 on a repo with no required reviews. */
function legacyPolicy(): Obj {
  const p = parse(e.legacyFiles.get('policies/local.yaml') ?? '') as { spec: { apps: Obj } };
  p.spec.apps[APP] = { ...MARK };
  return p as unknown as Obj;
}

/** The converted OFS files with the same app marked as convert writes it. */
function ofsFiles(): Map<string, string> {
  const f = parse(e.ofsFiles.get('factory.yaml') ?? '') as { repositories: { 'x-asf': { apps: Obj } }[] };
  const repo = f.repositories.find((r) => Object.hasOwn(r['x-asf'].apps, APP));
  if (!repo) throw new Error(`${APP} is not in the corpus entry`);
  repo['x-asf'].apps[APP] = { ...(repo['x-asf'].apps[APP] as Obj), ...MARK };
  return withPackPart(new Map(e.ofsFiles).set('factory.yaml', stringify(f, { lineWidth: 0 })));
}

describe('a level-1 (untested) app survives migration to OFS', () => {
  it('convert carries untested into x-asf beside reviews: optional', () => {
    const tree = {
      factory: parse(e.legacyFiles.get('factory.yaml') ?? '') as Obj,
      policy: legacyPolicy(),
      models: parse(e.legacyFiles.get('models.yaml') ?? '') as Obj,
      files: {},
    };
    const r = convertLegacy(tree, { service: parse(e.serviceText) as Obj }, { controlRepo: e.controlRepo });
    const apps = (r.tree.factory.repositories as { 'x-asf': { apps: Obj } }[]).map((x) => x['x-asf'].apps);
    expect(apps.find((a) => Object.hasOwn(a, APP))?.[APP]).toMatchObject(MARK);
  });

  it('legacy and OFS give the same Policy entry, and the OFS config refuses auto-accept and auto-merge', () => {
    const legacyFiles = new Map(e.legacyFiles).set('policies/local.yaml', stringify(legacyPolicy()));
    const legacy = validateFactory(new Map([...legacyFiles].map(([p, t]) => [`.factory/${p}`, Buffer.from(t)])), {
      commit: PARITY_COMMIT,
      controlRepo: e.controlRepo,
    });
    const ofs = loadOfsSide(ofsFiles());
    if (!ofs.tree || !legacy.config) throw new Error('a side does not load');
    const b = effectiveFromOfs(ofs.tree, {
      commit: PARITY_COMMIT,
      controlRepo: e.controlRepo,
      packs: { pack: legacy.config.pack ?? null },
    });
    if (!b.ok) throw new Error(`refused: ${b.problems.map((p) => p.code).join(', ')}`);
    expect(b.config.policy.apps[APP]).toEqual(MARK);
    expect(b.config.policy.apps[APP]).toEqual(legacy.config.policy.apps[APP]);

    // Auto-merge: never review-optional while untested; the same repo unmarked would be.
    const config: EffectiveConfig = b.config;
    expect(reviewsOptional([config], APP)).toBe(false);
    const unmarked = structuredClone(config);
    delete unmarked.policy.apps[APP]?.untested;
    expect(reviewsOptional([unmarked], APP)).toBe(true);

    // Auto-accept: a rule for the app accepts nothing while it is untested.
    const rules = [{ app: APP, routes: ['direct' as const], requesters: ['owner' as const], expires: '2027-01-01' }];
    const decide = (c: EffectiveConfig) =>
      autoAcceptRuleFor({
        brief: {
          body: { route: 'direct', title: 't', intent: 'i', acceptance: ['a'], questions: [] },
        } as unknown as Pick<Brief, 'body'>,
        item: {
          app: APP,
          requestOrigin: 'owner',
          origin: 'person',
          eventKind: null,
          gated: false,
          raise: null,
          parentId: null,
        } as Pick<WorkItem, 'app' | 'requestOrigin' | 'origin' | 'eventKind' | 'gated' | 'raise' | 'parentId'>,
        config: { ...c, policy: { ...c.policy, autoAccept: rules } },
        now: NOW,
      });
    expect(decide(config)).toEqual({ refused: 'app-level' });
    expect(decide(unmarked)).toMatchObject({ index: 0 });
  });
});
