// V4-0 (plan-v0.4 §5): the observation contracts. The export map is exhaustive and consistent with
// telemetry's event table; every code field of the allow-list is an enumeration and every person
// field an opaque UUID (request ahead-v04-otlp item 4); the new events hold counts and codes only;
// `DigestView` is strict and holds no person or text field (invariants 29 to 31, 36).
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ACTIONS,
  DIGEST_CLAIM_DOOR,
  type DigestView,
  DigestViewSchema,
  HEARTBEAT_NUMBERS,
  MCP_ACTION_NAMES,
  MCP_SESSION_ACTION_NAMES,
  V04_ACTION_ERRORS,
} from './actions.js';
import { ExplainRowSchema, unbuiltExplain, unbuiltSpecParts } from './config.js';
import {
  BRIEF_REFUSAL_CHECKS,
  DECISIONS,
  LOG_EVENT_NAMES,
  LOG_EVENTS,
  MERGE_CHECKS,
  PUBLISH_CHECKS,
  REQUEST_REFUSAL_CHECKS,
  START_CHECKS,
} from './events.js';
import {
  ATTRIBUTE_ALLOW_LIST,
  checkValue,
  EVENT_LEVELS,
  EXPORT_MAP,
  EXTRA_CLASSES,
  type ExportEventRule,
  type ExportRule,
  exportRuleFor,
  factoryRootSpanId,
  factoryTraceId,
  forgeIdOfActor,
  OBSERVATION_METADATA_CLASSES,
  PERSON_ATTRIBUTE_KEYS,
  RESOURCE_ALLOW_LIST,
  SPAN_NAME_CLASS,
  spanIdFor,
  traceIdFor,
  UUID_CLASS,
} from './export.js';
import { KILL_SCOPES } from './launch.js';
import {
  DIGEST_NEEDS_YOU_MAX,
  LOG_RETENTION_MONTHS,
  PROGRAM_SPECS_TEXT_DAYS,
  TERMINAL_RUN_STATES,
  TEXT_TTL_DAYS,
  TIERS,
} from './states.js';
import { EXPORT_BATCH_MAX, EXPORT_LOCK } from './store.js';
import { isoWeekMinus, isoWeekOf, isoWeekRange, isoWeeksInYear } from './week.js';

const UUID = '6a1f0c3e-2b4d-4e5f-8a9b-0c1d2e3f4a5b';
const RUN = '3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70';

function rulesOf(event: keyof typeof EXPORT_MAP): readonly ExportRule[] {
  const e = EXPORT_MAP[event] as null | ExportRule | readonly ExportRule[];
  if (e === null) return [];
  return Array.isArray(e) ? e : [e as ExportRule];
}
const eventRules = (): ExportEventRule[] =>
  LOG_EVENT_NAMES.flatMap(rulesOf).filter((r): r is ExportEventRule => r.span === 'event');

describe('EXPORT_MAP (plan 3.1 steps 1, 4, 5)', () => {
  it('classifies every run-log event, and nothing else', () => {
    expect(Object.keys(EXPORT_MAP).sort()).toEqual([...LOG_EVENT_NAMES].sort());
  });

  it('maps exactly the events of 3.1 step 5, plus the run, step and run.end spans (and v0.5 raise.cap_hit, the v0.6 three)', () => {
    const exported = LOG_EVENT_NAMES.filter((e) => EXPORT_MAP[e] !== null).sort();
    expect(exported).toEqual(
      [
        'brief.accepted',
        'brief.refused',
        'door.auth',
        'kill_switch',
        'merge.decision',
        'publish.refused',
        // v0.5 §5: a cap hit is a guardrail span.
        'raise.cap_hit',
        // v0.6 §5: a denial, a reaped orphan and a lost proxy are guardrail spans.
        'egress.denied',
        'sandbox.reaped',
        'proxy.lost',
        // v0.7 §5: an issued key lease is an event span (class and host).
        'credential.issued',
        // v0.8 (V8-11): a host session and a stale patch are event spans on the day's trace.
        'operator.access',
        'patch.stale',
        'request.refused',
        'run.created',
        'run.start_refused',
        'run.transition',
        'step.ended',
      ].sort(),
    );
    expect(new Set(eventRules().map((r) => r.event))).toEqual(
      new Set([
        'brief.accepted',
        'publish.refused',
        'merge.decision',
        'kill_switch',
        'gate.refused',
        'isolation.unavailable',
        'raise.cap_hit',
        'egress.denied',
        'tamper.signal',
        'credential.issued',
        'operator.access',
        'patch.stale',
      ]),
    );
  });

  it('none of the v0.4 events is exported (export.failed would export itself)', () => {
    for (const e of ['export.failed', 'text.expired', 'log.pruned', 'digest.posted', 'person.created'] as const) {
      expect(EXPORT_MAP[e], e).toBeNull();
    }
  });

  it("each event rule's type and level are telemetry's", () => {
    for (const r of eventRules()) expect({ type: r.type, level: r.level }, r.event).toEqual(EVENT_LEVELS[r.event]);
  });

  it('every fixed extra passes its class; every person extra is translated, never copied', () => {
    for (const r of eventRules()) {
      for (const [k, src] of Object.entries(r.extras)) {
        const cls = EXTRA_CLASSES[k as keyof typeof EXTRA_CLASSES];
        expect(cls, k).toBeDefined();
        if ('value' in src) expect(checkValue(cls, src.value), `${r.event} ${k}`).toBeNull();
        if (cls === UUID_CLASS) expect('person' in src, `${r.event} ${k} is a person`).toBe(true);
      }
    }
  });

  it("every value a data-sourced code extra can take passes the extra's class", () => {
    const domains: Record<string, readonly string[]> = {
      gate: [...REQUEST_REFUSAL_CHECKS, ...BRIEF_REFUSAL_CHECKS, ...START_CHECKS],
      check: [...PUBLISH_CHECKS, ...MERGE_CHECKS],
      tier: TIERS,
      scope: KILL_SCOPES,
    };
    for (const [k, values] of Object.entries(domains)) {
      for (const v of values) expect(checkValue(EXTRA_CLASSES[k as 'gate'], v), `${k}=${v}`).toBeNull();
    }
    for (const d of [...DECISIONS, 'merged', 'declined']) {
      expect(checkValue(OBSERVATION_METADATA_CLASSES.decision, d), d).toBeNull();
    }
  });

  it('exportRuleFor applies the conditional rules', () => {
    for (const to of TERMINAL_RUN_STATES) {
      expect(exportRuleFor('run.transition', { from: 'running', to, waitKind: null })?.span).toBe('run.end');
    }
    expect(exportRuleFor('run.transition', { from: 'queued', to: 'running', waitKind: null })).toBeNull();
    const sandbox = exportRuleFor('run.start_refused', { check: 'sandbox-refused', rules: [] });
    expect(sandbox?.span === 'event' && sandbox.event).toBe('isolation.unavailable');
    expect(sandbox?.span === 'event' && sandbox.level).toBe('ERROR');
    const ci = exportRuleFor('run.start_refused', { check: 'ci-check', rules: [] });
    expect(ci?.span === 'event' && ci.event).toBe('gate.refused');
    const door = exportRuleFor('door.auth', { door: 'mcp', outcome: 'bad-token' });
    expect(door?.span === 'event' && door.extras.gate).toEqual({ value: 'door-auth' });
    expect(exportRuleFor('door.auth', { door: 'mcp', outcome: 'ok' })).toBeNull();
    expect(exportRuleFor('step.ended', {})?.span).toBe('step');
    expect(exportRuleFor('run.created', {})?.span).toBe('root');
    expect(exportRuleFor('item.created', {})).toBeNull();
    const merge = exportRuleFor('merge.decision', { merged: false });
    expect(merge?.span === 'event' && merge.decision).toEqual({
      data: 'merged',
      map: { true: 'merged', false: 'declined' },
    });
  });
});

describe('ATTRIBUTE_ALLOW_LIST: codes are enumerations, persons are opaque (request ahead-v04-otlp 4)', () => {
  const codeFields = [
    'event',
    'decision',
    'reason',
    'gate',
    'check',
    'tier',
    'scope',
    'signal',
    'class',
    'cap',
    'requested',
    'available',
    'outcome',
    'step_kind',
    'source',
    'trust',
    'method',
  ];
  const traceCodes = ['lane', 'trigger', 'harness'];

  it('every code field is an enum, under both prefixes', () => {
    for (const k of codeFields) {
      for (const p of ['factory.', 'langfuse.observation.metadata.']) {
        expect(ATTRIBUTE_ALLOW_LIST[`${p}${k}`]?.kind, `${p}${k}`).toBe('enum');
      }
    }
    for (const k of traceCodes) {
      for (const p of ['factory.', 'langfuse.trace.metadata.']) {
        expect(ATTRIBUTE_ALLOW_LIST[`${p}${k}`]?.kind, `${p}${k}`).toBe('enum');
      }
    }
  });

  it('every person field is the UUID class', () => {
    for (const k of PERSON_ATTRIBUTE_KEYS) expect(ATTRIBUTE_ALLOW_LIST[k], k).toBe(UUID_CLASS);
  });

  it('a login, a forge ID or an email passes no code and no person field', () => {
    for (const v of ['octocat', 'octo-owner', '1001', 'owner@example.com', 'Owner']) {
      for (const k of [...codeFields.map((c) => `factory.${c}`), ...traceCodes.map((c) => `factory.${c}`)]) {
        const cls = ATTRIBUTE_ALLOW_LIST[k];
        expect(cls && checkValue(cls, v), `${k}=${v}`).not.toBeNull();
      }
      for (const k of PERSON_ATTRIBUTE_KEYS) {
        const cls = ATTRIBUTE_ALLOW_LIST[k];
        expect(cls && checkValue(cls, v), `${k}=${v}`).not.toBeNull();
      }
      expect(checkValue(ATTRIBUTE_ALLOW_LIST['factory.agent'] ?? UUID_CLASS, v), `agent=${v}`).not.toBeNull();
    }
    expect(checkValue(UUID_CLASS, UUID)).toBeNull();
  });

  it('no class admits free text, a path or a URL', () => {
    const text = [
      'fix the login page',
      '/srv/repo/a.ts',
      'https://example.com/x',
      'a@b.c',
      'sk-ant-api03-AAAAAAAAAAAA',
    ];
    for (const [k, cls] of Object.entries(ATTRIBUTE_ALLOW_LIST)) {
      for (const v of text) expect(checkValue(cls, v), `${k}=${v}`).not.toBeNull();
    }
  });

  it('a credential-shaped value that passes its pattern is refused as masked', () => {
    const tool = ATTRIBUTE_ALLOW_LIST['factory.tool'];
    expect(tool && checkValue(tool, `ghp_${'a'.repeat(36)}`)).toBe('masked');
  });

  it('the resource is two keys; span names are fixed', () => {
    expect(Object.keys(RESOURCE_ALLOW_LIST).sort()).toEqual(['deployment.environment.name', 'service.name']);
    for (const n of [
      'development/core:implementer',
      'factory',
      'run.end',
      'step/build',
      'generation',
      'gate.refused',
    ]) {
      expect(checkValue(SPAN_NAME_CLASS, n), n).toBeNull();
    }
    for (const n of ['octocat/core:implementer', 'step/session', 'brief.body']) {
      expect(checkValue(SPAN_NAME_CLASS, n), n).not.toBeNull();
    }
  });
});

describe('derived IDs (plan 3.1 step 3)', () => {
  it('the trace is the run; span IDs are stable hashes', () => {
    expect(traceIdFor(RUN)).toBe('3f2b8c1e9a4d4c3e8f1a2b3c4d5e6f70');
    expect(() => traceIdFor('ASF-1')).toThrow(TypeError);
    expect(spanIdFor({ kind: 'log', id: 7 })).toMatch(/^[0-9a-f]{16}$/);
    expect(spanIdFor({ kind: 'log', id: 7 })).toBe(spanIdFor({ kind: 'log', id: 7 }));
    expect(spanIdFor({ kind: 'log', id: 7 })).not.toBe(spanIdFor({ kind: 'step', id: '7' }));
    const day = new Date('2026-12-01T10:00:00Z');
    expect(factoryTraceId('local', day)).toBe(factoryTraceId('local', new Date('2026-12-01T23:59:59Z')));
    expect(factoryTraceId('local', day)).not.toBe(factoryTraceId('pilot', day));
    expect(factoryRootSpanId('local', day)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('forgeIdOfActor reads the actor column, never a login', () => {
    expect(forgeIdOfActor('owner:1001@cli')).toBe(1001);
    expect(forgeIdOfActor('owner:1001@mcp')).toBe(1001);
    expect(forgeIdOfActor('forge:42')).toBe(42);
    expect(forgeIdOfActor('service')).toBeNull();
    expect(forgeIdOfActor('octocat')).toBeNull();
  });
});

describe('v0.4 log events (inv-15, inv-16 extended)', () => {
  const ok: [keyof typeof LOG_EVENTS, unknown][] = [
    ['export.failed', { rows: 12, status: 503 }],
    ['export.failed', { rows: 3, status: 'timeout' }],
    ['export.failed', { rows: 2, status: 200 }],
    ['text.expired', { texts: 4, briefs: 1 }],
    ['log.pruned', { rows: 100, unsent: 0 }],
    ['digest.posted', { week: '2026-W49' }],
    ['person.created', {}],
  ];
  const bad: [keyof typeof LOG_EVENTS, unknown][] = [
    ['export.failed', { rows: 1, status: 'connection refused by 10.0.0.1' }],
    ['export.failed', { rows: 1, status: 99 }],
    ['export.failed', { rows: -1, status: 503 }],
    ['text.expired', { texts: 1, briefs: 0, note: 'x' }],
    ['digest.posted', { week: 'last week' }],
    ['person.created', { forgeId: 1001 }],
    ['person.created', { id: UUID }],
  ];
  it.each(ok)('%s takes %j', (e, d) => expect(LOG_EVENTS[e].safeParse(d).success).toBe(true));
  it.each(bad)('%s refuses %j', (e, d) => expect(LOG_EVENTS[e].safeParse(d).success).toBe(false));
});

describe('constants', () => {
  it('match the plan', () => {
    expect(TEXT_TTL_DAYS).toBe(30);
    // No text row outlives the sweep's 30-day backstop (inv-34).
    expect(PROGRAM_SPECS_TEXT_DAYS).toBeLessThanOrEqual(TEXT_TTL_DAYS);
    expect(LOG_RETENTION_MONTHS).toBe(12);
    expect(DIGEST_NEEDS_YOU_MAX).toBe(3);
    expect(EXPORT_BATCH_MAX).toBe(500);
    expect(EXPORT_LOCK).toEqual({ namespace: 0x41534602, key: 1 });
  });
});

const VIEW: DigestView = {
  window: {
    week: '2026-W49',
    start: '2026-11-30T00:00:00.000Z',
    end: '2026-12-07T00:00:00.000Z',
    weeks: 1,
    countsOnly: false,
    early: true,
  },
  heartbeat: [
    { n: 1, label: HEARTBEAT_NUMBERS[1].label, value: 5, count: 5, note: 'merged, not released' },
    { n: 3, label: HEARTBEAT_NUMBERS[3].label, value: 0, count: 5, note: 'reverts only' },
    { n: 8, label: HEARTBEAT_NUMBERS[8].label, value: null, count: 0, note: 'not measured' },
  ],
  needsYou: [{ key: 'ASF-3', app: 'my-app', kind: 'brief', ageDays: 2 }],
  needsYouMore: 1,
  limitFailures: [{ key: 'ASF-4', app: 'my-app', branch: 'factory/ASF-4-r1' }],
  refusals: [{ check: 'not-owner', count: 2 }],
  unverified: 0,
  export: { on: true, backlog: 0, oldestAgeSeconds: null },
};

describe('DigestView (invariants 31, 36)', () => {
  it('takes a well-formed view', () => {
    expect(DigestViewSchema.parse(VIEW)).toEqual(VIEW);
  });

  it('has no person, title or text field anywhere', () => {
    const keys: string[] = [];
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          keys.push(k);
          walk(x);
        }
      }
    };
    walk(z.toJSONSchema(DigestViewSchema, { io: 'input' }));
    expect(keys).toContain('needsYouMore');
    // Dashboard PRD 8.1: the walk reaches the optional dashboard fields too.
    for (const k of ['mergedInWeek', 'ended', 'takenBack', 'spend', 'steps', 'failedRuns', 'byReason'])
      expect(keys).toContain(k);
    for (const k of keys)
      expect(k).not.toMatch(/title|requester|reviewer|actor|acceptor|login|user|person|email|text|body/i);
  });

  it.each([
    ['a title', { ...VIEW, needsYou: [{ ...VIEW.needsYou[0], title: 'Fix the login page' }] }],
    ['a requester', { ...VIEW, requester: 'octocat' }],
    ['four needs-you rows', { ...VIEW, needsYou: Array(4).fill(VIEW.needsYou[0]) }],
    ['a label not the number’s own', { ...VIEW, heartbeat: [{ ...VIEW.heartbeat[0], label: 'merge rate' }] }],
    ['a free-text note', { ...VIEW, heartbeat: [{ ...VIEW.heartbeat[0], note: 'great week!' }] }],
    ['an unknown refusal check', { ...VIEW, refusals: [{ check: 'please read', count: 1 }] }],
    ['a reviewer count', { ...VIEW, reviewers: 1 }],
  ])('refuses %s', (_label, v) => {
    expect(DigestViewSchema.safeParse(v).success).toBe(false);
  });

  it('digest is on all three doors, read-only, with a tool, but off /session', () => {
    // The console door (2026-12-16) reads it too.
    expect([...ACTIONS.digest.doors].sort()).toEqual(['cli', 'cli-https', 'console', 'mcp', 'slack']);
    expect(ACTIONS.digest.mutates).toBe(false);
    expect(ACTIONS.digest.path).toBe('/v1/digest');
    expect(MCP_ACTION_NAMES).toContain('digest');
    expect(MCP_SESSION_ACTION_NAMES).not.toContain('digest');
    expect(DIGEST_CLAIM_DOOR).toBe('slack');
    expect(ACTIONS.digest.input.safeParse({ week: '2026-W50', claimPost: true }).success).toBe(true);
    expect(ACTIONS.digest.input.safeParse({ week: '2026-50' }).success).toBe(false);
    expect(ACTIONS.digest.output.safeParse({ ...VIEW, claimed: true }).success).toBe(true);
    expect(V04_ACTION_ERRORS).toEqual({ 'text-expired': 'refused', 'bad-week': 'invalid-input' });
  });

  it('status health takes the export line', () => {
    const health = ACTIONS.status.output.options[0].shape.health;
    expect(health.shape.export.safeParse(undefined).success).toBe(true);
    expect(health.shape.export.safeParse({ on: false, backlog: 3, oldestAgeSeconds: 40 }).success).toBe(true);
    expect(health.shape.export.safeParse({ on: false, backlog: 3, oldestAgeSeconds: 40, endpoint: 'x' }).success).toBe(
      false,
    );
  });
});

describe('ISO weeks', () => {
  it('names the week of a date, Monday to Sunday, in UTC', () => {
    expect(isoWeekOf(new Date('2026-12-01T10:00:00Z'))).toBe('2026-W49');
    expect(isoWeekOf(new Date('2026-11-30T00:00:00Z'))).toBe('2026-W49');
    expect(isoWeekOf(new Date('2026-11-29T23:59:59Z'))).toBe('2026-W48');
    expect(isoWeekOf(new Date('2027-01-01T00:00:00Z'))).toBe('2026-W53');
    expect(isoWeekOf(new Date('2024-12-30T00:00:00Z'))).toBe('2025-W01');
  });

  it('gives a week its bounds, and refuses a week that does not exist', () => {
    expect(isoWeekRange('2026-W49')).toEqual({
      start: new Date('2026-11-30T00:00:00Z'),
      end: new Date('2026-12-07T00:00:00Z'),
    });
    expect(isoWeeksInYear(2026)).toBe(53);
    expect(isoWeeksInYear(2025)).toBe(52);
    expect(isoWeekRange('2025-W53')).toBeNull();
    expect(isoWeekRange('2026-W53')).not.toBeNull();
    expect(isoWeekRange('2026-W00')).toBeNull();
    expect(isoWeekRange('this week')).toBeNull();
    expect(isoWeekMinus('2026-W01', 1)).toBe('2025-W52');
    expect(isoWeekMinus('2026-W49', 0)).toBe('2026-W49');
  });
});

describe('explain (3.3)', () => {
  it('rows name an origin and, when bounded, the ceiling', () => {
    const row = {
      path: 'lanes.development.maxOpenPRs',
      value: 3,
      origin: { file: '.factory/factory.yaml', line: 12 },
      bound: { by: 'policy.ceilings.maxOpenPRs', value: 5 },
    };
    expect(ExplainRowSchema.parse(row)).toEqual(row);
    expect(ExplainRowSchema.safeParse({ ...row, origin: 'service.yaml' }).success).toBe(false);
    expect(ExplainRowSchema.safeParse({ path: 'a', value: 1, origin: 'built-in', extra: 1 }).success).toBe(false);
  });

  it('the unbuilt explain fails closed', () => {
    expect(() => unbuiltExplain().explain(new Map())).toThrow(/not built/);
    expect(() => unbuiltSpecParts().explain(new Map())).toThrow(/not built/);
  });
});
