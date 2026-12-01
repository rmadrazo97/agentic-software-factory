// v0.2 (attended lane) against the stub server: `start --reviewed` and exit code 3, the session
// lane in `needs-you`, the hand-over refusals of `retry` and `accept`, and the run's start in `status`.
import {
  type ActionOutput,
  ApiError,
  type NeedsYouRow,
  NO_ACCEPTED_BRIEF_RULE,
  SESSION_HEAD_REFUSAL_RULES,
} from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT } from './errors.js';
import { makeTestEnv, type TestEnv, type TestEnvOptions } from './testing/env.js';
import { briefView, configView, itemStatus, run } from './testing/fixtures.js';

let t: TestEnv;
async function env(o: TestEnvOptions = {}) {
  await t?.cleanup();
  t = await makeTestEnv(o);
}
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

const HEAD = 'c'.repeat(40);
const PR9 = 'https://github.com/o/r/pull/9';

function sessionPr(over: Partial<Extract<NeedsYouRow, { kind: 'session-pr' }>> = {}): NeedsYouRow {
  return {
    kind: 'session-pr',
    id: `session-pr:my-app:${over.prNumber ?? 9}`,
    app: 'my-app',
    key: 'ASF-2',
    prNumber: 9,
    prUrl: PR9,
    branch: 'session/ASF-2',
    title: 'My own work',
    states: ['in_review'],
    sharedFiles: [],
    ...over,
  };
}

function needs(rows: NeedsYouRow[], over: Partial<ActionOutput<'needsYou'>> = {}): ActionOutput<'needsYou'> {
  return {
    rows,
    briefsTotal: 0,
    openSessionPrs: rows.filter((r) => r.kind === 'session-pr').length,
    forgeUnavailable: false,
    ...over,
  };
}

describe('factory start (v0.2 takeover)', () => {
  beforeEach(() => {
    t.server.on('config', () => configView());
  });

  it('exits 3 when the takeover check stops on hits, printing each path, its class and the commit', async () => {
    await env({
      launcher: async () => ({
        ok: false,
        code: 'takeover-hits',
        message: `ASF-2: the run branch changes files that load on open; read them, then --reviewed ${HEAD}`,
        commit: HEAD,
        hits: [
          { path: 'AGENTS.md', class: 'instruction' },
          { path: 'docs/x.md', class: 'instruction', note: 'imported by CLAUDE.md' },
          { path: 'evil\u001b[2J.md', class: 'instruction' },
        ],
      }),
    });
    t.server.on('config', () => configView());
    expect(await t.run('start', 'ASF-2')).toBe(EXIT.takeoverHits);
    expect(EXIT.takeoverHits).toBe(3);
    expect(t.out[0]).toBe(`Takeover check at ${HEAD}: read these on the forge first`);
    expect(t.out).toContain('  AGENTS.md  instruction');
    expect(t.out).toContain('  docs/x.md  instruction (imported by CLAUDE.md)');
    expect(t.stdout()).not.toContain('\u001b');
    expect(t.stderr()).toContain('start refused (takeover-hits)');
    expect(t.stderr()).toContain(`--reviewed ${HEAD}`);
  });

  it('a takeover that opened prints the run commit it opened at', async () => {
    await env({
      launcher: async () => ({
        ok: true,
        worktree: '/tmp/my-app-ASF-2',
        branch: 'session/ASF-2',
        created: true,
        from: 'takeover',
        commit: HEAD,
        exitCode: 0,
        signal: null,
      }),
    });
    t.server.on('config', () => configView());
    expect(await t.run('start', 'ASF-2', '--reviewed', HEAD)).toBe(EXIT.ok);
    expect(t.stdout()).toContain(`on session/ASF-2 (taken over at run commit ${HEAD}).`);
  });

  it('any other launcher refusal stays exit 1', async () => {
    await env({ launcher: async () => ({ ok: false, code: 'live-run', message: 'ASF-2 has a live run' }) });
    t.server.on('config', () => configView());
    expect(await t.run('start', 'ASF-2', '--reviewed', HEAD)).toBe(EXIT.refused);
  });

  it('--reviewed takes only a full SHA (40 or 64 hex); nothing else reaches the launcher', async () => {
    for (const bad of ['abc123', `${HEAD}0`, 'g'.repeat(40), `${HEAD.slice(0, 39)} `, 'HEAD', 'factory/ASF-2-x']) {
      expect(await t.run('start', 'ASF-2', '--reviewed', bad), bad).toBe(EXIT.error);
    }
    expect(t.launches).toHaveLength(0);
    expect(await t.run('start', 'ASF-2', '--reviewed', 'd'.repeat(64))).toBe(EXIT.ok);
    expect(t.launches.map((l) => l.opts.reviewed)).toEqual(['d'.repeat(64)]);
  });
});

describe('factory needs-you (v0.2 session lane)', () => {
  it('shows a waiting row with its place, a held slot with its brief, and the reviewer rows', async () => {
    t.server.on('needsYou', () =>
      needs(
        [
          sessionPr({
            states: ['in_review'],
            slot: { ahead: 0, max: 2 },
            reviewBrief: { verdict: 'concerns', url: `${PR9}#issuecomment-1` },
          }),
          sessionPr({
            id: 'session-pr:my-app:11',
            key: 'ASF-5',
            prNumber: 11,
            prUrl: 'https://github.com/o/r/pull/11',
            branch: 'session/ASF-5',
            title: 'Third one',
            states: ['waiting_slot'],
            slot: { ahead: 1, max: 2 },
          }),
          sessionPr({
            id: 'session-pr:my-app:12',
            key: null,
            prNumber: 12,
            prUrl: 'https://github.com/o/r/pull/12',
            branch: 'my-branch',
            title: 'Draft',
            states: ['draft'],
          }),
          {
            kind: 'session-review',
            id: 'session-review:my-app:9',
            app: 'my-app',
            key: 'ASF-2',
            prNumber: 9,
            prUrl: PR9,
            branch: 'session/ASF-2',
            title: 'My own work',
            headSha: HEAD,
            reviewBrief: { verdict: 'concerns', url: `${PR9}#issuecomment-1` },
          },
        ],
        { sessionLane: [{ app: 'my-app', max: 2, held: 2, waiting: 1 }] },
      ),
    );
    expect(await t.run('needs-you')).toBe(0);
    const out = t.stdout();
    expect(out).toContain(
      `Session pull requests to review\n  ASF-2     my-app  #9 My own work  review brief: concerns on ${HEAD.slice(0, 12)}  ${PR9}#issuecomment-1`,
    );
    expect(out).toContain(`#9 My own work  in_review, review slot held  ${PR9}`);
    expect(out).toContain(`review brief: concerns  ${PR9}#issuecomment-1`);
    expect(out).toContain('#11 Third one  waiting for a review slot (1 ahead, lane of 2)');
    expect(out).toContain('#12 Draft  draft  https://github.com/o/r/pull/12');
    expect(out).toContain('Session lane\n  my-app           review slots 2 of 2 held · waiting for a slot: 1');
    // The reviewer's rows come before the owner's own rows.
    expect(out.indexOf('Session pull requests to review')).toBeLessThan(out.indexOf('Your session pull requests'));
  });

  it('no attended lane: the number is 0 and the rows say nothing is reviewed', async () => {
    t.server.on('needsYou', () =>
      needs([sessionPr({ states: ['waiting_slot'], slot: { ahead: 1, max: 0 } })], {
        sessionLane: [{ app: 'my-app', max: 0, held: 0, waiting: 1 }],
      }),
    );
    expect(await t.run('needs-you')).toBe(0);
    expect(t.stdout()).toContain('waiting: no session lane number, nothing is reviewed');
    expect(t.stdout()).toContain('my-app           no session lane number: nothing is reviewed (1 waiting)');
  });

  it('lane counts with no rows still say nothing needs you', async () => {
    t.server.on('needsYou', () => needs([], { sessionLane: [{ app: 'my-app', max: 2, held: 0, waiting: 0 }] }));
    expect(await t.run('needs-you')).toBe(0);
    expect(t.stdout()).toBe(
      'Nothing needs you.\n\nSession lane\n  my-app           review slots 0 of 2 held · waiting for a slot: 0',
    );
  });

  it('cleans terminal control characters from a session title and a brief link', async () => {
    t.server.on('needsYou', () =>
      needs([
        {
          kind: 'session-review',
          id: 'session-review:my-app:9',
          app: 'my-app',
          key: 'ASF-2',
          prNumber: 9,
          prUrl: PR9,
          branch: 'session/ASF-2',
          title: 'evil \u001b[2Jtitle',
          headSha: HEAD,
          reviewBrief: { verdict: 'pass', url: `${PR9}#issuecomment-2` },
        },
      ]),
    );
    expect(await t.run('needs-you')).toBe(0);
    expect(t.stdout()).not.toContain('\u001b');
  });
});

describe('hand-over refusals (v0.2 §3.5)', () => {
  it.each([
    [SESSION_HEAD_REFUSAL_RULES['forbidden-path'], 'touches a guardrail path'],
    [SESSION_HEAD_REFUSAL_RULES['hidden-text'], 'holds hidden text'],
    [SESSION_HEAD_REFUSAL_RULES.unreadable, 'could not be read'],
    [NO_ACCEPTED_BRIEF_RULE, 'no accepted brief'],
  ])('retry refused with %s: exit 1, the rule, and what to do next', async (rule, hint) => {
    t.server.on('retry', () => {
      throw new ApiError('refused', 'the hand-over was refused', rule);
    });
    expect(await t.run('retry', 'ASF-3')).toBe(EXIT.refused);
    const [first, second] = t.err;
    expect(first).toBe(`factory: refused (refused/${rule}): the hand-over was refused`);
    expect(second).toContain(hint);
    expect(t.err).toHaveLength(2);
  });
});

describe('factory status and config (v0.2 fields)', () => {
  it('an item shows where its run started and the head it last published', async () => {
    t.server.on('status', () =>
      itemStatus({
        state: 'running',
        brief: briefView({ status: 'accepted' }),
        run: run({ startFrom: 'session-head', headSha: HEAD }),
      }),
    );
    expect(await t.run('status', 'ASF-1')).toBe(0);
    expect(t.stdout()).toContain(`started from: your session pull request head   head: ${HEAD}`);
  });

  it('an older service (no v0.2 fields) prints no start line; a run with no publish says so', async () => {
    t.server.on('status', () => itemStatus({ state: 'running', run: run() }));
    expect(await t.run('status', 'ASF-1')).toBe(0);
    expect(t.stdout()).not.toContain('started from');
    t.server.on('status', () => itemStatus({ state: 'running', run: run({ startFrom: 'base', headSha: null }) }));
    expect(await t.run('status', 'ASF-1')).toBe(0);
    expect(t.stdout()).toContain('started from: base   head: none published yet');
  });

  it('config names the attended lane number as the session review slots', async () => {
    t.server.on('config', () => configView());
    expect(await t.run('config')).toBe(0);
    expect(t.stdout()).toContain('development maxOpenPRs 3, attended maxOpenPRs 2 (session review slots)');
    expect(t.stdout()).not.toContain('inert');
  });
});
