// AU-16 (plan-autonomy §3 "Autopilot", §4.4, §4.5, §4.7): the shared, pure decisions. The floor per
// sensitive class (by path and by word), never lowered, unclassified is unknown; the triage schema
// extension and split; a rule's `kinds` and `maxRisk` (absent = AU-1); the one-tap `/approve`
// (who counts, stale heads); the preset's expansion (snapshot, explicit wins, off unchanged).
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type AutoAcceptInput, type AutoAcceptRule, matchAutoAcceptRule } from './auto-accept.js';
import {
  type ApprovalComment,
  type AutopilotFactoryFacts,
  BRIEF_KINDS,
  classificationOn,
  effectiveRisk,
  expandAutopilot,
  mergeApprovalOf,
  RISK_LEVELS,
  riskFloor,
  riskLine,
  riskWithin,
  SENSITIVE_CLASSES,
  splitClassification,
  withClassification,
} from './autopilot.js';
import { briefSha256, canonicalJson, servedBriefBody, UNSERVED_BRIEF_FIELDS } from './canonical.js';
import {
  type BriefBody,
  BriefBodySchema,
  ClassifiedDraftSchema,
  DraftBriefSchema,
  StoredBriefBodySchema,
} from './steps.js';

const plain = {
  title: 'Fix the footer typo',
  intent: 'The footer says "Copyrite".',
  acceptance: ['It says Copyright'],
};

describe('AU-16 floor: each sensitive class raises the risk to high, by path and by word', () => {
  const byPath: Record<string, string> = {
    auth: 'src/auth/session.ts',
    payments: 'app/billing/invoice.py',
    data: 'db/migrations/0042_drop_users.sql',
    secrets: 'config/secrets.yaml',
    infra: 'deploy/prod.tf',
  };
  const byWord: Record<string, string> = {
    auth: 'Change the login form',
    payments: 'Add a refund button to checkout',
    data: 'Drop table sessions after the backfill',
    secrets: 'Rotate the API key',
    infra: 'Change the Terraform module',
  };
  for (const cls of SENSITIVE_CLASSES.filter((c) => c !== 'area')) {
    it(`${cls}: by a changed path`, () => {
      const f = riskFloor({ kind: 'bugfix', text: ['tidy'], paths: [byPath[cls] as string] });
      expect(f.floor).toBe('high');
      expect(f.classes).toContain(cls);
    });
    it(`${cls}: by the brief's words`, () => {
      const f = riskFloor({ kind: 'maintenance', text: [byWord[cls] as string] });
      expect(f.floor).toBe('high');
      expect(f.classes).toContain(cls);
    });
  }

  it('area: the policy’s areas capped at full-review, by path or by the area’s literal head', () => {
    const areas = [
      { apps: null, paths: ['src/ledger/**'], maxTier: 'full-review' },
      { apps: null, paths: ['docs/**'], maxTier: 'approve-merge' },
    ];
    expect(riskFloor({ kind: 'bugfix', text: ['tidy'], paths: ['src/ledger/a.ts'], areas }).classes).toEqual(['area']);
    expect(riskFloor({ kind: 'bugfix', text: ['touch src/ledger totals'], areas }).floor).toBe('high');
    expect(riskFloor({ kind: 'bugfix', text: ['tidy'], paths: ['docs/a.md'], areas }).floor).toBe('low');
    // An area for another app does not count.
    const other = [{ apps: ['other'], paths: ['src/ledger/**'], maxTier: 'full-review' }];
    expect(
      riskFloor({ kind: 'bugfix', text: ['tidy'], paths: ['src/ledger/a.ts'], areas: other, app: 'mine' }).floor,
    ).toBe('low');
  });

  it('a feature is at least medium; nothing sensitive and not a feature stays low', () => {
    expect(riskFloor({ kind: 'feature', text: ['Add a dark mode toggle'] })).toEqual({
      floor: 'medium',
      classes: [],
      byKind: true,
    });
    expect(riskFloor({ kind: 'small-feature', text: ['Add a dark mode toggle'] }).floor).toBe('low');
    expect(riskFloor({ kind: 'bugfix', text: [plain.title, plain.intent], paths: ['src/footer.tsx'] }).floor).toBe(
      'low',
    );
  });
});

describe('AU-16 effective risk: max(model, floor), never lowered, unclassified unknown', () => {
  it('the floor raises the model’s risk', () => {
    const r = effectiveRisk({ ...plain, title: 'Fix the login redirect', kind: 'bugfix', risk: 'low' });
    expect(r).toMatchObject({ model: 'low', floor: 'high', risk: 'high', classes: ['auth'] });
    expect(riskLine(r)).toBe('bugfix, risk high (triage said low; sensitive: auth)');
  });

  it('the floor never lowers: a model high stays high on a harmless change', () => {
    for (const model of RISK_LEVELS) {
      for (const kind of BRIEF_KINDS) {
        const r = effectiveRisk({ ...plain, kind, risk: model }, { paths: ['src/footer.tsx'] });
        expect(RISK_LEVELS.indexOf(r.risk as (typeof RISK_LEVELS)[number])).toBeGreaterThanOrEqual(
          RISK_LEVELS.indexOf(model),
        );
      }
    }
    expect(effectiveRisk({ ...plain, kind: 'maintenance', risk: 'high' }).risk).toBe('high');
  });

  it('a feature the model calls low is medium', () => {
    const r = effectiveRisk({ ...plain, kind: 'feature', risk: 'low' });
    expect(r.risk).toBe('medium');
    expect(riskLine(r)).toBe('feature, risk medium (triage said low; a feature is at least medium)');
  });

  it('unclassified: risk null, never within any limit (fail closed)', () => {
    const r = effectiveRisk(plain);
    expect(r.risk).toBeNull();
    for (const l of RISK_LEVELS) expect(riskWithin(r.risk, l)).toBe(false);
    expect(riskLine(r)).toBe('risk: unclassified (waits for a person)');
  });
});

describe('AU-16 triage schema: offered only while on (X-1 off)', () => {
  const base = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] };

  it('withClassification adds two required enums and keeps the rest', () => {
    const s = withClassification(base);
    expect(s.required).toEqual(['title', 'kind', 'risk']);
    expect(Object.keys(s.properties as object)).toEqual(['title', 'kind', 'risk']);
    expect(base.required).toEqual(['title']);
  });

  it('classificationOn: off by default, on for the preset, a rule filter or a merge limit', () => {
    expect(classificationOn({})).toBe(false);
    expect(classificationOn({ autopilot: false })).toBe(false);
    expect(classificationOn({ autoAccept: [{}] })).toBe(false);
    expect(classificationOn({ autopilot: true })).toBe(true);
    expect(classificationOn({ autoMergeMaxRisk: 'low' })).toBe(true);
    expect(classificationOn({ autoAccept: [{ maxRisk: 'low' }] })).toBe(true);
    expect(classificationOn({ autoAccept: [{ kinds: ['bugfix'] }] })).toBe(true);
  });

  it('splitClassification: not offered leaves the output untouched; offered splits both fields', () => {
    const out = { title: 't', kind: 'bugfix', risk: 'low' };
    expect(splitClassification(out, false)).toEqual({ rest: out, classification: null });
    expect(splitClassification(out, true)).toEqual({
      rest: { title: 't' },
      classification: { kind: 'bugfix', risk: 'low' },
    });
    expect(splitClassification({ title: 't', kind: 'chore', risk: 'low' }, true).classification).toBeNull();
    expect(splitClassification({ title: 't', risk: 'low' }, true)).toEqual({
      rest: { title: 't' },
      classification: null,
    });
  });

  it('the strict draft schema still refuses `kind` (off); the classified one takes both or neither', () => {
    const draft = { route: 'direct', title: 't', intent: 'i', acceptance: ['a'], questions: [] };
    expect(DraftBriefSchema.safeParse(draft).success).toBe(true);
    expect(DraftBriefSchema.safeParse({ ...draft, kind: 'bugfix', risk: 'low' }).success).toBe(false);
    expect(ClassifiedDraftSchema.safeParse({ ...draft, kind: 'bugfix', risk: 'low' }).success).toBe(true);
    expect(ClassifiedDraftSchema.safeParse({ ...draft, kind: 'bugfix' }).success).toBe(false);
    expect(ClassifiedDraftSchema.safeParse(draft).success).toBe(true);
  });
});

describe('AU-16 brief body: served unchanged (X-1), stored with the classification', () => {
  const body: BriefBody = { route: 'direct', title: 't', intent: 'i', acceptance: ['a'], questions: [] };
  it('the served body refuses kind and risk; the stored body keeps them', () => {
    expect(BriefBodySchema.safeParse(body).success).toBe(true);
    expect(BriefBodySchema.safeParse({ ...body, kind: 'bugfix', risk: 'low' }).success).toBe(false);
    expect(StoredBriefBodySchema.safeParse({ ...body, kind: 'bugfix', risk: 'low' }).success).toBe(true);
    expect(StoredBriefBodySchema.safeParse({ ...body, kind: 'chore' }).success).toBe(false);
  });
  // Issue #37: the hash names the served body, so a door that hashes what it was shown agrees.
  it('the hash leaves out exactly the stored-only fields: classified and served bodies hash alike', () => {
    const storedOnly = Object.keys(StoredBriefBodySchema.shape).filter((k) => !(k in BriefBodySchema.shape));
    expect([...UNSERVED_BRIEF_FIELDS].sort()).toEqual(storedOnly.sort());
    const classified: BriefBody = { ...body, kind: 'bugfix', risk: 'low' };
    expect(servedBriefBody(classified)).toEqual(body);
    expect(briefSha256(classified)).toBe(briefSha256(body));
    // X-1: an unclassified body hashes as before (the canonical JSON of the whole body).
    expect(briefSha256(body)).toBe(createHash('sha256').update(canonicalJson(body), 'utf8').digest('hex'));
  });
  it('any served field still changes the hash, classified or not', () => {
    const classified: BriefBody = { ...body, kind: 'bugfix', risk: 'low' };
    for (const changed of <Partial<BriefBody>[]>[
      { title: 't2' },
      { intent: 'i2' },
      { acceptance: ['a', 'b'] },
      { questions: ['q'] },
      { route: 'spec' },
    ]) {
      expect(briefSha256({ ...classified, ...changed })).not.toBe(briefSha256(classified));
      expect(briefSha256({ ...body, ...changed })).not.toBe(briefSha256(body));
    }
  });
  it('the offered schema carries the guidance (the triage skill stays v0.8’s)', () => {
    const s = withClassification({ properties: {}, required: [] }) as {
      properties: Record<string, { description: string }>;
    };
    expect(s.properties.risk?.description).toContain('can only raise the risk you give');
    expect(s.properties.kind?.description).toContain('maintenance: upkeep');
  });
});

describe('AU-16 rule filters: kinds and maxRisk', () => {
  const NOW = new Date('2026-12-05T12:00:00Z');
  const RULE: AutoAcceptRule = { app: 'my-app', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' };
  const INPUT: AutoAcceptInput = {
    app: 'my-app',
    route: 'direct',
    questions: 0,
    crossApp: false,
    undo: false,
    assumptions: false,
    origin: 'owner',
    private: false,
    gated: false,
    event: false,
    evidence: null,
    programChild: false,
    appTakesRequests: true,
  };
  const decide = (over: Partial<AutoAcceptInput>, rule: AutoAcceptRule) =>
    matchAutoAcceptRule({ ...INPUT, ...over }, [rule], NOW);

  it('absent filters: AU-1 behaviour, classified or not', () => {
    expect(decide({}, RULE)).toEqual({ rule: RULE, index: 0 });
    expect(decide({ kind: 'feature', risk: 'high' }, RULE)).toEqual({ rule: RULE, index: 0 });
  });

  it('kinds: only the named kinds; unclassified never matches', () => {
    const r = { ...RULE, kinds: ['bugfix' as const, 'maintenance' as const] };
    expect(decide({ kind: 'bugfix', risk: 'low' }, r)).toEqual({ rule: r, index: 0 });
    expect(decide({ kind: 'feature', risk: 'low' }, r)).toEqual({ refused: 'no-matching-rule' });
    expect(decide({}, r)).toEqual({ refused: 'no-matching-rule' });
    expect(decide({ kind: null, risk: null }, r)).toEqual({ refused: 'no-matching-rule' });
  });

  it('maxRisk: at most the limit; unclassified never matches', () => {
    const r = { ...RULE, maxRisk: 'medium' as const };
    expect(decide({ kind: 'bugfix', risk: 'low' }, r)).toEqual({ rule: r, index: 0 });
    expect(decide({ kind: 'bugfix', risk: 'medium' }, r)).toEqual({ rule: r, index: 0 });
    expect(decide({ kind: 'bugfix', risk: 'high' }, r)).toEqual({ refused: 'no-matching-rule' });
    expect(decide({}, r)).toEqual({ refused: 'no-matching-rule' });
  });

  it('a later unfiltered rule still matches after a filtered one does not', () => {
    const filtered = { ...RULE, maxRisk: 'low' as const };
    expect(matchAutoAcceptRule({ ...INPUT, kind: 'feature', risk: 'high' }, [filtered, RULE], NOW)).toEqual({
      rule: RULE,
      index: 1,
    });
  });
});

describe('AU-16 /approve: who counts, and only for the current head', () => {
  const OWNER = 1001;
  const SHIP = 2002;
  const BUILD = 3003;
  const since = new Date('2026-12-05T12:00:00.600Z');
  const c = (over: Partial<ApprovalComment>): ApprovalComment => ({
    id: 1,
    authorId: OWNER,
    createdAt: new Date('2026-12-05T12:05:00Z'),
    body: '/approve',
    source: 'pr',
    ...over,
  });
  const decide = (comments: ApprovalComment[], headSince: Date | null = since) =>
    mergeApprovalOf({ comments, ownerId: OWNER, shipIds: new Set([SHIP]), headSince });

  it('the owner’s /approve after the head was published approves it', () => {
    expect(decide([c({ id: 7, source: 'issue' })])).toEqual({
      approverId: OWNER,
      commentId: 7,
      source: 'issue',
      at: new Date('2026-12-05T12:05:00Z'),
    });
  });

  it('a Ship member counts; a Build member, a non-member, a bot or any App (ours too) never does', () => {
    expect(decide([c({ authorId: SHIP })])?.approverId).toBe(SHIP);
    expect(decide([c({ authorId: BUILD })])).toBeNull();
    expect(decide([c({ authorId: 4242 })])).toBeNull();
    expect(decide([c({ authorId: null })])).toBeNull();
  });

  it('only the whole comment counts (trimmed); text around it or quoting it does not', () => {
    expect(decide([c({ body: '  /approve\n' })])).not.toBeNull();
    for (const body of ['/approve please', '> /approve', 'LGTM /approve', '/APPROVE', '/accept']) {
      expect(decide([c({ body })]), body).toBeNull();
    }
  });

  it('an approval of an earlier head is stale: a push invalidates it', () => {
    expect(decide([c({ createdAt: new Date('2026-12-05T11:59:59Z') })])).toBeNull();
    // Same second as the publish (the forge records whole seconds): counts.
    expect(decide([c({ createdAt: new Date('2026-12-05T12:00:00Z') })])).not.toBeNull();
  });

  it('an unknown head time counts nothing (fail closed); the earliest valid approval wins', () => {
    expect(decide([c({})], null)).toBeNull();
    const a = decide([
      c({ id: 9, createdAt: new Date('2026-12-05T12:09:00Z') }),
      c({ id: 8, authorId: 4242, createdAt: new Date('2026-12-05T12:01:00Z') }),
      c({ id: 5, authorId: SHIP, createdAt: new Date('2026-12-05T12:02:00Z') }),
    ]);
    expect(a?.commentId).toBe(5);
  });
});

describe('AU-16 preset expansion', () => {
  const facts: AutopilotFactoryFacts = {
    apps: ['web', 'docs-only'],
    appTriggers: { 'docs-only': ['schedule'] },
    scheduleLanes: [{ lane: 'nightly-scan', agent: 'security:scan' }],
    alertLanes: [],
    securityPack: true,
  };

  it('off (absent or false): the spec unchanged, no notes', () => {
    const spec = { acceptFromTracker: false };
    expect(expandAutopilot(spec, facts)).toEqual({ spec, expanded: [], explicit: [], missing: [] });
    const off = { autopilot: false };
    expect(expandAutopilot(off, facts).spec).toBe(off);
  });

  it('on: the explicit settings it stands for (snapshot)', () => {
    const e = expandAutopilot({ autopilot: true, apps: { web: { reviews: 'optional' } } }, facts);
    expect(e).toMatchInlineSnapshot(`
      {
        "expanded": [
          "autoAccept",
          "acceptFromTracker",
          "reviewAgent",
          "autoMergeMaxRisk",
          "apps.web.triggers",
        ],
        "explicit": [],
        "missing": [
          "mergeTiers.autoMerge (paths, maxLines): without it every pull request waits for a person",
          "mergeTiers.approveMerge: the auto-merge tier only takes approve-merge pull requests",
          "log-watch: no alert lane in factory.yaml",
          "dependency-watch: needs depWatch.scannerDigest in service.yaml (explain does not read it; factory status shows it)",
          "security-scan: needs a cron line for nightly-scan in service.yaml schedules (explain does not read it)",
        ],
        "spec": {
          "acceptFromTracker": true,
          "apps": {
            "web": {
              "reviews": "optional",
              "triggers": [
                "request",
                "security-update",
                "schedule",
              ],
            },
          },
          "autoAccept": [
            {
              "app": "web",
              "expires": "9999-12-31",
              "kinds": [
                "maintenance",
                "bugfix",
                "small-feature",
                "feature",
              ],
              "maxRisk": "medium",
              "requesters": [
                "owner",
                "owner-agent",
                "follow-up",
                "level:ship",
                "level:build",
              ],
              "routes": [
                "direct",
                "brief",
                "spec",
              ],
            },
          ],
          "autoMergeMaxRisk": "low",
          "autopilot": true,
          "reviewAgent": {},
        },
      }
    `);
  });

  it('an explicit setting always wins; an existing tier gets agent-reviewed only without a mode', () => {
    const rule: AutoAcceptRule = { app: 'web', routes: ['direct'], requesters: ['owner'], expires: '2027-01-01' };
    const e = expandAutopilot(
      {
        autopilot: true,
        autoAccept: [rule],
        acceptFromTracker: false,
        reviewAgent: { fixOn: ['high'] },
        autoMergeMaxRisk: 'medium',
        apps: { web: { triggers: ['request'] } },
        mergeTiers: { approveMerge: { maxLines: 400 }, autoMerge: { paths: ['src/**'], maxLines: 100 } },
      },
      facts,
    );
    expect(e.spec.autoAccept).toEqual([rule]);
    expect(e.spec.acceptFromTracker).toBe(false);
    expect(e.spec.reviewAgent).toEqual({ fixOn: ['high'] });
    expect(e.spec.autoMergeMaxRisk).toBe('medium');
    expect(e.spec.apps?.web?.triggers).toEqual(['request']);
    expect(e.spec.mergeTiers?.autoMerge?.mode).toBe('agent-reviewed');
    expect(e.expanded).toEqual(['mergeTiers.autoMerge.mode']);
    expect(e.explicit).toEqual([
      'autoAccept',
      'acceptFromTracker',
      'reviewAgent',
      'autoMergeMaxRisk',
      'apps.web.triggers',
    ]);
  });

  // P-H1: an install with an approve-merge tier (the PoC's) gets an auto-merge tier from the preset.
  it('with an approve-merge tier and no auto-merge tier, adds one: every path, at most 100 lines, agent-reviewed', () => {
    const e = expandAutopilot({ autopilot: true, mergeTiers: { approveMerge: { maxLines: 200 } } }, facts);
    expect(e.spec.mergeTiers).toEqual({
      approveMerge: { maxLines: 200 },
      autoMerge: { paths: ['**'], maxLines: 100, mode: 'agent-reviewed' },
    });
    expect(e.expanded).toContain('mergeTiers.autoMerge');
    expect(e.missing.join('\n')).not.toContain('mergeTiers.');
    // A smaller approve-merge tier caps it; the policy's own spec is never changed.
    const small = { autopilot: true, mergeTiers: { approveMerge: { maxLines: 40 } } };
    expect(expandAutopilot(small, facts).spec.mergeTiers?.autoMerge?.maxLines).toBe(40);
    expect(small.mergeTiers).toEqual({ approveMerge: { maxLines: 40 } });
    // Without an approve-merge tier nothing is added: the auto-merge tier would never apply.
    expect(expandAutopilot({ autopilot: true }, facts).spec.mergeTiers).toBeUndefined();
  });

  // R-L (owner call): medium starts on its own and waits once, at the merge; high waits at both ends.
  it('the preset’s rule accepts low and medium risk and leaves high for a person (waits once at accept)', () => {
    const e = expandAutopilot({ autopilot: true }, facts);
    const input: AutoAcceptInput = {
      app: 'web',
      route: 'brief',
      questions: 0,
      crossApp: false,
      undo: false,
      assumptions: false,
      origin: 'level:build',
      private: false,
      gated: false,
      event: false,
      evidence: null,
      programChild: false,
      appTakesRequests: true,
    };
    const now = new Date('2026-12-05T12:00:00Z');
    for (const risk of ['low', 'medium'] as const) {
      expect('rule' in matchAutoAcceptRule({ ...input, kind: 'bugfix', risk }, e.spec.autoAccept, now)).toBe(true);
    }
    expect(matchAutoAcceptRule({ ...input, kind: 'bugfix', risk: 'high' }, e.spec.autoAccept, now)).toEqual({
      refused: 'no-matching-rule',
    });
    expect(
      matchAutoAcceptRule({ ...input, origin: 'other', kind: 'bugfix', risk: 'low' }, e.spec.autoAccept, now),
    ).toEqual({
      refused: 'non-owner',
    });
    expect(e.spec.autoMergeMaxRisk).toBe('low');
  });
});
