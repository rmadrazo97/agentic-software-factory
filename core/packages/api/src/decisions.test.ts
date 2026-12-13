// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): the catalogue entries of `adjust` and
// `cancel`, the console door's `answer`, and the run-log rows of the owner's decisions.
import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  ADJUST_NOTE_MAX,
  actionInputSchema,
  CANCEL_DEFAULT_REASON,
  CONSOLE_ACTIONS,
  doorHolds,
  MCP_ACTION_NAMES,
  OWNER_DECISION_ACTIONS,
} from './actions.js';
import { BRIEF_REFUSAL_CHECKS, DECISION_REFUSAL_CHECKS, LOG_EVENTS } from './events.js';

const SHA = 'a'.repeat(64);
const NONCE = 'N'.repeat(43);

describe('GH-115 part 3: adjust, cancel and answer in the catalogue', () => {
  it('adjust and cancel are held by the CLI and the console only, with no MCP tool', () => {
    for (const n of ['adjust', 'cancel'] as const) {
      expect([...ACTIONS[n].doors].sort(), n).toEqual(['cli', 'console']);
      expect(ACTIONS[n].mcpTool, n).toBeNull();
      expect(ACTIONS[n].mutates, n).toBe(true);
      expect(doorHolds('mcp', n), n).toBe(false);
      expect(doorHolds('slack', n), n).toBe(false);
      expect(MCP_ACTION_NAMES).not.toContain(n);
    }
    expect(ACTIONS.adjust.path).toBe('/v1/adjust');
    expect(ACTIONS.cancel.path).toBe('/v1/cancel');
  });

  it('the console door holds answer, adjust and cancel; answer stays on every door', () => {
    for (const n of OWNER_DECISION_ACTIONS) {
      expect(CONSOLE_ACTIONS as readonly string[]).toContain(n);
      expect(doorHolds('console', n), n).toBe(true);
      expect(doorHolds('cli', n), n).toBe(true);
    }
    expect([...ACTIONS.answer.doors].sort()).toEqual(['cli', 'console', 'mcp', 'slack']);
  });

  it('adjust takes the accept form (typed key, version, hash, answers, user token) or the triage form', () => {
    const accept = {
      key: 'ASF-9',
      mode: 'accept',
      confirmKey: 'ASF-9',
      version: 2,
      sha256: SHA,
      answers: [{ n: 1, text: 'Use the existing flag' }],
      userToken: 'ghu_x',
    };
    expect(ACTIONS.adjust.input.safeParse(accept).success).toBe(true);
    // The nonce and the sign-in time are the console's own: only its input takes them.
    const consoleAccept = { ...accept, nonce: NONCE, signedInAt: '2026-12-12T10:00:00.000Z' };
    expect(ACTIONS.adjust.input.safeParse(consoleAccept).success).toBe(false);
    expect(ACTIONS.adjust.consoleInput.safeParse(consoleAccept).success).toBe(true);
    expect(ACTIONS.adjust.consoleInput.safeParse(accept).success).toBe(true);
    // The accept form needs the user token, the typed key and at least one answer.
    const { userToken: _t, ...noToken } = accept;
    expect(ACTIONS.adjust.input.safeParse(noToken).success).toBe(false);
    const { confirmKey: _k, ...noKey } = accept;
    expect(ACTIONS.adjust.input.safeParse(noKey).success).toBe(false);
    expect(ACTIONS.adjust.input.safeParse({ ...accept, answers: [] }).success).toBe(false);
    expect(ACTIONS.adjust.input.safeParse({ ...accept, answers: [{ n: 1, text: '' }] }).success).toBe(false);

    const triage = { key: 'ASF-9', mode: 'triage', version: 2, note: 'Keep the old output too' };
    expect(ACTIONS.adjust.input.safeParse(triage).success).toBe(true);
    const proof = { nonce: NONCE, userToken: 't', signedInAt: '2026-12-12T10:00:00.000Z' };
    expect(ACTIONS.adjust.input.safeParse({ ...triage, ...proof }).success).toBe(false);
    expect(ACTIONS.adjust.consoleInput.safeParse({ ...triage, ...proof }).success).toBe(true);
    expect(ACTIONS.adjust.input.safeParse({ ...triage, note: '' }).success).toBe(false);
    expect(ACTIONS.adjust.input.safeParse({ ...triage, note: 'x'.repeat(ADJUST_NOTE_MAX) }).success).toBe(true);
    expect(ACTIONS.adjust.input.safeParse({ ...triage, note: 'x'.repeat(ADJUST_NOTE_MAX + 1) }).success).toBe(false);
    expect(ADJUST_NOTE_MAX).toBe(2000);
    // No mixing of the two forms.
    expect(ACTIONS.adjust.input.safeParse({ ...triage, answers: accept.answers }).success).toBe(false);

    expect(ACTIONS.adjust.output.safeParse({ key: 'ASF-9', state: 'created' }).success).toBe(true);
    expect(
      ACTIONS.adjust.output.safeParse({ key: 'ASF-9', runId: '0b1e5c3a-7d2f-4e8a-9c61-5f0a2b3c4d5e', state: 'queued' })
        .success,
    ).toBe(true);
  });

  it('cancel takes a key, an optional person reason and (console only) the console proof; it answers cancelled', () => {
    expect(ACTIONS.cancel.input.safeParse({ key: 'ASF-9' }).success).toBe(true);
    expect(ACTIONS.cancel.input.safeParse({ key: 'ASF-9', reason: 'duplicate' }).success).toBe(true);
    expect(ACTIONS.cancel.input.safeParse({ key: 'ASF-9', reason: 'expired' }).success).toBe(false);
    const proofed = { key: 'ASF-9', nonce: NONCE, userToken: 't', signedInAt: '2026-12-12T10:00:00.000Z' };
    expect(ACTIONS.cancel.input.safeParse(proofed).success).toBe(false);
    expect(ACTIONS.cancel.consoleInput.safeParse(proofed).success).toBe(true);
    expect(ACTIONS.cancel.consoleInput.safeParse({ key: 'ASF-9', reason: 'expired' }).success).toBe(false);
    expect(CANCEL_DEFAULT_REASON).toBe('not-worth-it');
    expect(ACTIONS.cancel.output.safeParse({ key: 'ASF-9', state: 'cancelled' }).success).toBe(true);
    expect(ACTIONS.cancel.output.safeParse({ key: 'ASF-9', state: 'merged' }).success).toBe(false);
  });

  it('answer takes the console proof as optional fields on the console door only', () => {
    const base = { key: 'ASF-9', answers: [{ n: 1, text: 'yes' }] };
    const proof = { nonce: NONCE, userToken: 't', signedInAt: '2026-12-12T10:00:00.000Z' };
    expect(ACTIONS.answer.input.safeParse(base).success).toBe(true);
    // The input every other door (and the MCP tool's listed schema) uses holds none of the proof.
    for (const [f, v] of Object.entries(proof)) {
      expect(ACTIONS.answer.input.safeParse({ ...base, [f]: v }).success, f).toBe(false);
    }
    expect(ACTIONS.answer.consoleInput.safeParse(base).success).toBe(true);
    expect(ACTIONS.answer.consoleInput.safeParse({ ...base, ...proof }).success).toBe(true);
    expect(ACTIONS.answer.consoleInput.safeParse({ ...base, nonce: 'short' }).success).toBe(false);
    // The door picks the schema: the console's own, else the listed one.
    for (const door of ['cli', 'mcp', 'slack'] as const)
      expect(actionInputSchema('answer', door)).toBe(ACTIONS.answer.input);
    expect(actionInputSchema('answer', 'console')).toBe(ACTIONS.answer.consoleInput);
  });
});

describe('GH-115 part 3: the run-log rows of the decisions', () => {
  it('decision.refused names the action and the check; before the token check it is unverified with the door', () => {
    const refused = LOG_EVENTS['decision.refused'];
    for (const action of ['adjust', 'cancel', 'answer']) {
      expect(refused.safeParse({ action, check: 'not-owner' }).success, action).toBe(true);
    }
    expect(refused.safeParse({ action: 'accept', check: 'not-owner' }).success).toBe(false);
    expect(refused.safeParse({ action: 'cancel', check: 'bad-nonce', unverified: true, door: 'console' }).success).toBe(
      true,
    );
    // Every accept check is a decision check (an adjust in accept mode runs them all).
    for (const c of BRIEF_REFUSAL_CHECKS) expect(DECISION_REFUSAL_CHECKS as readonly string[]).toContain(c);
    for (const c of ['door-off', 'bad-nonce', 'stale-proof', 'answers-incomplete', 'already-decided', 'not-waiting']) {
      expect(refused.safeParse({ action: 'answer', check: c }).success, c).toBe(true);
    }
  });

  it('brief.adjusted carries the version and hash (signedInAt on the console); item.cancelled says how', () => {
    expect(LOG_EVENTS['brief.adjusted'].safeParse({ mode: 'triage', version: 2, sha256: SHA }).success).toBe(true);
    expect(
      LOG_EVENTS['brief.adjusted'].safeParse({
        mode: 'triage',
        version: 2,
        sha256: SHA,
        signedInAt: '2026-12-12T10:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(LOG_EVENTS['brief.adjusted'].safeParse({ mode: 'triage', version: 2 }).success).toBe(false);
    expect(LOG_EVENTS['brief.adjusted'].safeParse({ mode: 'triage', version: 2, sha256: SHA, note: 'x' }).success).toBe(
      false,
    );
    expect(LOG_EVENTS['item.cancelled'].safeParse({ via: 'run' }).success).toBe(true);
    expect(LOG_EVENTS['item.cancelled'].safeParse({ via: 'close', reason: 'not-worth-it' }).success).toBe(true);
    expect(LOG_EVENTS['item.cancelled'].safeParse({ via: 'kill' }).success).toBe(false);
  });

  it('brief.accepted counts an adjust’s answers, never their text', () => {
    const row = { briefId: '0b1e5c3a-7d2f-4e8a-9c61-5f0a2b3c4d5e', version: 2, sha256: SHA, acceptorId: 1 };
    expect(LOG_EVENTS['brief.accepted'].safeParse({ ...row, answers: 2 }).success).toBe(true);
    expect(LOG_EVENTS['brief.accepted'].safeParse({ ...row, answers: [{ n: 1, text: 'x' }] }).success).toBe(false);
  });
});
