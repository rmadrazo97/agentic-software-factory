// The notes the service writes and hands over: their names, what may be remembered with an answer,
// and the counts the run log and one item's status carry.
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  type ActionInput,
  type ActionOutput,
  actionInputSchema,
  ChatBriefViewSchema,
  type CliAdjustAnswer,
  TEAM_CHAT_DECISION_ACTIONS,
} from './actions.js';
import { LOG_EVENTS, parseLogEntry } from './events.js';
import { EXPORT_MAP } from './export.js';
import { NOTE_LEFT_OUT_REASONS, NOTES_OFF_REASONS, notesPutBackLine, REMEMBER_STATES } from './notes.js';
import { decisionNotePath, isReservedNotePath, parseRecentNotePath, recentNotePath } from './paths.js';
import {
  BuildInputSchema,
  FixInputSchema,
  ParkedAnswersSchema,
  SpecInputSchema,
  STEP_LIMITS,
  type StoredAnswers,
  StoredAnswersSchema,
  stepAnswersOf,
  VerifyInputSchema,
} from './steps.js';

const KEY = 'GH-12';
const SHA = 'a'.repeat(64);
const COMMIT = 'b'.repeat(40);

describe('the names of the notes the service writes', () => {
  it('are under context/ at the repo root or at an app root', () => {
    expect(decisionNotePath(KEY, 2)).toBe('context/decisions/GH-12-2.md');
    expect(decisionNotePath(KEY, 2, 'apps/web/')).toBe('apps/web/context/decisions/GH-12-2.md');
    expect(recentNotePath('2026-12-13', KEY)).toBe('context/recent/2026-12-13-GH-12.md');
    expect(recentNotePath('2026-12-13', KEY, 'apps/web')).toBe('apps/web/context/recent/2026-12-13-GH-12.md');
  });

  it('refuse a key, number, date or root that is not one', () => {
    for (const key of ['gh-12', 'GH-0', '../GH-1', 'GH-1/x', '']) {
      expect(() => decisionNotePath(key, 1), key).toThrow();
      expect(() => recentNotePath('2026-12-13', key), key).toThrow();
    }
    for (const n of [0, -1, 1.5, Number.NaN]) expect(() => decisionNotePath(KEY, n), String(n)).toThrow();
    for (const d of ['2026-02-30', '2026-12-13T10:00:00Z', '13-12-2026', ''])
      expect(() => recentNotePath(d, KEY), d).toThrow();
    for (const root of ['/apps/web', '../web', 'apps//web']) {
      expect(() => decisionNotePath(KEY, 1, root), root).toThrow();
      expect(() => recentNotePath('2026-12-13', KEY, root), root).toThrow();
    }
  });

  it('a recent name gives back its date and key, and only an exact one does', () => {
    for (const root of ['', 'apps/web']) {
      expect(parseRecentNotePath(recentNotePath('2026-12-13', KEY, root), root)).toEqual({
        date: '2026-12-13',
        key: KEY,
      });
    }
    for (const p of [
      'context/recent/2026-02-30-GH-12.md',
      'context/recent/2026-12-13-gh-12.md',
      'context/recent/2026-12-13-GH-12-1.md',
      'context/recent/2026-12-13-GH-12.md\n',
      'context/recent/2026-12-13-GH-12.txt',
      'context/recent/old/2026-12-13-GH-12.md',
      'context/recent/README.md',
      'Context/recent/2026-12-13-GH-12.md',
      'apps/web/context/recent/2026-12-13-GH-12.md',
    ]) {
      expect(parseRecentNotePath(p), p).toBeNull();
    }
  });
});

describe('isReservedNotePath', () => {
  it('holds for every name the service makes, and for anything in recent/', () => {
    for (const p of [
      decisionNotePath(KEY, 1),
      decisionNotePath('AB1-9999999999', 4821),
      recentNotePath('2026-12-13', KEY),
      'context/recent',
      'context/recent/anything.txt',
      'context/recent/a/b.md',
      'context/decisions/GH-12-1.md/inside',
    ]) {
      expect(isReservedNotePath(p, []), p).toBe(true);
    }
  });

  it('leaves the notes people write alone', () => {
    for (const p of [
      'context/decisions/0001-what-the-factory-may-change.md',
      'context/decisions/GH-12.md',
      'context/decisions/GH-12-0.md',
      'context/decisions/GH-12-1-title.md',
      'context/decisions/GH-12-1.txt',
      'context/decisions/old/GH-12-1.md',
      'context/decisions',
      'context/recently.md',
      'context/product.md',
      'docs/context/recent/x.md',
      'AGENTS.md',
    ]) {
      expect(isReservedNotePath(p, []), p).toBe(false);
    }
  });

  it('takes a case or Unicode variant for the name it passes for', () => {
    for (const p of [
      'Context/Decisions/gh-12-1.MD',
      'CONTEXT/RECENT/x.md',
      'context/re‍cent/x.md',
      'context/ｒecent/x.md', // a fullwidth r
      'context/deciſions/GH-12-1.md', // a long s
      'context/decisions/GH-12-1.md﻿',
      'context/recent./x.md',
      'context/decisions/GH-12-1.md. ',
    ]) {
      expect(isReservedNotePath(p, []), JSON.stringify(p)).toBe(true);
    }
  });

  it('covers each app root given, folded too, beside the repo root', () => {
    const roots = ['apps/Web/', 'services/api'];
    for (const p of [
      'context/recent/x.md',
      'apps/Web/context/recent/x.md',
      'apps/web/context/decisions/GH-12-1.md',
      'services/api/context/recent/x.md',
    ]) {
      expect(isReservedNotePath(p, roots), p).toBe(true);
    }
    expect(isReservedNotePath('apps/other/context/recent/x.md', roots)).toBe(false);
    expect(isReservedNotePath('apps/Web/context/recent/x.md', [])).toBe(false);
  });
});

describe('remember, on an answer of adjust', () => {
  const call = (remember?: unknown) => ({
    key: KEY,
    mode: 'accept',
    confirmKey: KEY,
    version: 1,
    sha256: SHA,
    answers: [{ n: 1, text: 'Euros.', ...(remember === undefined ? {} : { remember }) }],
    userToken: 't',
  });

  it('the CLI door takes `true` or one line of at most 300 characters', () => {
    const ok = (remember: unknown) => actionInputSchema('adjust', 'cli').safeParse(call(remember)).success;
    // Characters, not UTF-16 units: an emoji is one.
    for (const r of [undefined, true, 'Amounts are in euros.', 'x'.repeat(300), '\u{1F600}'.repeat(300)])
      expect(ok(r), String(r)).toBe(true);
    for (const r of [
      false,
      null,
      1,
      '',
      '   ',
      'x'.repeat(301),
      '\u{1F600}'.repeat(301),
      'a\0b',
      'a\nb',
      'a\r',
      'a b',
      ['x'],
    ])
      expect(ok(r), JSON.stringify(r)).toBe(false);
  });

  it('the console and chat doors refuse it', () => {
    const adjust = TEAM_CHAT_DECISION_ACTIONS.adjust.input;
    const brief = {
      key: KEY,
      version: 1,
      route: 'direct',
      title: 't',
      intent: 'i',
      acceptance: ['a'],
      questions: ['q'],
    };
    for (const remember of [true, 'Amounts are in euros.']) {
      const answers = [{ n: 1, text: 'Euros.', remember }];
      expect(actionInputSchema('adjust', 'console').safeParse(call(remember)).success).toBe(false);
      expect(adjust.safeParse({ chatUser: 'slack:T1:U1', key: KEY, mode: 'answers', answers }).success).toBe(false);
      expect(ChatBriefViewSchema.safeParse({ ...brief, answers }).success).toBe(false);
    }
    const plain = [{ n: 1, text: 'Euros.' }];
    expect(actionInputSchema('adjust', 'console').safeParse(call()).success).toBe(true);
    expect(ChatBriefViewSchema.safeParse({ ...brief, answers: plain }).success).toBe(true);
  });

  it('a handler sees it, typed', () => {
    const input = ACTIONS.adjust.input.parse(call(true)) as ActionInput<'adjust'>;
    if (input.mode !== 'accept') throw new Error('the accept form');
    const answers: readonly CliAdjustAnswer[] = input.answers;
    expect(answers.map((a) => a.remember)).toEqual([true]);
    expect(input.answers[0]?.remember).toBe(true);
  });
});

describe('the stored answers', () => {
  const plain = [
    { n: 1, question: 'Which currency?', answer: 'Euros.' },
    { n: 2, question: 'Which day?', answer: 'Monday.' },
    { n: 3, question: 'Which page?', answer: 'Home.' },
  ];
  const stored: StoredAnswers = [
    { n: 1, question: 'Which currency?', answer: 'Euros.', remember: 'Amounts are in euros.' },
    { n: 2, question: 'Which day?', answer: 'Monday.', remember: true },
    { n: 3, question: 'Which page?', answer: 'Home.' },
  ];

  it('may carry what to remember; a row without it is as before', () => {
    expect(StoredAnswersSchema.parse(stored)).toEqual(stored);
    expect(StoredAnswersSchema.parse(plain)).toEqual(plain);
    expect(StoredAnswersSchema.safeParse([{ ...plain[0], remember: 'a\nb' }]).success).toBe(false);
    expect(StoredAnswersSchema.safeParse([{ ...plain[0], other: 1 }]).success).toBe(false);
  });

  it('reach a step without it, through the helper and through the schema a step’s input is read with', () => {
    for (const out of [stepAnswersOf(stored), ParkedAnswersSchema.parse(stored)]) {
      expect(out).toEqual(plain);
      for (const a of out) expect(Object.keys(a)).toEqual(['n', 'question', 'answer']);
    }
  });

  it('no step input takes it', () => {
    const brief = { title: 't', intent: 'i', acceptance: ['a'] };
    const run = { key: KEY, app: 'web', brief };
    const inputs = [
      [BuildInputSchema, { kind: 'build', ...run }],
      [FixInputSchema, { kind: 'fix', ...run, failedChecks: [] }],
      [SpecInputSchema, { kind: 'spec', ...run, specDir: 'specs/GH-12', route: 'spec' }],
      [
        VerifyInputSchema,
        {
          kind: 'verify',
          key: KEY,
          brief,
          baseSha: COMMIT,
          headSha: COMMIT,
          diff: '',
          diffTruncated: false,
          checks: [],
        },
      ],
    ] as const;
    for (const [schema, input] of inputs) {
      expect(schema.safeParse({ ...input, answers: stepAnswersOf(stored) }).success, input.kind).toBe(true);
      expect(schema.safeParse({ ...input, answers: stored }).success, input.kind).toBe(false);
    }
  });
});

describe('what the factory says about the notes it used', () => {
  const given = { commit: COMMIT, given: 3, recent: 2, characters: 4100 };

  it('notes.given holds a commit and counts, and is not exported', () => {
    const ok = (data: unknown) => LOG_EVENTS['notes.given'].safeParse(data).success;
    expect(ok(given)).toBe(true);
    expect(ok({ ...given, leftOut: Object.fromEntries(NOTE_LEFT_OUT_REASONS.map((r) => [r, 1])) })).toBe(true);
    expect(ok({ ...given, leftOut: {} })).toBe(false);
    expect(ok({ ...given, leftOut: { expired: 0 } })).toBe(false);
    expect(ok({ ...given, leftOut: { 'context/product.md': 1 } })).toBe(false);
    expect(ok({ ...given, paths: ['context/product.md'] })).toBe(false);
    expect(ok({ ...given, commit: 'main' })).toBe(false);
    // How many were summarised, when any were; and why a step got none, alone.
    expect(ok({ ...given, summarised: 2 })).toBe(true);
    expect(ok({ ...given, summarised: 0 })).toBe(false);
    for (const off of NOTES_OFF_REASONS) expect(ok({ off })).toBe(true);
    expect(ok({ off: 'gone' })).toBe(false);
    expect(ok({ off: 'withheld', commit: COMMIT })).toBe(false);
    expect(ok({ ...given, off: 'withheld' })).toBe(false);
    // Linked apps: per app, a commit and counts, or why it gave none; never a path, and never empty.
    const api = { app: 'api', commit: COMMIT, given: 2, characters: 600 };
    expect(ok({ ...given, related: [api, { app: 'site', off: 'withheld' }] })).toBe(true);
    expect(
      ok({
        ...given,
        related: [
          { ...api, summarised: 1 },
          { app: 'site', off: 'unreadable' },
        ],
      }),
    ).toBe(true);
    expect(ok({ ...given, related: [] })).toBe(false);
    expect(ok({ ...given, related: [{ ...api, paths: ['context/product.md'] }] })).toBe(false);
    expect(ok({ ...given, related: [{ ...api, app: '../x' }] })).toBe(false);
    expect(ok({ ...given, related: [{ app: 'site', off: 'no-place' }] })).toBe(false);
    expect(EXPORT_MAP['notes.given']).toBeNull();
    const row = {
      workItemId: '00000000-0000-4000-8000-000000000001',
      runId: null,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: 'service',
    } as const;
    expect(parseLogEntry({ ...row, event: 'notes.given', data: given }).data).toEqual(given);
  });

  it('publish.notes_put_back holds a count alone, is not exported, and its line fits a run’s reason', () => {
    const ok = (data: unknown) => LOG_EVENTS['publish.notes_put_back'].safeParse(data).success;
    expect(ok({ paths: 2 })).toBe(true);
    expect(ok({ paths: 0 })).toBe(false);
    expect(ok({ paths: ['context/recent/x.md'] })).toBe(false);
    expect(EXPORT_MAP['publish.notes_put_back']).toBeNull();
    expect(notesPutBackLine(100_000).length).toBeLessThanOrEqual(STEP_LIMITS.noChangeReason);
  });

  it('one item’s status may say what the plan knew and what will be remembered', () => {
    const item: Extract<ActionOutput<'status'>, { kind: 'item' }> = {
      kind: 'item',
      item: {
        key: KEY,
        app: 'web',
        state: 'triaged',
        reason: null,
        title: 't',
        runState: null,
        waitKind: null,
        tier: null,
        prNumber: null,
        prUrl: null,
        updatedAt: '2026-12-13T10:00:00.000Z',
        route: 'direct',
        createdAt: '2026-12-13T10:00:00.000Z',
      },
      brief: null,
      run: null,
      step: null,
      events: [],
      lastLogId: 0,
    };
    const ok = (more: object) => ACTIONS.status.output.safeParse({ ...item, ...more }).success;
    expect(ACTIONS.status.output.parse(item)).toEqual(item);
    const knew = { commit: COMMIT, notes: 3, recent: 0 };
    expect(ok({ knew })).toBe(true);
    expect(ok({ knew: { ...knew, leftOut: { 'no-room': 2 } } })).toBe(true);
    expect(ok({ knew: { ...knew, leftOut: ['context/product.md'] } })).toBe(false);
    for (const state of REMEMBER_STATES) expect(ok({ remembers: { count: 1, state } }), state).toBe(true);
    expect(ok({ remembers: { count: 0, state: 'remembered' } })).toBe(false);
    expect(ok({ remembers: { count: 1, state: 'kept' } })).toBe(false);
  });
});
