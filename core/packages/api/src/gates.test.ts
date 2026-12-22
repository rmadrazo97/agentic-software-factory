// V5-0 (plan-v0.5 §5): the v0.5 contract deltas. The raise payload and its bounds, the tool's
// names, the six events and what of them leaves, `close`, the needs-you `raised` row, the digest's
// two blocks, the auto-merge blockers, and that report-only adds no tier (inv-43).
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  DigestViewSchema,
  MCP_SESSION_ACTION_NAMES,
  NeedsYouRowSchema,
  OpenItemRowSchema,
  V05_ACTION_ERRORS,
} from './actions.js';
import { type LOG_EVENTS, parseLogEntry } from './events.js';
import { checkValue, EXPORT_MAP, EXTRA_CLASSES, exportRuleFor } from './export.js';
import {
  GET_STEP_INPUT_TOOL_ID,
  isRaiseStepKind,
  RAISE_STEP_KINDS,
  RAISE_TOOL,
  RAISE_TOOL_ID,
  STEP_TOOLS,
} from './harness.js';
import { DEPENDENCY_MANIFEST_PATHS, matchAny, NEVER_AUTO_MERGE_PATHS, neverAutoMergeClass } from './paths.js';
import {
  CLOSE_REASONS,
  DedupeKeySchema,
  EvidenceSchema,
  KEY_BLOCK_DAYS,
  PERSON_CLOSE_REASONS,
  RAISE_CAPS,
  RAISE_DEFAULTS,
  RAISE_LIMITS,
  RAISE_LOCK,
  RAISE_REFUSALS,
  RaiseInputSchema,
} from './raise.js';
import {
  AUTO_MERGE_BLOCKERS,
  AUTO_MERGE_MODE,
  CODE_HEALTH_STATUS,
  DIFF_COVERAGE_STATUS,
  ITEM_ORIGINS,
  RUN_TEXT_KINDS,
  TIERS,
  type Tier,
} from './states.js';
import { ONBOARD_GAP_CODES, STEP_KINDS } from './steps.js';
import { EXPORT_LOCK } from './store.js';

const RAISE = {
  app: 'web',
  title: 'Orders page crashes on an empty cart',
  text: 'Steps: open /orders with an empty cart.\nThe page throws.',
  dedupeKey: 'TypeError:src/orders/parse.ts#parseOrder',
  private: false,
} as const;

const ok = (v: unknown) => RaiseInputSchema.safeParse(v).success;

describe('the raise payload (3.1 step 2, inv-41)', () => {
  it('takes the five fields and optional evidence, strictly; the service stamps raiser and run', () => {
    expect(ok(RAISE)).toBe(true);
    expect(ok({ ...RAISE, evidence: { kind: 'command', script: 'npm test -- orders' } })).toBe(true);
    expect(ok({ ...RAISE, raisedBy: 'core:implementer' })).toBe(false);
    expect(ok({ ...RAISE, runId: '00000000-0000-4000-8000-000000000000' })).toBe(false);
    for (const k of Object.keys(RAISE)) {
      const { [k]: _gone, ...rest } = RAISE as Record<string, unknown>;
      expect(ok(rest), k).toBe(false);
    }
  });

  it('title: one line, at most 80 code points, not blank', () => {
    expect(ok({ ...RAISE, title: 'x'.repeat(RAISE_LIMITS.title) })).toBe(true);
    expect(ok({ ...RAISE, title: 'x'.repeat(RAISE_LIMITS.title + 1) })).toBe(false);
    expect(ok({ ...RAISE, title: '😀'.repeat(80) })).toBe(true);
    for (const br of ['\n', '\r', '\u000b', '\f', '\u0085', ' ', ' ']) {
      expect(ok({ ...RAISE, title: `a${br}b` }), JSON.stringify(br)).toBe(false);
    }
    expect(ok({ ...RAISE, title: '   ' })).toBe(false);
  });

  it('text: at most 4000, no NUL, not blank', () => {
    expect(ok({ ...RAISE, text: 'x'.repeat(4000) })).toBe(true);
    expect(ok({ ...RAISE, text: 'x'.repeat(4001) })).toBe(false);
    expect(ok({ ...RAISE, text: 'a\0b' })).toBe(false);
    expect(ok({ ...RAISE, text: '\n\n' })).toBe(false);
  });

  it('the dedupe key: the pattern only, and nothing the mask would change', () => {
    for (const k of ['a', 'TypeError:src/a.ts#f', 'x'.repeat(128), 'pkg@1.2.3/x', 'a.b_c-d:e/f#g']) {
      expect(DedupeKeySchema.safeParse(k).success, k).toBe(true);
    }
    for (const k of ['', 'x'.repeat(129), 'two words', 'a\nb', 'quote"', 'é', 'alice@example.com']) {
      expect(DedupeKeySchema.safeParse(k).success, k).toBe(false);
    }
  });

  it('evidence: a command, a run ID or a quoted path, each strict; a short quote is admitted (it is unverified later)', () => {
    const ev = (e: unknown) => EvidenceSchema.safeParse(e).success;
    expect(ev({ kind: 'command', script: 'exit 1' })).toBe(true);
    expect(ev({ kind: 'command', script: 'x'.repeat(4001) })).toBe(false);
    expect(ev({ kind: 'command', script: 'x', env: { A: '1' } })).toBe(false);
    expect(ev({ kind: 'run', runId: '00000000-0000-4000-8000-000000000000' })).toBe(true);
    expect(ev({ kind: 'run', runId: 'not-a-uuid' })).toBe(false);
    expect(ev({ kind: 'quote', path: 'src/a.ts', quote: 'x'.repeat(RAISE_LIMITS.quoteMin - 1) })).toBe(true);
    expect(ev({ kind: 'quote', path: 'src/a.ts', quote: 'x'.repeat(RAISE_LIMITS.quoteMax + 1) })).toBe(false);
    expect(ev({ kind: 'quote', path: 'src/\na.ts', quote: 'x' })).toBe(false);
    expect(ev({ kind: 'url', url: 'https://example.com' })).toBe(false);
  });

  it('codes, caps and windows are the plan’s', () => {
    expect(RAISE_REFUSALS).toEqual([
      'not-allowed',
      'raise-paused',
      'one-per-run',
      'bad-app',
      'hidden-text',
      'key-blocked',
      'cap-per-day',
      'cap-open',
    ]);
    expect(RAISE_DEFAULTS).toEqual({ perDay: 2, open: 3 });
    expect(KEY_BLOCK_DAYS).toEqual({ wrong: 90, 'not-worth-it': 90, duplicate: 90, later: 14, expired: 0 });
    expect(PERSON_CLOSE_REASONS).toEqual(CLOSE_REASONS.filter((r) => r !== 'expired'));
    expect(RAISE_LOCK.namespace).toBe(0x41534600);
    expect([RAISE_LOCK.namespace, RAISE_LOCK.key]).not.toEqual([EXPORT_LOCK.namespace, EXPORT_LOCK.key]);
    expect(RUN_TEXT_KINDS).toContain('raised');
    expect(ITEM_ORIGINS).toEqual(['person', 'agent']);
  });
});

describe('the raise tool (3.1 step 1)', () => {
  it('is mcp__factory__raise, for build and fix only, and in no step’s fixed tool list', () => {
    expect(RAISE_TOOL).toBe('raise');
    expect(RAISE_TOOL_ID).toBe('mcp__factory__raise');
    expect(RAISE_STEP_KINDS).toEqual(['build', 'fix', 'ask', 'scan']); // v1.x (D3): ask and scan
    for (const k of STEP_KINDS) {
      expect(isRaiseStepKind(k), k).toBe((['build', 'fix', 'ask', 'scan'] as string[]).includes(k));
      expect(STEP_TOOLS[k].allowedTools ?? [], k).not.toContain(RAISE_TOOL_ID);
      expect(STEP_TOOLS[k].tools, k).not.toContain(RAISE_TOOL_ID);
    }
    expect(GET_STEP_INPUT_TOOL_ID).toBe('mcp__factory__get_step_input');
  });
});

describe('report only (3.6, inv-43)', () => {
  it('adds no tier: TIERS keeps two values and the mode is a constant', () => {
    expect(TIERS).toEqual(['approve-merge', 'full-review']);
    // @ts-expect-error `auto-merge` is not a tier, at compile time too.
    const t: Tier = 'auto-merge';
    expect(TIERS as readonly string[]).not.toContain(t);
    expect(AUTO_MERGE_MODE).toBe('report-only');
  });

  it('the blockers are v0.5’s fifteen, v0.8’s three and the agentic defence’s one, in order', () => {
    expect(AUTO_MERGE_BLOCKERS).toEqual([
      'no-auto-merge-tier',
      'not-approve-merge',
      'app-not-listed',
      'path-outside',
      'too-many-lines',
      'required-status-missing',
      'required-status-not-green',
      'verify-not-pass',
      'coverage-unknown',
      'coverage-red',
      'dependency-manifest',
      'agent-raised',
      'not-a-run',
      'diff-truncated',
      'data-unavailable',
      'non-member',
      'no-owner',
      'below-ship',
      'cooldown-exception',
    ]);
    expect(CODE_HEALTH_STATUS).toBe('code-health');
    expect(DIFF_COVERAGE_STATUS).toBe('diff-coverage');
  });

  it('dependency manifests: the very never-auto-merge list, so the blocker and the tier cannot drift', () => {
    expect(DEPENDENCY_MANIFEST_PATHS).toBe(NEVER_AUTO_MERGE_PATHS['dependency-manifest']);
    for (const f of ['package.json', 'web/package.json', 'pnpm-lock.yaml', 'go.sum', 'Cargo.lock']) {
      expect(matchAny(DEPENDENCY_MANIFEST_PATHS, f), f).toBe(true);
      expect(neverAutoMergeClass(f), f).toBe('dependency-manifest');
    }
    expect(matchAny(DEPENDENCY_MANIFEST_PATHS, 'docs/package.md')).toBe(false);
  });
});

describe('the six events (codes and counts only)', () => {
  const entry = <E extends keyof typeof LOG_EVENTS>(event: E, data: unknown) =>
    parseLogEntry({
      event,
      data,
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'ok',
      reason: null,
      actor: 'service',
    } as never);

  it('parse their shapes and refuse anything more', () => {
    entry('raise.admitted', { evidence: 'pending', private: false, occurrence: false });
    entry('raise.admitted', { evidence: 'dropped', private: true, occurrence: true });
    entry('raise.refused', { check: 'cap-open' });
    entry('raise.cap_hit', { cap: 'per-day' });
    entry('evidence.checked', { kind: 'none', result: 'unverified' });
    entry('evidence.checked', { kind: 'quote', result: 'checked' });
    entry('raise.closed', { reason: 'expired' });
    entry('automerge.report', { would: true, blockers: [], at: 'tier' });
    entry('automerge.report', { would: false, blockers: ['coverage-unknown', 'agent-raised'], at: 'merge' });
    for (const [e, d] of [
      ['raise.admitted', { evidence: 'pending', private: false, occurrence: false, title: 'x' }],
      ['raise.admitted', { evidence: 'dropped', private: false, occurrence: false }],
      ['raise.admitted', { evidence: 'pending', private: false, occurrence: true }],
      ['raise.refused', { check: 'malformed' }],
      ['raise.refused', { check: 'cap-open', key: 'k' }],
      ['raise.cap_hit', { cap: 'daily' }],
      ['evidence.checked', { kind: 'command', result: 'checked', exitCode: 1 }],
      ['raise.closed', { reason: 'bored' }],
      ['automerge.report', { would: true, blockers: ['coverage-red'], at: 'tier' }],
      ['automerge.report', { would: false, blockers: [], at: 'tier' }],
      ['automerge.report', { would: false, blockers: ['agent-raised', 'coverage-unknown'], at: 'tier' }],
      ['automerge.report', { would: false, blockers: ['agent-raised', 'agent-raised'], at: 'tier' }],
      ['automerge.report', { would: false, blockers: ['agent-raised'], at: 'later' }],
    ] as const) {
      expect(() => entry(e, d), `${e} ${JSON.stringify(d)}`).toThrow();
    }
  });

  it('only raise.cap_hit leaves, as a guardrail warning with its cap', () => {
    for (const e of [
      'raise.admitted',
      'raise.refused',
      'evidence.checked',
      'raise.closed',
      'automerge.report',
    ] as const) {
      expect(EXPORT_MAP[e], e).toBeNull();
    }
    expect(exportRuleFor('raise.cap_hit', { cap: 'open' })).toMatchObject({
      span: 'event',
      event: 'raise.cap_hit',
      type: 'guardrail',
      level: 'WARNING',
      extras: { cap: { data: 'cap' } },
    });
    for (const cap of RAISE_CAPS) expect(checkValue(EXTRA_CLASSES.cap, cap)).toBeNull();
    expect(checkValue(EXTRA_CLASSES.cap, 'daily')).toBe('bad-value');
  });
});

describe('close, needs-you, status and the digest (§5 actions.ts)', () => {
  it('close: every door, mutating, a person’s reason only; never on /session', () => {
    expect(ACTIONS.close).toMatchObject({ path: '/v1/close', mcpTool: 'close', mutates: true });
    // The console door (2026-12-16) holds it too, with the person's sign-in.
    expect([...ACTIONS.close.doors].sort()).toEqual(['cli', 'cli-https', 'console', 'mcp', 'slack']);
    for (const r of PERSON_CLOSE_REASONS)
      expect(ACTIONS.close.input.safeParse({ key: 'ASF-3', reason: r }).success).toBe(true);
    expect(ACTIONS.close.input.safeParse({ key: 'ASF-3', reason: 'expired' }).success).toBe(false);
    expect(ACTIONS.close.input.safeParse({ key: 'ASF-3', reason: 'wrong', note: 'x' }).success).toBe(false);
    expect(MCP_SESSION_ACTION_NAMES).not.toContain('close');
    expect(V05_ACTION_ERRORS).toEqual({ 'not-agent-raised': 'refused', 'already-decided': 'conflict' });
    expect(ONBOARD_GAP_CODES).toEqual(['code-health-job-missing', 'code-health-not-required', 'diff-coverage-missing']);
  });

  it('the raised row: checked evidence, codes, names and counts; a title only as the brief title, never text', () => {
    const row = {
      kind: 'raised',
      id: 'raised:ASF-3',
      key: 'ASF-3',
      app: 'web',
      raisedBy: 'core:implementer',
      evidence: 'checked',
      occurrences: 2,
    };
    expect(NeedsYouRowSchema.safeParse(row).success).toBe(true);
    expect(NeedsYouRowSchema.safeParse({ ...row, evidence: 'unverified' }).success).toBe(false);
    // Inbox reads: the brief's title (the console only, the service's choice) and the expiry.
    expect(NeedsYouRowSchema.safeParse({ ...row, title: 'x', expiresAt: '2026-12-31T00:00:00.000Z' }).success).toBe(
      true,
    );
    expect(NeedsYouRowSchema.safeParse({ ...row, text: 'x' }).success).toBe(false);
    expect(NeedsYouRowSchema.safeParse({ ...row, dedupeKey: 'k' }).success).toBe(false);
    expect(NeedsYouRowSchema.safeParse({ ...row, raisedBy: 'Some Person' }).success).toBe(false);
    const counts = ACTIONS.needsYou.output.shape;
    for (const k of ['raisedTotal', 'raisedUnverified', 'raisedPending', 'raisedPrivate'] as const) {
      expect(counts[k].safeParse(undefined).success, k).toBe(true);
      expect(counts[k].safeParse(-1).success, k).toBe(false);
    }
  });

  it('status rows carry origin, evidence, occurrences and the report; optional for an older service', () => {
    const base = {
      key: 'ASF-3',
      app: 'web',
      state: 'triaged',
      reason: null,
      title: null,
      runState: null,
      waitKind: null,
      tier: null,
      prNumber: null,
      prUrl: null,
      updatedAt: '2026-12-01T10:00:00.000Z',
    };
    expect(OpenItemRowSchema.safeParse(base).success).toBe(true);
    const v05 = {
      origin: 'agent',
      evidence: 'checked',
      occurrences: 1,
      wouldAutoMerge: false,
      autoMergeBlockers: ['agent-raised'],
    };
    expect(OpenItemRowSchema.safeParse({ ...base, ...v05 }).success).toBe(true);
    expect(OpenItemRowSchema.safeParse({ ...base, ...v05, autoMergeBlockers: ['auto-merge'] }).success).toBe(false);
    expect(OpenItemRowSchema.safeParse({ ...base, dedupeKey: 'k' }).success).toBe(false);
  });

  it('the digest gains raised[] per agent and the auto-merge counts, both optional', () => {
    const shape = DigestViewSchema.shape;
    const agent = {
      raisedBy: 'core:implementer',
      raised: 3,
      private: 1,
      accepted: 1,
      closed: { wrong: 0, 'not-worth-it': 1, duplicate: 0, later: 0 },
      expired: 0,
      undecided: 1,
    };
    expect(shape.raised.safeParse(undefined).success).toBe(true);
    expect(shape.raised.safeParse([agent]).success).toBe(true);
    expect(shape.raised.safeParse([{ ...agent, title: 'x' }]).success).toBe(false);
    expect(shape.raised.safeParse([{ ...agent, closed: { ...agent.closed, expired: 1 } }]).success).toBe(false);
    const am = { would: 2, total: 5, byBlocker: [{ blocker: 'coverage-unknown', count: 3 }], laterChanged: 1 };
    expect(shape.autoMerge.safeParse(undefined).success).toBe(true);
    expect(shape.autoMerge.safeParse(am).success).toBe(true);
    expect(shape.autoMerge.safeParse({ ...am, would: 6 }).success).toBe(false);
    expect(shape.autoMerge.safeParse({ ...am, laterChanged: 3 }).success).toBe(false);
    expect(shape.autoMerge.safeParse({ ...am, byBlocker: [{ blocker: 'nope', count: 1 }] }).success).toBe(false);
    expect(shape.needsYou.safeParse([{ key: 'ASF-3', app: 'web', kind: 'raised', ageDays: 0 }]).success).toBe(true);
  });
});
