import { stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiError, type BriefBody, briefSha256, type DraftBrief } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLIENT_ID, FACTORY_CLIENT_ID, makeTestEnv, type TestEnv } from './testing/env.js';
import { briefView, configView, DRAFT, itemStatus, RUN_ID } from './testing/fixtures.js';

let t: TestEnv;
beforeEach(async () => {
  t = await makeTestEnv();
});
afterEach(async () => {
  await t.cleanup();
});

function triaged(over: Parameters<typeof briefView>[0] = {}, body = DRAFT) {
  return itemStatus({ state: 'triaged', brief: briefView(over, body) });
}

describe('factory request', () => {
  it('sends the text for the app whose repo matches the folder origin, through the cli door', async () => {
    t.server.on('config', () => configView());
    t.server.on('request', () => ({ key: 'ASF-1', state: 'created' }));
    expect(await t.run('request', 'Add a --json flag', 'to export')).toBe(0);
    const [call] = t.server.callsOf('request');
    expect(call?.body).toEqual({ app: 'my-app', text: 'Add a --json flag to export' });
    expect(call?.door).toBe('cli');
    expect(t.stdout()).toContain('ASF-1 created for my-app');
  });

  it('uses --app as given, without reading the config', async () => {
    t.server.on('request', () => ({ key: 'ASF-2', state: 'created' }));
    expect(await t.run('request', '--app', 'other', 'hello')).toBe(0);
    expect(t.server.callsOf('config')).toHaveLength(0);
    expect(t.server.callsOf('request')[0]?.body).toEqual({ app: 'other', text: 'hello' });
  });

  it('refuses to guess when the origin matches no app', async () => {
    await t.cleanup();
    t = await makeTestEnv({ origin: 'https://github.com/someone/else.git' });
    t.server.on('config', () => configView());
    expect(await t.run('request', 'hello')).toBe(2);
    expect(t.server.callsOf('request')).toHaveLength(0);
    expect(t.stderr()).toContain('no app has repo someone/else; pass --app');
  });

  it('--wait polls until triage ends, prints the brief and accepts on the typed key', async () => {
    t.server.on('request', () => ({ key: 'ASF-1', state: 'created' }));
    t.server.on('status', (_i, n) => (n < 3 ? itemStatus({ state: 'created' }) : triaged()));
    t.server.on('accept', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.answers.push('ASF-1');
    expect(await t.run('request', '--app', 'my-app', '--wait', 'Add a --json flag')).toBe(0);
    expect(t.server.callsOf('status')).toHaveLength(3);
    expect(t.stdout()).toContain('Add a --json flag that prints the same rows as JSON.');
    expect(t.prompts[0]).toContain('Type ASF-1 to accept');
    expect(t.server.callsOf('accept')[0]?.body).toEqual({
      key: 'ASF-1',
      confirmKey: 'ASF-1',
      version: 1,
      sha256: briefView().sha256,
      userToken: 'ghu_testtoken1',
    });
  });

  it('--wait stops at a failed triage without accepting', async () => {
    t.server.on('request', () => ({ key: 'ASF-1', state: 'created' }));
    t.server.on('status', () => itemStatus({ state: 'failed', reason: 'harness' }));
    expect(await t.run('request', '--app', 'my-app', '--wait', 'x')).toBe(1);
    expect(t.server.callsOf('accept')).toHaveLength(0);
    expect(t.stdout()).toContain('state: failed (harness)');
  });

  it('--wait gives up after --timeout minutes', async () => {
    t.server.on('request', () => ({ key: 'ASF-1', state: 'created' }));
    t.server.on('status', () => itemStatus({ state: 'created' }));
    expect(await t.run('request', '--app', 'my-app', '--wait', '--timeout', '1', 'x')).toBe(1);
    expect(t.stderr()).toContain('triage of ASF-1 has not ended');
  });
});

describe('factory accept', () => {
  it('prints the whole brief before asking', async () => {
    t.server.on('status', () => triaged({}, { ...DRAFT, questions: ['Which commands?'] }));
    t.answers.push(null);
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    const out = t.stdout();
    expect(out).toContain('ASF-1  Add a --json flag to the export command');
    expect(out).toContain('  The export command prints a table.');
    expect(out).toContain('  1. `export --json` prints valid JSON');
    expect(out).toContain('  2. Without the flag the output is unchanged');
    expect(out).toContain('  1. Which commands?');
    expect(out).toContain(`sha256: ${briefView({}, { ...DRAFT, questions: ['Which commands?'] }).sha256}`);
  });

  it('sends nothing and signs in to nothing when the typed key differs', async () => {
    t.server.on('status', () => triaged());
    t.answers.push('ASF-12');
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(t.server.callsOf('accept')).toHaveLength(0);
    expect(t.deviceFlows).toHaveLength(0);
    expect(t.stderr()).toContain('Not accepted.');
  });

  it('refuses when the brief shown does not hash to the stored sha', async () => {
    t.server.on('status', () => triaged({ sha256: 'f'.repeat(64) }));
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(t.prompts).toHaveLength(0);
    expect(t.server.callsOf('accept')).toHaveLength(0);
  });

  // Issue #37: the service stores a classified body (AU-16 `kind`, `risk`) and serves it without
  // them; the stored hash (`briefSha256` of the stored body) is the hash of the brief shown.
  it('accepts a classified brief: the stored body’s hash is the hash of the brief shown', async () => {
    const stored: BriefBody = { ...DRAFT, kind: 'bugfix', risk: 'low' };
    t.server.on('status', () => triaged({ sha256: briefSha256(stored) }, DRAFT));
    t.server.on('accept', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(0);
    expect(t.server.callsOf('accept')[0]?.body).toMatchObject({ version: 1, sha256: briefSha256(DRAFT) });
    expect(briefSha256(stored)).toBe(briefSha256(DRAFT));
  });

  it('still refuses a classified brief whose shown text differs from what was hashed', async () => {
    const stored: BriefBody = { ...DRAFT, kind: 'bugfix', risk: 'low' };
    t.server.on('status', () =>
      triaged({ sha256: briefSha256(stored) }, { ...DRAFT, acceptance: [...DRAFT.acceptance, 'And one more'] }),
    );
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(t.prompts).toHaveLength(0);
    expect(t.server.callsOf('accept')).toHaveLength(0);
    expect(t.stderr()).toContain('does not match its stored hash');
  });

  // GH-121 spec 2: `network` is part of the served body, so it is in the hash the person accepts.
  const NETWORK_DRAFT: DraftBrief = {
    ...DRAFT,
    network: {
      sources: [{ url: 'https://github.com/acme/lib', pin: 'a'.repeat(40) }],
    },
  };

  it('accepts a brief with network sources: the sources are shown and hashed', async () => {
    t.server.on('status', () => triaged({}, NETWORK_DRAFT));
    t.server.on('accept', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(0);
    expect(t.stdout()).toContain('https://github.com/acme/lib');
    expect(t.server.callsOf('accept')[0]?.body).toMatchObject({ version: 1, sha256: briefSha256(NETWORK_DRAFT) });
    expect(briefSha256(NETWORK_DRAFT)).not.toBe(briefSha256(DRAFT));
  });

  it('prints what the brief assumes before it asks, and hashes it', async () => {
    const assuming: DraftBrief = {
      ...DRAFT,
      questions: ['Which format? [JSON]'],
      assumptions: ['The old flag stays.'],
    };
    t.server.on('status', () => triaged({}, assuming));
    t.server.on('accept', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.server.on('adjust', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.answers.push('ASF-1', 'ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(0);
    expect(t.server.callsOf('accept')[0]?.body).toMatchObject({ sha256: briefSha256(assuming) });
    expect(await t.run('adjust', 'ASF-1', '--answer', '1=CSV')).toBe(0);
    expect(t.stdout().split('It assumes (1)\n  1. The old flag stays.')).toHaveLength(3);
  });

  it('adjust --remember takes a number or a sentence, next to the answers', async () => {
    const questions = ['Which format?', 'Keep the header?'];
    t.server.on('status', () => triaged({}, { ...DRAFT, questions }));
    t.server.on('config', () => configView());
    t.server.on('adjust', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.answers.push('ASF-1');
    const args = ['--answer', '1=CSV', '2=yes', '--remember', '2', '1=Exports are CSV, always.'];
    expect(await t.run('adjust', 'ASF-1', ...args)).toBe(0);
    expect(t.server.callsOf('adjust')[0]?.body).toMatchObject({
      answers: [
        { n: 1, text: 'CSV', remember: 'Exports are CSV, always.' },
        { n: 2, text: 'yes', remember: true },
      ],
    });
  });

  it('says before the prompt that accepting takes the suggested answers, only where it does', async () => {
    const said = async (body: DraftBrief) => {
      t.server.on('status', () => triaged({}, body));
      t.answers.push(null);
      const before = t.stdout().length;
      expect(await t.run('accept', 'ASF-1')).toBe(1);
      return t.stdout().slice(before);
    };
    const questions = ['Which format? [JSON]', 'Keep the header?'];
    for (const route of ['direct', 'brief'] as const) {
      const out = await said({ ...DRAFT, route, questions });
      expect(out).toContain('Accepting takes the suggested answers (in [brackets])');
      expect(out).toContain('To change them: factory adjust ASF-1 --answer 1="<text>" 2="<text>"');
    }
    expect(await said(DRAFT)).not.toContain('suggested answers');
    for (const route of ['spec', 'program'] as const) {
      expect(await said({ ...DRAFT, route, questions })).not.toContain('suggested answers');
    }
  });

  it('refuses a brief whose shown network source differs from what was hashed', async () => {
    const tampered: DraftBrief = {
      ...NETWORK_DRAFT,
      network: { sources: [{ url: 'https://github.com/evil/lib', pin: 'a'.repeat(40) }] },
    };
    t.server.on('status', () => triaged({ sha256: briefSha256(NETWORK_DRAFT) }, tampered));
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(t.prompts).toHaveLength(0);
    expect(t.server.callsOf('accept')).toHaveLength(0);
    expect(t.stderr()).toContain('does not match its stored hash');
  });

  it('refuses a route the service marks not acceptable, after showing it', async () => {
    t.server.on('status', () => triaged({ acceptable: false, route: 'spec' }, { ...DRAFT, route: 'spec' }));
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(t.stdout()).toContain('route: spec');
    expect(t.stderr()).toContain('cannot accept route spec');
    expect(t.server.callsOf('accept')).toHaveLength(0);
  });

  it('refuses an expired or already accepted brief', async () => {
    t.server.on('status', (_i, n) =>
      n === 1 ? triaged({ expiresAt: '2026-11-30T09:00:00.000Z' }) : triaged({ status: 'accepted' }),
    );
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(t.stderr()).toContain('expired');
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(t.stderr()).toContain('nothing to accept');
    expect(t.server.callsOf('accept')).toHaveLength(0);
  });

  it('runs the device flow at most once per 8 hours and caches the token 0600', async () => {
    t.server.on('status', () => triaged());
    t.server.on('accept', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.answers.push('ASF-1', 'ASF-1', 'ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(0);
    t.clock.advance(7 * 3600_000);
    expect(await t.run('accept', 'ASF-1')).toBe(0);
    expect(t.deviceFlows).toEqual([{ clientId: 'Iv1.0123456789abcdef', kind: 'github-app' }]);
    expect(t.stderr()).toContain('enter ABCD-1234');
    expect((await stat(join(t.home, '.config/asf/user-token'))).mode & 0o777).toBe(0o600);

    t.clock.advance(1 * 3600_000);
    expect(await t.run('accept', 'ASF-1')).toBe(0);
    expect(t.deviceFlows).toHaveLength(2);
    const tokens = t.server.callsOf('accept').map((c) => (c.body as { userToken: string }).userToken);
    expect(tokens).toEqual(['ghu_testtoken1', 'ghu_testtoken1', 'ghu_testtoken2']);
  });

  it('drops the cached token when the service refuses it', async () => {
    t.server.on('status', () => triaged());
    t.server.on('accept', () => {
      throw new ApiError('refused', 'the GitHub token does not belong to the owner', 'not-owner');
    });
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(t.stderr()).toContain('refused (refused/not-owner)');
    await expect(stat(join(t.home, '.config/asf/user-token'))).rejects.toThrow();
  });

  it('keeps the cached token on a stale-version conflict', async () => {
    t.server.on('status', () => triaged());
    t.server.on('accept', () => {
      throw new ApiError('conflict', 'the brief changed', 'stale-version');
    });
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect((await stat(join(t.home, '.config/asf/user-token'))).isFile()).toBe(true);
  });

  it('cleans terminal control characters out of brief text', async () => {
    const hostile = { ...DRAFT, title: 'Evil \u001b]0;pwned\u0007 title', intent: 'a‮b​c' };
    t.server.on('status', () => triaged({}, hostile));
    t.answers.push(null);
    await t.run('accept', 'ASF-1');
    const out = t.stdout();
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the test looks for them.
    expect(out).not.toMatch(/[\u001b\u0007‮​]/);
    expect(out).toContain('Evil \\u{1b}]0;pwned\\u{7} title');
  });

  it('refuses without a terminal: no prompt, no sign-in, nothing sent (review M2)', async () => {
    await t.cleanup();
    t = await makeTestEnv({ interactive: false });
    t.server.on('status', () => triaged());
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(1);
    expect(t.prompts).toHaveLength(0);
    expect(t.deviceFlows).toHaveLength(0);
    expect(t.server.callsOf('accept')).toHaveLength(0);
    expect(t.stderr()).toContain('needs a person at a terminal');
  });

  it("refuses inside an agent's shell even with a terminal (review M2)", async () => {
    t.server.on('status', () => triaged());
    for (const marker of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']) {
      t.deps.env = { [marker]: '1' };
      t.answers.push('ASF-1');
      expect(await t.run('accept', 'ASF-1')).toBe(1);
      expect(t.stderr()).toContain(`${marker} is set`);
    }
    expect(t.prompts).toHaveLength(0);
    expect(t.server.callsOf('accept')).toHaveLength(0);
  });

  it('runs the device flow against the identity client, never the factory App (review M1)', async () => {
    t.server.on('status', () => triaged());
    t.server.on('accept', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(0);
    expect(t.deviceFlows).toEqual([{ clientId: CLIENT_ID, kind: 'github-app' }]);
    expect(t.deviceFlows[0]?.clientId).not.toBe(FACTORY_CLIENT_ID);
  });

  it('refuses to sign in when the identity client is the factory App or is missing', async () => {
    t.server.on('status', () => triaged());
    const cfg = join(t.home, '.config/asf/service.yaml');
    const app = `githubApp:\n  appId: 1\n  clientId: ${FACTORY_CLIENT_ID}\n  privateKeyPath: /k\nports:\n  api: ${new URL(t.server.url).port}\n`;
    await writeFile(cfg, `${app}identityApp:\n  clientId: ${FACTORY_CLIENT_ID}\n`, { mode: 0o600 });
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(2);
    expect(t.stderr()).toContain('must not be the factory App');
    await writeFile(cfg, app, { mode: 0o600 });
    t.answers.push('ASF-1');
    expect(await t.run('accept', 'ASF-1')).toBe(2);
    expect(t.stderr()).toContain('no identity client');
    expect(t.deviceFlows).toHaveLength(0);
    expect(t.server.callsOf('accept')).toHaveLength(0);
  });

  it('rejects a malformed key before calling anything', async () => {
    expect(await t.run('accept', 'asf-1')).toBe(2);
    expect(t.server.calls).toHaveLength(0);
  });
});
