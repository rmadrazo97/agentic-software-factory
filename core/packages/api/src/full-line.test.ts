// V3-0 (plan-v0.3 §5): the v0.3 contract deltas. Shapes, bounds and the pure helpers wave B
// builds on: states and transitions, the two step kinds, write scopes, the accept hand-over,
// the new actions, events, MCP refusals and the S3 defaults.
import { describe, expect, it } from 'vitest';
import {
  ACCEPT_HANDOVER_DOORS,
  ACTION_NAMES,
  ACTIONS,
  AcceptHandoverSchema,
  acceptCommand,
  assertDoorHolds,
  CLI_ONLY_ACTIONS,
  NeedsYouRowSchema,
  repoOfOnboardUrl,
  V03_ACTION_ERRORS,
} from './actions.js';
import { ConfigViewSchema, unbuiltSpecParts } from './config.js';
import { ApiErrorBodySchema } from './errors.js';
import { ActorSchema, DOOR_AUTH_OUTCOMES, LOG_EVENTS, ownerActor, parseLogEntry, START_CHECKS } from './events.js';
import { CLAUDE_STEP_OPTIONS, S3_SETTINGS_MAY_LOAD_MID_RUN, STEP_TOOLS } from './harness.js';
import { MCP_AUTH_MODES, MCP_REFUSALS, MCP_SESSION_PATH, S3_DEFAULT_MCP_AUTH_MODE } from './mcp.js';
import { PACK_REFUSALS, TRIAGE_STDIN_PLACEHOLDER } from './pack.js';
import {
  controlBranch,
  FACTORY_FILES,
  FACTORY_LOCK_FILE,
  forbiddenClass,
  isHiddenTextScope,
  matchGlobWhole,
  OFFICIAL_PACK_PREFIX,
  onboardingReportPath,
  outsideWriteScope,
  programSpecPath,
  STEP_WRITE_SCOPE,
  specDir,
  specPath,
} from './paths.js';
import {
  ACCEPTABLE_ROUTES,
  canMoveItem,
  canMoveRun,
  ITEM_ROUTES,
  isAcceptableRoute,
  MAX_ATTEMPTS,
  RUN_TEXT_KINDS,
  TIER_REASONS,
  WAIT_KINDS,
} from './states.js';
import {
  BriefBodySchema,
  DraftBriefSchema,
  INPUT_KINDS,
  OnboardReportSchema,
  SpecOutputSchema,
  STEP_KINDS,
  STEP_LIMITS,
  STEP_OUTPUT_SCHEMAS,
  StepInputSchema,
  stepOutputJsonSchema,
} from './steps.js';

const KEY = 'ASF-9';
const spec = (over: Record<string, unknown> = {}) => ({
  status: 'spec',
  summary: 'A spec.',
  acceptance: ['It works.'],
  specs: [{ path: 'specs/ASF-9/SPEC.md', title: 'Spec', intent: 'Do it.', acceptance: ['It works.'] }],
  ...over,
});
const report = (over: Record<string, unknown> = {}) => ({
  level: 2,
  commands: [{ kind: 'test', command: 'npm test' }],
  baseline: { build: true, failing: 0, flaky: 1 },
  secretFindings: 0,
  gaps: ['No lint command.'],
  agentsMd: ['AGENTS.md', 'web/AGENTS.md'],
  ...over,
});

describe('states (v0.3 §5 states.ts)', () => {
  it('accepts every triage route, and onboard as the service route', () => {
    expect(ACCEPTABLE_ROUTES).toEqual(['direct', 'brief', 'spec', 'program']);
    expect(ITEM_ROUTES).toEqual(['direct', 'brief', 'spec', 'program', 'onboard']);
    for (const r of ITEM_ROUTES) expect(isAcceptableRoute(r), r).toBe(true);
    expect(isAcceptableRoute(null)).toBe(false);
    // Triage can never produce the service route.
    const draft = { route: 'onboard', title: 't', intent: 'i', acceptance: ['a'], questions: [] };
    expect(DraftBriefSchema.safeParse(draft).success).toBe(false);
    expect(BriefBodySchema.safeParse(draft).success).toBe(true);
  });
  it('a run goes back to the queue from running (requeue) and waiting (answer, accept); a parked item stays running', () => {
    // v0.8 adds `level` (identity 8); GH-143 adds `blocked`.
    expect(WAIT_KINDS).toEqual(['ci', 'review', 'answer', 'accept', 'level', 'blocked']);
    expect(canMoveRun('running', 'queued')).toBe(true);
    expect(canMoveRun('waiting', 'queued')).toBe(true);
    expect(canMoveItem('running', 'queued')).toBe(true);
    expect(canMoveRun('done', 'queued')).toBe(false);
    expect(canMoveRun('failed', 'queued')).toBe(false);
    expect(canMoveItem('in_review', 'queued')).toBe(false);
    expect(MAX_ATTEMPTS).toBe(3);
  });
  it('adds the text kinds and tier reasons', () => {
    expect(RUN_TEXT_KINDS).toEqual(expect.arrayContaining(['question', 'answer', 'onboard_report']));
    expect(TIER_REASONS.slice(-2)).toEqual(['program', 'onboarding']);
  });
});

describe('steps (v0.3 §5 steps.ts)', () => {
  it('adds spec and onboard as step and input kinds, each with an object JSON Schema', () => {
    // v0.8 agentic defence appends `scan`; v1.x appends `ask` and `context-review` (never replaces).
    expect(STEP_KINDS).toEqual([
      'triage',
      'build',
      'fix',
      'verify',
      'spec',
      'onboard',
      'ask',
      'scan',
      'context-review',
    ]);
    expect(INPUT_KINDS).toEqual(expect.arrayContaining(['spec', 'onboard']));
    for (const k of ['spec', 'onboard'] as const) {
      const s = stepOutputJsonSchema(k);
      expect(s.type, k).toBe('object');
      expect(s.additionalProperties, k).toBe(false);
    }
    expect(Object.keys(stepOutputJsonSchema('spec').properties as object).sort()).toEqual(
      ['acceptance', 'questions', 'specs', 'status', 'summary'].sort(),
    );
  });
  it('spec output: questions (1 to 5, each with a recommended answer) or a spec, never both', () => {
    const q = { text: 'Which page?', recommended: 'Home.' };
    expect(SpecOutputSchema.safeParse({ status: 'questions', questions: [q] }).success).toBe(true);
    expect(SpecOutputSchema.safeParse({ status: 'questions', questions: [] }).success).toBe(false);
    expect(SpecOutputSchema.safeParse({ status: 'questions', questions: Array(6).fill(q) }).success).toBe(false);
    expect(SpecOutputSchema.safeParse({ status: 'questions', questions: [{ text: 'x' }] }).success).toBe(false);
    expect(SpecOutputSchema.safeParse(spec()).success).toBe(true);
    expect(SpecOutputSchema.safeParse(spec({ questions: [q] })).success).toBe(false);
    expect(SpecOutputSchema.safeParse(spec({ specs: [] })).success).toBe(false);
    expect(SpecOutputSchema.safeParse(spec({ acceptance: Array(11).fill('a') })).success).toBe(false);
    const six = Array(6).fill(spec().specs[0]);
    expect(SpecOutputSchema.safeParse(spec({ specs: six })).success).toBe(false);
    for (const path of ['/etc/x', '../x', 'specs//x', 'specs\\x']) {
      expect(SpecOutputSchema.safeParse(spec({ specs: [{ ...spec().specs[0], path }] })).success, path).toBe(false);
    }
  });
  it('onboard report: fixed fields, bounded; a secret finding is a count; AGENTS.md paths only', () => {
    const R = STEP_OUTPUT_SCHEMAS.onboard;
    expect(R.safeParse(report()).success).toBe(true);
    expect(R.safeParse(report({ level: 3 })).success).toBe(false);
    expect(R.safeParse(report({ secretFindings: 'AKIA…' })).success).toBe(false);
    expect(R.safeParse(report({ gaps: Array(11).fill('g') })).success).toBe(false);
    expect(R.safeParse(report({ gaps: ['x'.repeat(STEP_LIMITS.onboardGap + 1)] })).success).toBe(false);
    expect(R.safeParse(report({ commands: [{ kind: 'test', command: 'x'.repeat(201) }] })).success).toBe(false);
    expect(R.safeParse(report({ commands: [{ kind: 'deploy', command: 'x' }] })).success).toBe(false);
    expect(R.safeParse(report({ agentsMd: ['README.md'] })).success).toBe(false);
    expect(R.safeParse(report({ agentsMd: ['AGENTS.md/x'] })).success).toBe(false);
    expect(R.safeParse(report({ extra: 1 })).success).toBe(false);
    expect(OnboardReportSchema).toBe(R);
  });
  it('spec and onboard inputs; build and verify may name the spec', () => {
    const brief = { title: 't', intent: 'i', acceptance: ['a'] };
    expect(
      StepInputSchema.safeParse({
        kind: 'spec',
        key: KEY,
        app: 'web',
        brief,
        specDir: specDir(KEY),
        route: 'spec',
        answers: [{ n: 1, question: 'Which page?', answer: 'x'.repeat(1000) }],
      }).success,
    ).toBe(true);
    expect(
      StepInputSchema.safeParse({
        kind: 'spec',
        key: KEY,
        app: 'web',
        brief,
        specDir: specDir(KEY),
        route: 'spec',
        answers: [{ n: 1, question: 'q', answer: 'x'.repeat(1001) }],
      }).success,
    ).toBe(false);
    expect(
      StepInputSchema.safeParse({
        kind: 'onboard',
        app: 'shop',
        repo: { owner: 'me', name: 'shop' },
        scriptsDir: '../harness/scripts',
        history: null,
      }).success,
    ).toBe(true);
    expect(
      StepInputSchema.safeParse({ kind: 'build', key: KEY, app: 'web', brief, specPath: specPath(KEY) }).success,
    ).toBe(true);
    expect(StepInputSchema.safeParse({ kind: 'build', key: KEY, app: 'web', brief, specPath: '../x' }).success).toBe(
      false,
    );
  });
  it('spec steps have no shell and fixed turns; onboard has build’s tools; both inside the closed option set', () => {
    expect(STEP_TOOLS.spec.tools).not.toContain('Bash');
    expect(STEP_TOOLS.spec.maxTurns).toBe(40);
    expect(STEP_TOOLS.onboard.tools).toEqual(STEP_TOOLS.build.tools);
    expect(STEP_TOOLS.spec.mcp && STEP_TOOLS.onboard.mcp).toBe(true);
    expect(Object.keys(CLAUDE_STEP_OPTIONS)).toContain('--allowedTools');
  });
});

describe('paths (v0.3 §5 paths.ts)', () => {
  it('names the spec folder, the spec, Program specs and the control branch', () => {
    expect(specDir(KEY)).toBe('specs/ASF-9');
    expect(specPath(KEY)).toBe('specs/ASF-9/SPEC.md');
    expect(programSpecPath(KEY, 2, 'checkout')).toBe('specs/ASF-9/2-checkout.md');
    expect(() => programSpecPath(KEY, 0, 'x')).toThrow();
    expect(() => programSpecPath(KEY, 1, '../x')).toThrow();
    expect(controlBranch(KEY, 'r1')).toBe('factory/ASF-9-r1-control');
    expect(onboardingReportPath('shop')).toBe('.factory/onboarding/shop/onboarding-report.md');
  });
  it('reads the lock with the other .factory files; official packs only by default', () => {
    expect(FACTORY_FILES).toContain(FACTORY_LOCK_FILE);
    expect(FACTORY_LOCK_FILE).toBe('.factory/factory.lock');
    expect(OFFICIAL_PACK_PREFIX).toBe('https://github.com/asf-packs/');
  });
  it('scans specs/** for hidden text', () => {
    expect(isHiddenTextScope('specs/ASF-9/SPEC.md')).toBe(true);
    expect(isHiddenTextScope('src/specs.ts')).toBe(false);
  });
  it('invariant 9 extended: write scopes, matched on the whole path', () => {
    // v0.8 agentic defence: `scan` writes nothing (every path outside its empty scope); v1.x: `ask`
    // writes nothing either, CUR's `context-review` context files only.
    expect(STEP_WRITE_SCOPE).toEqual({
      spec: ['specs/**'],
      onboard: ['AGENTS.md', '**/AGENTS.md', 'context/product.md', 'context/terms.md'],
      ask: [],
      scan: [],
      'context-review': ['AGENTS.md', '**/AGENTS.md', 'context/**/*.md'],
    });
    expect(outsideWriteScope('scan', 'README.md')).toBe(true);
    expect(outsideWriteScope('ask', 'README.md')).toBe(true);
    expect(outsideWriteScope('spec', 'specs/ASF-9/SPEC.md')).toBe(false);
    expect(outsideWriteScope('spec', 'specs/ASF-9/2-x.md')).toBe(false);
    for (const p of ['specs', 'src/specs/x.md', 'SPEC.md', 'README.md', '.github/workflows/ci.yml']) {
      expect(outsideWriteScope('spec', p), p).toBe(true);
    }
    expect(outsideWriteScope('onboard', 'AGENTS.md')).toBe(false);
    expect(outsideWriteScope('onboard', 'web/api/AGENTS.md')).toBe(false);
    // The context seed: two files at the root, nothing else under `context/`.
    expect(outsideWriteScope('onboard', 'context/product.md')).toBe(false);
    expect(outsideWriteScope('onboard', 'context/terms.md')).toBe(false);
    for (const p of ['context/security.md', 'context/decisions/a-1.md', 'web/context/product.md'])
      expect(outsideWriteScope('onboard', p), p).toBe(true);
    // A folder named like the allowed file is not the file (gitignore-style folder matching would allow it).
    for (const p of ['AGENTS.md/run.sh', 'a/AGENTS.md/x', 'AGENTS.md.bak', 'CLAUDE.md', '.github/workflows/ci.yml']) {
      expect(outsideWriteScope('onboard', p), p).toBe(true);
    }
    expect(outsideWriteScope('build', 'anything.ts')).toBe(false);
    expect(matchGlobWhole('specs/**', 'specs')).toBe(false);
    expect(matchGlobWhole('../x', 'x')).toBe(false);
    // The forbidden classes still apply inside a scope.
    expect(forbiddenClass('specs/.claude/settings.json', [])).toBe('harness-config');
  });
});

describe('actions (v0.3 §5 actions.ts, §3.8)', () => {
  it('invariant 13 extended: the door check refuses accept (and takeover) for mcp and slack, and nothing else', () => {
    const cliOnly: readonly string[] = CLI_ONLY_ACTIONS;
    // GH-115 part 3: `adjust` and `cancel` are the CLI's and the console's only, until parts 4 and 5.
    expect(cliOnly).toEqual(['accept', 'takeover', 'adjust', 'cancel']);
    for (const door of ['mcp', 'slack'] as const) {
      for (const n of CLI_ONLY_ACTIONS) {
        expect(() => assertDoorHolds(door, n)).toThrow(expect.objectContaining({ code: 'forbidden', rule: 'door' }));
      }
      for (const n of ACTION_NAMES.filter((x) => !cliOnly.includes(x))) {
        expect(() => assertDoorHolds(door, n)).not.toThrow();
      }
    }
    expect(() => assertDoorHolds('cli', 'accept')).not.toThrow();
    expect(() => assertDoorHolds('cli', 'takeover')).not.toThrow();
  });
  it('accept hands over on MCP and Slack: summary fields and the CLI command only', () => {
    expect(ACCEPT_HANDOVER_DOORS).toEqual(['mcp', 'slack']);
    expect(acceptCommand(KEY)).toBe('factory accept ASF-9');
    expect(() => acceptCommand('ASF-9; rm -rf /')).toThrow();
    const h = { key: KEY, title: 'Add a page', route: 'spec', criteria: 2, questions: 0, command: acceptCommand(KEY) };
    expect(AcceptHandoverSchema.safeParse(h).success).toBe(true);
    expect(AcceptHandoverSchema.safeParse({ ...h, intent: 'the brief' }).success).toBe(false);
    expect(AcceptHandoverSchema.safeParse({ ...h, command: 'factory accept ASF-9 --yes' }).success).toBe(false);
    expect(AcceptHandoverSchema.safeParse({ ...h, title: 'x'.repeat(81) }).success).toBe(false);
    expect(AcceptHandoverSchema.safeParse({ ...h, route: 'onboard' }).success).toBe(true);
  });
  it('answer takes texts or the recommended answer, at most five, each text ≤ 1000', () => {
    const I = ACTIONS.answer.input;
    expect(
      I.safeParse({
        key: KEY,
        answers: [
          { n: 1, text: 'x' },
          { n: 2, recommended: true },
        ],
      }).success,
    ).toBe(true);
    expect(I.safeParse({ key: KEY, answers: [] }).success).toBe(false);
    expect(I.safeParse({ key: KEY, answers: [{ n: 1, text: 'x'.repeat(1001) }] }).success).toBe(false);
    expect(I.safeParse({ key: KEY, answers: [{ n: 6, text: 'x' }] }).success).toBe(false);
    expect(I.safeParse({ key: KEY, answers: [{ n: 1, recommended: false }] }).success).toBe(false);
    expect(I.safeParse({ key: KEY, answers: [{ n: 1, text: 'x', recommended: true }] }).success).toBe(false);
    expect(ACTIONS.answer.mutates).toBe(true);
  });
  it('onboard takes an HTTPS GitHub repo URL and a new app name', () => {
    const I = ACTIONS.onboard.input;
    expect(I.safeParse({ repo: 'https://github.com/me/shop', name: 'shop' }).success).toBe(true);
    for (const repo of [
      'http://github.com/me/shop',
      'https://github.com/me/shop.git',
      'https://user:pw@github.com/me/shop',
      'https://github.com/me/shop/tree/main',
      'https://evil.example/me/shop',
      'git@github.com:me/shop',
    ]) {
      expect(I.safeParse({ repo, name: 'shop' }).success, repo).toBe(false);
    }
    expect(repoOfOnboardUrl('https://github.com/me/shop')).toEqual({ owner: 'me', name: 'shop' });
    expect(repoOfOnboardUrl('https://github.com/me/shop.git')).toBeNull();
  });
  it('getStepInput takes an optional key and has an HTTP path', () => {
    expect(ACTIONS.getStepInput.input.safeParse({}).success).toBe(true);
    expect(ACTIONS.getStepInput.input.safeParse({ key: KEY }).success).toBe(true);
    expect(ACTIONS.getStepInput.input.safeParse({ key: 'nope' }).success).toBe(false);
  });
  it('a question row carries the key and a count, never text', () => {
    const row = {
      kind: 'question',
      id: 'question:r:3',
      key: KEY,
      app: 'web',
      runId: '00000000-0000-4000-8000-000000000001',
      count: 3,
      expiresAt: '2026-12-15T00:00:00Z',
    };
    expect(NeedsYouRowSchema.safeParse(row).success).toBe(true);
    expect(NeedsYouRowSchema.safeParse({ ...row, questions: ['Which page?'] }).success).toBe(false);
    expect(NeedsYouRowSchema.safeParse({ ...row, count: 6 }).success).toBe(false);
  });
  it('every new refusal rule is a valid ApiError rule with its code', () => {
    for (const [rule, code] of Object.entries(V03_ACTION_ERRORS)) {
      expect(ApiErrorBodySchema.safeParse({ error: { code, rule, message: 'refused' } }).success, rule).toBe(true);
    }
    expect(Object.keys(V03_ACTION_ERRORS).sort()).toEqual(
      ['answers-incomplete', 'app-exists', 'not-requester', 'not-waiting', 'repo-not-installed'].sort(),
    );
  });
  it('the config view takes the pack and the OAuth issuer, and still parses an older answer', () => {
    const base = {
      controlRepo: { owner: 'me', name: 'ctl' },
      owner: { login: 'me', id: 1 },
      appliedCommit: null,
      lastFailedCommit: null,
      problems: [],
      apps: [{ name: 'web', repo: { owner: 'me', name: 'ctl' }, url: 'https://github.com/me/ctl' }],
      runner: null,
      lanes: null,
      dailyRunCap: 10,
      paused: false,
      session: { kitText: 'k', mcpUrl: 'http://127.0.0.1:7462/mcp' },
    };
    expect(ConfigViewSchema.safeParse(base).success).toBe(true);
    const v03 = {
      ...base,
      apps: [{ ...base.apps[0], triggers: ['request'] }],
      pack: { ref: 'v0.3.0', commit: 'a'.repeat(40), contentHash: `sha256:${'b'.repeat(64)}` },
      oauth: { issuer: 'https://github.com/login/oauth' },
    };
    expect(ConfigViewSchema.safeParse(v03).success).toBe(true);
    expect(ConfigViewSchema.safeParse({ ...v03, pack: { ...v03.pack, contentHash: 'b'.repeat(64) } }).success).toBe(
      false,
    );
    expect(ConfigViewSchema.safeParse({ ...v03, pack: null, oauth: null }).success).toBe(true);
    // GH-107: the pack's git URL and path are optional strings; without them the view still parses.
    const linked = { ...v03, pack: { ...v03.pack, git: 'https://github.com/asf-packs/factory', path: 'packs/core' } };
    expect(ConfigViewSchema.parse(linked).pack).toEqual(linked.pack);
    expect(ConfigViewSchema.safeParse({ ...v03, pack: { ...v03.pack, git: 'https://github.com/x/y' } }).success).toBe(
      true,
    );
    expect(ConfigViewSchema.safeParse({ ...v03, pack: { ...v03.pack, path: 'packs/core' } }).success).toBe(true);
    expect(ConfigViewSchema.safeParse({ ...v03, pack: { ...v03.pack, git: 1 } }).success).toBe(false);
    expect(ConfigViewSchema.safeParse({ ...v03, pack: { ...v03.pack, path: '' } }).success).toBe(false);
  });
});

describe('events (v0.3 §5 events.ts)', () => {
  const base = { workItemId: null, runId: null, stepId: null, decision: 'ok', reason: null, actor: 'service' } as const;
  it('the owner acts through the MCP door too; other actors are refused', () => {
    expect(ownerActor(7, 'mcp')).toBe('owner:7@mcp');
    expect(ActorSchema.safeParse('owner:7@mcp').success).toBe(true);
    expect(ActorSchema.safeParse('owner:7@web').success).toBe(false);
  });
  it('adds the nine events, numbers and codes only', () => {
    for (const e of [
      'run.parked',
      'run.answered',
      'brief.changed',
      'run.requeued',
      'pack.applied',
      'pack.refused',
      'onboard.published',
      'program.spawned',
      'door.auth',
      'session.takeover',
    ]) {
      expect(Object.keys(LOG_EVENTS), e).toContain(e);
    }
    const ok = (event: string, data: unknown) =>
      expect(() => parseLogEntry({ ...base, event, data } as never), event).not.toThrow();
    const bad = (event: string, data: unknown) =>
      expect(() => parseLogEntry({ ...base, event, data } as never), event).toThrow();
    ok('run.parked', { count: 3 });
    bad('run.parked', { count: 3, questions: ['Which page?'] });
    bad('run.parked', { count: 6 });
    ok('run.answered', { count: 2 });
    ok('brief.changed', { version: 2 });
    ok('run.requeued', { attempt: 1, fromSha: null });
    ok('run.requeued', { attempt: 3, fromSha: 'c'.repeat(40) });
    bad('run.requeued', { attempt: 4, fromSha: null });
    ok('pack.applied', { commit: 'a'.repeat(40) });
    for (const check of PACK_REFUSALS) ok('pack.refused', { check });
    bad('pack.refused', { check: 'because' });
    ok('onboard.published', { controlPr: 3, appPr: 4, level: 2 });
    bad('onboard.published', { controlPr: 3, appPr: 4, level: 3 });
    ok('program.spawned', { count: 3 });
    for (const outcome of DOOR_AUTH_OUTCOMES) ok('door.auth', { door: 'mcp', outcome });
    bad('door.auth', { door: 'mcp', outcome: 'ok', login: 'someone' });
  });
  it('adds the start checks lock and agents-md', () => {
    expect(START_CHECKS).toEqual(expect.arrayContaining(['lock', 'agents-md']));
  });
});

describe('MCP, packs and spike S3 defaults', () => {
  it('adds the MCP refusals and the /session path', () => {
    expect(MCP_REFUSALS).toEqual(expect.arrayContaining(['not-owner', 'session-token-retired', 'bad-origin']));
    expect(MCP_SESSION_PATH).toBe('/session');
  });
  it('S3 has not run: the safer outcome is the default for both questions', () => {
    expect(S3_SETTINGS_MAY_LOAD_MID_RUN).toBe(true);
    expect(MCP_AUTH_MODES).toEqual(['direct', 'proxy']);
    expect(S3_DEFAULT_MCP_AUTH_MODE).toBe('direct');
  });
  it('the triage stdin template has one fixed placeholder', () => {
    expect(TRIAGE_STDIN_PLACEHOLDER).toBe('{{request}}');
  });
  it('unbuilt SpecApi parts fail closed', () => {
    const p = unbuiltSpecParts();
    expect(() => p.readLock(null)).toThrow(/not built/);
    expect(() => p.treeHash([])).toThrow(/not built/);
  });
});
