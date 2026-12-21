// v1.x waves 2 and 3 contracts (V1x contracts design D1, D3, D5, §4, §5): CHT, CUR, SEC, MAP and
// PRS. Every addition is absent by default, fails closed when malformed, and leaves what a v0.8
// install serves unchanged: no served action, no step's `--json-schema`, no served tool (inv-X-1).
import { describe, expect, it } from 'vitest';
import {
  ACTION_NAMES,
  ACTIONS,
  doorHolds,
  HTTP_ACTION_NAMES,
  OPTIONAL_ACTION_NAMES,
  OPTIONAL_ACTIONS,
  TEAM_CHAT_INPUTS,
} from './actions.js';
import { AskInputSchema } from './ask.js';
import {
  CHAT_PATHS,
  ChatLinkCodeOutputSchema,
  chatUserKey,
  ExternalStatusViewSchema,
  FAILED_REASONS,
  STATUS_WORDS,
  TEAM_BOT_SCOPES,
  TEAM_HISTORY_SCOPES,
  teamBotScopes,
} from './chat.js';
import { CandidateSchema, ContextReviewInputSchema, CURATOR_AGENT } from './context-review.js';
import { CHAT_CREDENTIAL_KINDS, ChatDeployConfigSchema, SERVICE_SECRET_KINDS } from './deploy.js';
import { ChatUserKeySchema } from './door.js';
import { BRIEF_REFUSAL_CHECKS, LOG_EVENTS, PUBLISH_CHECKS, START_CHECKS } from './events.js';
import { EXPORT_MAP } from './export.js';
import { RAISE_STEP_KINDS, SANDBOX_TOOLS_BY_KIND, STEP_TOOLS } from './harness.js';
import { PAGE_KINDS } from './launch.js';
import { mask } from './mask.js';
import { ADD_ON_PACKS, isAddOnPack, LockedPackEntrySchema } from './pack.js';
import { outsideWriteScope, STEP_WRITE_SCOPE } from './paths.js';
import { AlertRaiseInputSchema, EVIDENCE_KINDS, EvidenceSchema, RaiseInputSchema } from './raise.js';
import { isInternalRedactorHost, maskRedactor, PresidioRedactorConfigSchema, REDACT_FIELDS } from './redactor.js';
import { SCRIPT_MONITOR_ALERT_FIELDS, ScriptAlertFieldsSchema, scriptRaiseKey } from './script-monitor.js';
import { MAX_CROSS_APP_LEGS } from './states.js';
import {
  BriefBodySchema,
  DraftBriefSchema,
  STEP_KINDS,
  STEP_OUTPUT_SCHEMAS,
  StepInputSchema,
  stepOutputJsonSchema,
} from './steps.js';

const SHA = 'c'.repeat(40);
const raise = {
  app: 'shop',
  title: 'Script x changed',
  text: 'A guess from metadata.',
  dedupeKey: 'script:x#ab',
  private: false,
};

describe('PRS (D1): one Redactor contract in api', () => {
  it('maskRedactor never fails and returns a fixed point of mask', async () => {
    const r = await maskRedactor.redact({ field: 'request.text', text: 'mail ana@example.com' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(mask(r.text)).toBe(r.text);
  });

  it('DeployConfig.redactor: closed field list, at least one, http(s) without credentials', () => {
    const ok = {
      kind: 'presidio',
      url: 'http://presidio-analyzer:3000',
      fields: { 'request.text': { entities: ['PERSON'] } },
    };
    expect(PresidioRedactorConfigSchema.safeParse(ok).success).toBe(true);
    expect(REDACT_FIELDS).toEqual(['request.text', 'item.title', 'item.body', 'shadow.text']);
    for (const bad of [
      { ...ok, fields: {} },
      { ...ok, fields: { 'no.such-field': { entities: ['PERSON'] } } },
      { ...ok, url: 'http://u:p@presidio:3000' },
      { ...ok, extra: true },
      // Wave 1 fix (security review 6, PRS-3): never a public host, whatever the scheme.
      { ...ok, url: 'http://third-party.example' },
      { ...ok, url: 'https://presidio.example.com' },
      { ...ok, url: 'http://8.8.8.8:3000' },
      { ...ok, url: 'http://[2001:db8::1]:3000' },
      { ...ok, anonymizerUrl: 'https://anon.example.org' },
    ]) {
      expect(PresidioRedactorConfigSchema.safeParse(bad).success).toBe(false);
    }
    for (const url of [
      'http://127.0.0.1:5002',
      'http://10.1.2.3:3000',
      'http://172.20.0.5:3000',
      'http://192.168.1.9:3000',
      'http://[::1]:3000',
      'http://[fd00::5]:3000',
      'http://presidio.internal:3000',
      'http://presidio-analyzer.local',
    ]) {
      expect(PresidioRedactorConfigSchema.safeParse({ ...ok, url }).success, url).toBe(true);
    }
    expect(isInternalRedactorHost('172.32.0.1')).toBe(false);
  });
});

describe('CHT: the team door', () => {
  const chat = {
    kind: 'slack',
    workspace: 'T0TEAM001',
    install: { oauthClient: 'slack-client', botToken: 'slack-bot', appToken: 'slack-app' },
  };

  it('DeployConfig.chat names registry entries of the three Slack kinds, never a token', () => {
    expect(ChatDeployConfigSchema.safeParse(chat).success).toBe(true);
    expect(
      Object.values(CHAT_CREDENTIAL_KINDS).every((k) => (SERVICE_SECRET_KINDS as readonly string[]).includes(k)),
    ).toBe(true);
    const token = { ...chat, install: { ...chat.install, botToken: 'xoxb-1234-abcd' } };
    expect(ChatDeployConfigSchema.safeParse(token).success).toBe(false);
    expect(ChatDeployConfigSchema.safeParse({ ...chat, channels: ['D0DM00001'] }).success).toBe(false);
    expect(CHAT_PATHS.installCallback).toBe('/chat/install/callback');
  });

  it('chatUser is on the team inputs only, never on the served catalogue; the team actions are optional, slack only', () => {
    expect(chatUserKey({ workspace: 'T0TEAM001', user: 'U0ALICE01' })).toBe('T0TEAM001:U0ALICE01');
    expect(ChatUserKeySchema.safeParse('U0ALICE01').success).toBe(false);
    // Wave 1 fix (correctness review 2): the default doors' schemas and MCP tools stay v0.8's.
    for (const n of ['request', 'status', 'needsYou'] as const) {
      expect(Object.keys((ACTIONS[n].input as unknown as { shape: object }).shape)).not.toContain('chatUser');
      expect(Object.keys(TEAM_CHAT_INPUTS[n].shape)).toContain('chatUser');
    }
    // NP-D1b (L4): the chat door takes no design (its handler passes the text only); refused, not dropped.
    const chatUser = 'T0TEAM001:U0ALICE01';
    expect(TEAM_CHAT_INPUTS.request.safeParse({ app: 'web', text: 'x', chatUser }).success).toBe(true);
    const withDesign = TEAM_CHAT_INPUTS.request.safeParse({
      app: 'web',
      text: 'x',
      chatUser,
      design: { kind: 'html', body: '<p>hi</p>' },
    });
    expect(withDesign.success).toBe(false);
    expect(withDesign.error?.issues.map((i) => i.path.join('.'))).toEqual(['design']);
    expect(
      ACTIONS.request.input.safeParse({ app: 'web', text: 'x', design: { kind: 'html', body: '<p>hi</p>' } }).success,
    ).toBe(true);
    expect(AskInputSchema.safeParse({ question: 'why?', chatUser: 'T0TEAM001:U0ALICE01' }).success).toBe(false);
    expect(TEAM_CHAT_INPUTS.ask.safeParse({ question: 'why?', chatUser: 'T0TEAM001:U0ALICE01' }).success).toBe(true);
    expect(TEAM_CHAT_INPUTS.ask.safeParse({ question: 'why?' }).success).toBe(false);
    for (const n of ['chatWhoami', 'chatLinkCode', 'chatUnlink'] as const) {
      expect(OPTIONAL_ACTIONS[n].doors).toEqual(['slack']);
      expect(ACTION_NAMES as readonly string[]).not.toContain(n);
    }
    expect(OPTIONAL_ACTIONS.externalStatus.doors).toEqual(['mcp']);
    expect(OPTIONAL_ACTION_NAMES).toContain('externalStatus');
    expect(HTTP_ACTION_NAMES.some((n) => ACTIONS[n].path.startsWith('/v1/chat'))).toBe(false);
    expect(doorHolds('slack', 'request')).toBe(true);
  });

  it('a link code is the readable 10-symbol shape; the external view holds a key and one of six words', () => {
    expect(ChatLinkCodeOutputSchema.safeParse({ code: 'AB3DE-FG7HJ', expiresAt: '2026-12-01T10:00:00Z' }).success).toBe(
      true,
    );
    expect(STATUS_WORDS).toEqual(['queued', 'accepted', 'in review', 'done', 'declined', 'failed']);
    const ok = (item: object) => ExternalStatusViewSchema.safeParse({ view: 'external', items: [item] }).success;
    expect(ok({ key: 'ASF-1', word: 'done', title: 'x' })).toBe(false);
  });

  it('decision 64: `failed` carries exactly one fixed reason category, and only `failed` does', () => {
    const ok = (item: object) => ExternalStatusViewSchema.safeParse({ view: 'external', items: [item] }).success;
    for (const reason of FAILED_REASONS) expect(ok({ key: 'ASF-1', word: 'failed', reason })).toBe(true);
    expect(ok({ key: 'ASF-1', word: 'failed' })).toBe(false);
    expect(ok({ key: 'ASF-1', word: 'failed', reason: 'checks' })).toBe(false);
    expect(ok({ key: 'ASF-1', word: 'failed', reason: 'npm test failed in src/pay.ts' })).toBe(false);
    expect(ok({ key: 'ASF-1', word: 'failed', reason: 'over limit', log: 'x' })).toBe(false);
    expect(ok({ key: 'ASF-1', word: 'declined', reason: 'over limit' })).toBe(false);
  });

  it('decision 65: the team app asks for minimal scopes with history off, and history scopes only when on', () => {
    expect(teamBotScopes(false)).toEqual([...TEAM_BOT_SCOPES]);
    expect(
      (TEAM_BOT_SCOPES as readonly string[]).some((s) => s.endsWith(':history') || s === 'app_mentions:read'),
    ).toBe(false);
    expect(teamBotScopes(true)).toEqual([
      'app_mentions:read',
      'channels:history',
      'chat:write',
      'commands',
      'groups:history',
      'im:write',
      'users:read',
    ]);
    expect(teamBotScopes(true)).not.toContain('im:history');
    expect(TEAM_HISTORY_SCOPES).not.toContain('mpim:history');
  });

  it('chat.linked and chat.unlinked carry nothing and are not exported', () => {
    expect(LOG_EVENTS['chat.linked'].safeParse({}).success).toBe(true);
    expect(LOG_EVENTS['chat.linked'].safeParse({ person: 'x' }).success).toBe(false);
    expect(EXPORT_MAP['chat.linked']).toBeNull();
    expect(EXPORT_MAP['chat.unlinked']).toBeNull();
  });
});

describe('CUR (D3): context-review', () => {
  const input = {
    kind: 'context-review',
    agent: CURATOR_AGENT,
    lane: 'context',
    repo: 'control',
    commit: SHA,
    now: '2026-12-01T09:00:00Z',
    limits: { maxChangedLines: 20, maxOpenPRs: 1, filesPerProposal: 1 },
    counts: {},
    findings: [{ code: 'overdue', path: 'context/a.md', staleAfter: null }],
    selected: null,
  };

  it('appended; reads only; no raise; writes context files only', () => {
    expect(STEP_KINDS.at(-1)).toBe('context-review');
    expect(STEP_TOOLS['context-review'].tools).toEqual(['Read', 'Grep', 'Glob']);
    expect(SANDBOX_TOOLS_BY_KIND['context-review']).toEqual(['read']);
    expect(RAISE_STEP_KINDS as readonly string[]).not.toContain('context-review');
    expect(STEP_WRITE_SCOPE['context-review']).toEqual(['AGENTS.md', '**/AGENTS.md', 'context/**/*.md']);
    expect(outsideWriteScope('context-review', 'context/a.md')).toBe(false);
    expect(outsideWriteScope('context-review', 'context/data/orders.md')).toBe(false);
    expect(outsideWriteScope('context-review', 'apps/web/AGENTS.md')).toBe(false);
    expect(outsideWriteScope('context-review', 'src/x.ts')).toBe(true);
    // Wave 1 fix (security review 7): no `context/` folder elsewhere, and Markdown only.
    expect(outsideWriteScope('context-review', 'src/context/db.ts')).toBe(true);
    expect(outsideWriteScope('context-review', 'src/context/notes.md')).toBe(true);
    expect(outsideWriteScope('context-review', 'context/run.sh')).toBe(true);
    expect(STEP_OUTPUT_SCHEMAS['context-review']).toBe(CandidateSchema);
    expect(stepOutputJsonSchema('context-review').type).toBe('object');
  });

  it('CUR-1: the input is strict, with no field for text', () => {
    expect(StepInputSchema.safeParse(input).success).toBe(true);
    expect(ContextReviewInputSchema.safeParse({ ...input, note: 'file text' }).success).toBe(false);
    const prose = { ...input, findings: [{ code: 'overdue', path: 'context/a b.md', staleAfter: null }] };
    expect(ContextReviewInputSchema.safeParse(prose).success).toBe(false);
  });
});

describe('SEC: alert evidence, the fields, the fifth page', () => {
  it('the served raise tool keeps v0.8’s evidence kinds; only the alert-lane input admits `alert`', () => {
    expect(EVIDENCE_KINDS).toEqual(['command', 'run', 'quote', 'alert']);
    const alert = { ...raise, evidence: { kind: 'alert', alertId: 'sm.x.1' } };
    expect(RaiseInputSchema.safeParse(alert).success).toBe(false);
    expect(AlertRaiseInputSchema.safeParse(alert).success).toBe(true);
    expect(EvidenceSchema.safeParse(alert.evidence).success).toBe(true);
    expect(scriptRaiseKey('x', 'ab')).toBe('script:x#ab');
  });

  it('the script-monitor fields: nine, all required, strict', () => {
    const f = {
      script: 'analytics',
      old_hash: 'a'.repeat(64),
      new_hash: 'b'.repeat(64),
      sensor_run: '9',
      pr: 1,
      old_bytes: 1,
      new_bytes: 2,
      new_host: false,
      critical: false,
    };
    expect(Object.keys(SCRIPT_MONITOR_ALERT_FIELDS)).toHaveLength(9);
    expect(ScriptAlertFieldsSchema.safeParse(f).success).toBe(true);
    expect(ScriptAlertFieldsSchema.safeParse({ ...f, diff: 'x' }).success).toBe(false);
    expect(ScriptAlertFieldsSchema.safeParse({ ...f, new_host: 'yes' }).success).toBe(false);
  });

  it('PAGE_KINDS gains alert.raise, the fifth (v0.8 agentic defence then adds security.fix)', () => {
    expect(PAGE_KINDS).toHaveLength(6);
    expect(PAGE_KINDS.slice(-2)).toEqual(['alert.raise', 'security.fix']);
  });
});

describe('D5: add-on packs', () => {
  it('security and new-product; a pin parses as a lock entry', () => {
    // AU-19 appends `visual` (never reordered: the lock writes entries in this order).
    expect(ADD_ON_PACKS).toEqual(['security', 'new-product', 'visual']);
    expect(isAddOnPack('core')).toBe(false);
    const pin = {
      git: 'https://github.com/asf-packs/security',
      ref: 'v1.0.0',
      commit: SHA,
      contentHash: `sha256:${'d'.repeat(64)}`,
    };
    expect(LockedPackEntrySchema.safeParse(pin).success).toBe(true);
    expect(LockedPackEntrySchema.safeParse({ ...pin, ref: 'main' }).success).toBe(false);
  });
});

describe('MAP: checks, events, the plan on the brief', () => {
  it('appended checks; events not exported', () => {
    expect(START_CHECKS.slice(-3)).toEqual(['reader-unavailable', 'environment-missing', 'cross-app-plan']);
    expect(PUBLISH_CHECKS.at(-1)).toBe('outside-app');
    // GH-115 part 2 appends the console door's three checks after it.
    expect(BRIEF_REFUSAL_CHECKS.slice(-4)).toEqual(['cross-app-plan', 'door-off', 'bad-nonce', 'stale-proof']);
    for (const e of ['crossapp.planned', 'crossapp.leg', 'crossapp.flagged'] as const) expect(EXPORT_MAP[e]).toBeNull();
    expect(LOG_EVENTS['crossapp.planned'].safeParse({ legs: MAX_CROSS_APP_LEGS + 1 }).success).toBe(false);
  });

  it('crossApp rides on the brief body, never on triage’s output (its --json-schema is v0.8’s)', () => {
    expect(Object.keys(DraftBriefSchema.shape)).not.toContain('crossApp');
    expect(JSON.stringify(stepOutputJsonSchema('triage'))).not.toContain('crossApp');
    const body = {
      route: 'direct',
      title: 't',
      intent: 'i',
      acceptance: ['a'],
      questions: [],
      crossApp: { legs: [{ apps: ['api'], phase: 'expand' }] },
    };
    expect(BriefBodySchema.safeParse(body).success).toBe(true);
    expect(BriefBodySchema.safeParse({ ...body, crossApp: { legs: [] } }).success).toBe(false);
  });
});
