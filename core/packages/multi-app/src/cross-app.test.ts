// Cross-app items: the plan, the legs, MAP-3 (comments only; a person completes) and E-MAP-a.
import { findHiddenText, ITEM_TRANSITIONS, type ItemState } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { type CrossAppLeg, LEG_STATES, type LegState } from './contract.js';
import {
  checkCrossAppPlan,
  crossAppComment,
  crossAppStatus,
  legStillValid,
  legsToStart,
  nextItemState,
  releaseMarkAction,
  trackerActions,
} from './cross-app.js';
import { planMounts } from './mounts.js';
import { outsideAppHits } from './scope.js';
import { API, exampleConfig, GREEN, leg, MOBILE, PLATFORM, stubChooseTier } from './testing/fixtures.js';
import { chooseAppTier } from './tier.js';

const ctx = { config: exampleConfig(), itemApp: 'api', trigger: 'request' };

describe('the plan', () => {
  it('orders legs by phase, then repo, and fixes seq', () => {
    const got = checkCrossAppPlan(
      {
        legs: [
          { apps: ['api'], phase: 'contract' },
          { apps: ['web'], phase: 'migrate' },
          { apps: ['mobile'], phase: 'migrate' },
          { apps: ['api'], phase: 'expand' },
        ],
      },
      ctx,
    );
    expect(got).toEqual({
      ok: true,
      legs: [
        { seq: 1, phase: 'expand', apps: ['api'], repo: API },
        { seq: 2, phase: 'migrate', apps: ['mobile'], repo: MOBILE },
        { seq: 3, phase: 'migrate', apps: ['web'], repo: PLATFORM },
        { seq: 4, phase: 'contract', apps: ['api'], repo: API },
      ],
    });
  });

  it('takes two apps of one repo in one leg (one pull request per repo)', () => {
    const got = checkCrossAppPlan(
      {
        legs: [
          { apps: ['api'], phase: 'migrate' },
          { apps: ['web', 'admin'], phase: 'migrate' },
        ],
      },
      ctx,
    );
    expect(got.ok && got.legs[1]).toEqual({ seq: 2, phase: 'migrate', apps: ['admin', 'web'], repo: PLATFORM });
  });

  it.each([
    ['not an object', 'x', [{ code: 'malformed' }]],
    ['an extra field', { legs: [{ apps: ['api'], phase: 'expand', note: 'hi' }] }, [{ code: 'malformed' }]],
    ['an unknown phase', { legs: [{ apps: ['api'], phase: 'release' }] }, [{ code: 'malformed' }]],
    ['a bad app name', { legs: [{ apps: ['API'], phase: 'expand' }] }, [{ code: 'malformed' }]],
    [
      'too many legs',
      { legs: Array.from({ length: 7 }, () => ({ apps: ['api'], phase: 'migrate' })) },
      [{ code: 'malformed' }],
    ],
    ['one leg', { legs: [{ apps: ['api'], phase: 'migrate' }] }, [{ code: 'not-cross-app' }]],
    [
      'an unknown app',
      {
        legs: [
          { apps: ['api'], phase: 'migrate' },
          { apps: ['ghost'], phase: 'migrate' },
        ],
      },
      [{ code: 'unknown-app', leg: 2, app: 'ghost' }],
    ],
    [
      'apps of two repos in one leg',
      {
        legs: [
          { apps: ['api', 'web'], phase: 'migrate' },
          { apps: ['mobile'], phase: 'migrate' },
        ],
      },
      [{ code: 'split-repo-leg', leg: 1 }],
    ],
    [
      'one repo twice in a phase',
      {
        legs: [
          { apps: ['api'], phase: 'migrate' },
          { apps: ['web'], phase: 'migrate' },
          { apps: ['admin'], phase: 'migrate' },
        ],
      },
      [{ code: 'duplicate-leg', leg: 3 }],
    ],
    [
      'an app twice in a leg',
      {
        legs: [
          { apps: ['api', 'api'], phase: 'migrate' },
          { apps: ['web'], phase: 'migrate' },
        ],
      },
      [{ code: 'duplicate-app', leg: 1 }],
    ],
    [
      'a contract with no expand on its repo',
      {
        legs: [
          { apps: ['web'], phase: 'migrate' },
          { apps: ['api'], phase: 'contract' },
        ],
      },
      [{ code: 'contract-without-expand', leg: 2 }],
    ],
    [
      'no leg for the item’s app',
      {
        legs: [
          { apps: ['web'], phase: 'migrate' },
          { apps: ['mobile'], phase: 'migrate' },
        ],
      },
      [{ code: 'item-app-missing', app: 'api' }],
    ],
  ])('refuses %s', (_name, plan, problems) => {
    expect(checkCrossAppPlan(plan, ctx)).toEqual({ ok: false, problems });
  });

  it('refuses an app whose triggers do not allow the item’s trigger', () => {
    const config = exampleConfig({
      policyApps: { ...exampleConfig().policy.apps, mobile: { triggers: [] } },
    });
    expect(
      checkCrossAppPlan(
        {
          legs: [
            { apps: ['api'], phase: 'migrate' },
            { apps: ['mobile'], phase: 'migrate' },
          ],
        },
        { ...ctx, config },
      ),
    ).toEqual({ ok: false, problems: [{ code: 'trigger-not-allowed', leg: 2, app: 'mobile' }] });
  });

  it('reads the triggers copied onto the app first (onboarding levels)', () => {
    const base = exampleConfig();
    const config = { ...base, apps: { ...base.apps, mobile: { repo: MOBILE, triggers: [] } } };
    expect(
      checkCrossAppPlan(
        {
          legs: [
            { apps: ['api'], phase: 'migrate' },
            { apps: ['mobile'], phase: 'migrate' },
          ],
        },
        { ...ctx, config },
      ).ok,
    ).toBe(false);
  });

  it('re-checks a stored leg against the config of the day', () => {
    const plan = {
      legs: [
        { apps: ['api'], phase: 'expand' },
        { apps: ['web'], phase: 'migrate' },
      ],
    };
    const stored = { seq: 2, repo: PLATFORM, apps: ['web'] };
    expect(legStillValid(plan, ctx, stored)).toBe(true);
    const moved = exampleConfig({
      apps: { ...exampleConfig().apps, web: { repo: MOBILE, path: 'web' } },
    });
    expect(legStillValid(plan, { ...ctx, config: moved }, stored)).toBe(false);
    const gone = exampleConfig({ policyApps: { ...exampleConfig().policy.apps, web: { triggers: [] } } });
    expect(legStillValid(plan, { ...ctx, config: gone }, stored)).toBe(false);
    expect(legStillValid(plan, ctx, { ...stored, seq: 9 })).toBe(false);
  });
});

describe('legs over time', () => {
  const legs = (s: [LegState, LegState, LegState, LegState]): CrossAppLeg[] => [
    leg(1, 'expand', ['api'], API, s[0]),
    leg(2, 'migrate', ['mobile'], MOBILE, s[1]),
    leg(3, 'migrate', ['web'], PLATFORM, s[2]),
    leg(4, 'contract', ['api'], API, s[3]),
  ];

  it.each([
    [['planned', 'planned', 'planned', 'planned'], [1]],
    [['running', 'planned', 'planned', 'planned'], []],
    [['open', 'planned', 'planned', 'planned'], []],
    [
      ['merged', 'planned', 'planned', 'planned'],
      [2, 3],
    ],
    [['merged', 'open', 'planned', 'planned'], [3]],
    [['merged', 'merged', 'open', 'planned'], []],
    [['merged', 'merged', 'merged', 'planned'], [4]],
    [['merged', 'merged', 'merged', 'merged'], []],
    [['merged', 'closed', 'planned', 'planned'], []],
    [['merged', 'merged', 'refused', 'planned'], []],
  ] as [[LegState, LegState, LegState, LegState], number[]][])('%j starts %j', (s, want) => {
    expect(legsToStart(legs(s)).map((l) => l.seq)).toEqual(want);
  });

  it('a contract leg never starts before every migrate leg is merged: all 6^4 states', () => {
    for (const a of LEG_STATES)
      for (const b of LEG_STATES)
        for (const c of LEG_STATES)
          for (const d of LEG_STATES) {
            const started = legsToStart(legs([a, b, c, d])).map((l) => l.seq);
            if (started.includes(4)) expect([a, b, c]).toEqual(['merged', 'merged', 'merged']);
            if (started.includes(2) || started.includes(3)) expect(a).toBe('merged');
          }
  });

  it.each([
    [['planned', 'planned', 'planned', 'planned'], 'queued', []],
    [['running', 'planned', 'planned', 'planned'], 'running', []],
    [['open', 'planned', 'planned', 'planned'], 'in_review', []],
    [['merged', 'planned', 'planned', 'planned'], 'in_review', []],
    [['merged', 'running', 'open', 'planned'], 'running', []],
    [['merged', 'closed', 'merged', 'planned'], 'in_review', ['stalled']],
    [['merged', 'refused', 'open', 'planned'], 'in_review', ['leg-refused']],
    [['merged', 'merged', 'merged', 'merged'], 'merged', ['complete-me']],
  ] as [[LegState, LegState, LegState, LegState], ItemState, string[]][])('%j adds up to %s %j', (s, state, flags) => {
    expect(crossAppStatus(legs(s))).toEqual({ state, flags });
  });

  it('never fails or cancels the item, and never moves it where the store would refuse', () => {
    const items: ItemState[] = ['queued', 'running', 'in_review', 'merged', 'failed', 'cancelled'];
    for (const a of LEG_STATES)
      for (const b of LEG_STATES)
        for (const c of LEG_STATES) {
          const ls = [
            leg(1, 'expand', ['api'], API, a),
            leg(2, 'migrate', ['web'], PLATFORM, b),
            leg(3, 'contract', ['api'], API, c),
          ];
          const st = crossAppStatus(ls).state;
          expect(['failed', 'cancelled']).not.toContain(st);
          for (const cur of items) {
            const next = nextItemState(cur, ls);
            if (next !== null) expect(ITEM_TRANSITIONS[cur]).toContain(next);
          }
        }
  });
});

describe('MAP-3: comments only; a person completes the item', () => {
  it('the tracker writes are cross-app at plan and merged at the last merge: never complete', () => {
    const all: CrossAppLeg[][] = [];
    for (const a of LEG_STATES)
      for (const b of LEG_STATES)
        all.push([leg(1, 'migrate', ['api'], API, a), leg(2, 'migrate', ['web'], PLATFORM, b)]);
    for (const before of [[], ...all])
      for (const after of all) {
        for (const act of trackerActions('ASF-12', before, after)) {
          expect(['set-cross-app', 'set-merged']).toContain(act.kind);
          expect(Object.keys(act).sort()).toEqual(['key', 'kind']);
        }
      }
    expect(trackerActions('ASF-12', [], [leg(1, 'migrate', ['api'], API)])).toEqual([
      { kind: 'set-cross-app', key: 'ASF-12' },
    ]);
    expect(
      trackerActions(
        'ASF-12',
        [leg(1, 'migrate', ['api'], API, 'merged'), leg(2, 'migrate', ['web'], PLATFORM, 'open')],
        [leg(1, 'migrate', ['api'], API, 'merged'), leg(2, 'migrate', ['web'], PLATFORM, 'merged')],
      ),
    ).toEqual([{ kind: 'set-merged', key: 'ASF-12' }]);
  });

  it.each([
    [{ status: 'merged', crossApp: false }, 'complete'],
    [{ status: 'open', crossApp: false }, 'none'],
    [{ status: 'completed', crossApp: false }, 'none'],
    [{ status: 'cancelled', crossApp: false }, 'none'],
    [{ status: 'merged', crossApp: true }, 'comment'],
    [{ status: 'open', crossApp: true }, 'comment'],
    [{ status: 'completed', crossApp: true }, 'none'],
    [{ status: 'cancelled', crossApp: true }, 'none'],
  ] as const)('release step on %j → %s', (facts, want) => {
    expect(releaseMarkAction(facts)).toBe(want);
  });

  const legs4 = [
    leg(1, 'expand', ['api'], API, 'merged', 4),
    leg(2, 'migrate', ['mobile'], MOBILE, 'open', 31),
    leg(3, 'migrate', ['admin', 'web'], PLATFORM, 'running'),
    leg(4, 'contract', ['api'], API, 'planned'),
  ];

  it('links every leg in a fixed template', () => {
    expect(crossAppComment('ASF-12', legs4, 2)).toBe(
      [
        'Cross-app change ASF-12: 4 pull requests, one per repo and phase (expand, migrate, contract).',
        '',
        '1. expand: acme/api (api), acme/api#4, merged',
        '2. migrate: acme/mobile (mobile), acme/mobile#31, open (this pull request)',
        '3. migrate: acme/platform (admin, web), no pull request, in progress',
        '4. contract: acme/api (api), no pull request, not opened yet',
        '',
        'A later phase opens when every earlier pull request is merged. A person completes ASF-12.',
      ].join('\n'),
    );
  });

  it('says stalled, and complete-by-a-person, in fixed words', () => {
    const stalled = legs4.map((l) => (l.seq === 2 ? { ...l, state: 'closed' as const } : l));
    expect(crossAppComment('ASF-12', stalled, 1)).toContain(
      'ASF-12 is stalled: merged pull requests stay merged and nothing is reverted.',
    );
    const done = legs4.map((l) => ({ ...l, state: 'merged' as const, prNumber: l.seq + 40 }));
    expect(crossAppComment('ASF-12', done, 1)).toContain('Every pull request is merged. A person completes ASF-12');
  });

  it('carries no hidden text, no closing keyword before a reference, and no free text', () => {
    for (const s of LEG_STATES) {
      const body = crossAppComment(
        'GH-7',
        legs4.map((l) => ({ ...l, state: s, prNumber: l.prNumber ?? 9 })),
        1,
      );
      expect(findHiddenText(body)).toEqual([]);
      expect(body).not.toMatch(/\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\s*:?\s+[\w./-]*#\d/iu);
      expect(body).toMatch(/^[\x20-\x7e\n]+$/u);
    }
  });

  it.each([
    ['a key with text', 'ASF-12 <script>', legs4],
    ['a bad repo', 'ASF-12', [{ ...legs4[0], repo: { owner: 'a b', name: 'x' } } as CrossAppLeg]],
    ['a bad app', 'ASF-12', [{ ...legs4[0], apps: ['Web App'] } as CrossAppLeg]],
    ['no app', 'ASF-12', [{ ...legs4[0], apps: [] } as unknown as CrossAppLeg]],
    ['a bad number', 'ASF-12', [{ ...legs4[0], prNumber: -1 } as CrossAppLeg]],
  ])('throws on %s', (_n, key, ls) => {
    expect(() => crossAppComment(key, ls as CrossAppLeg[], 1)).toThrow();
  });
});

describe('E-MAP-a: one item, two repos, two pull requests, each under its own tier', () => {
  it('runs api then web, each scoped, mounted and tiered on its own', () => {
    // api's openapi.yaml is a full-review area; web has none.
    const config = exampleConfig();
    const plan = {
      legs: [
        { apps: ['web'], phase: 'migrate' },
        { apps: ['api'], phase: 'expand' },
      ],
    };
    const checked = checkCrossAppPlan(plan, { config, itemApp: 'web', trigger: 'request' });
    if (!checked.ok) throw new Error('plan refused');
    let legs: CrossAppLeg[] = checked.legs.map((l) => ({
      ...l,
      workItemId: 'w',
      state: 'planned',
      runId: null,
      prNumber: null,
    }));
    expect(trackerActions('ASF-3', [], legs)).toEqual([{ kind: 'set-cross-app', key: 'ASF-3' }]);
    expect(nextItemState('triaged', legs)).toBe('queued');

    // Leg 1, api (expand): its own repo, reading shared; writes stay under api.
    expect(legsToStart(legs).map((l) => l.seq)).toEqual([1]);
    const m1 = planMounts(config, ['api']);
    expect(m1.ok && m1.readers.map((r) => r.app)).toEqual(['shared']);
    expect(outsideAppHits(config, API, ['api'], ['openapi.yaml', 'src/v2.ts'])).toEqual([]);
    const t1 = chooseAppTier(
      {
        config,
        repo: API,
        runApps: ['api'],
        pr: { files: ['openapi.yaml', 'src/v2.ts'], additions: 30, deletions: 0 },
        checks: GREEN,
        diffTruncated: false,
      },
      stubChooseTier(),
    );
    expect(t1).toEqual({ tier: 'full-review', reasons: ['area-cap'] });
    legs = legs.map((l) => (l.seq === 1 ? { ...l, state: 'open', prNumber: 4 } : l));
    expect(nextItemState('running', legs)).toBe('in_review');
    expect(legsToStart(legs)).toEqual([]);

    // A person merges leg 1; leg 2, web (migrate), opens next.
    legs = legs.map((l) => (l.seq === 1 ? { ...l, state: 'merged' } : l));
    expect(legsToStart(legs).map((l) => l.seq)).toEqual([2]);
    const m2 = planMounts(config, ['web']);
    expect(m2.ok && m2.readers.map((r) => r.app)).toEqual(['api', 'shared']);
    expect(outsideAppHits(config, PLATFORM, ['web'], ['apps/web/src/client.ts', 'apps/admin/x.ts'])).toEqual([
      'apps/admin/x.ts',
    ]);
    const t2 = chooseAppTier(
      {
        config,
        repo: PLATFORM,
        runApps: ['web'],
        pr: { files: ['apps/web/src/client.ts'], additions: 12, deletions: 4 },
        checks: GREEN,
        diffTruncated: false,
      },
      stubChooseTier(),
    );
    expect(t2).toEqual({ tier: 'approve-merge', reasons: [] });
    legs = legs.map((l) => (l.seq === 2 ? { ...l, state: 'open', prNumber: 77 } : l));
    expect(crossAppComment('ASF-3', legs, 2)).toContain(
      '2. migrate: acme/platform (web), acme/platform#77, open (this pull request)',
    );

    // Both merged: the tracker reads Merged, the release step only comments, a person completes.
    const before = legs;
    legs = legs.map((l) => ({ ...l, state: 'merged' }));
    expect(trackerActions('ASF-3', before, legs)).toEqual([{ kind: 'set-merged', key: 'ASF-3' }]);
    expect(crossAppStatus(legs)).toEqual({ state: 'merged', flags: ['complete-me'] });
    expect(releaseMarkAction({ status: 'merged', crossApp: true })).toBe('comment');
  });
});
