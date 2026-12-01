// The door's process against FakeSlack and the catalogue stub: the 0600 files, start-up, and a
// scenario (o)/(r)-shaped flow driven by the stub's answers.
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApiClient, type NeedsYouRow, type OpenItemRow } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type RunningDoor, runSlackDoor } from './run.js';
import { FakeSlack, ownerMessage, PIN } from './testing/fake-slack.js';
import {
  briefRow,
  configView,
  digestView,
  factoryStatus,
  itemStatus,
  needsYou,
  openItem,
  PR_URL,
  rawLogger,
  runPrRow,
} from './testing/fixtures.js';
import { API_TOKEN, createStubApi, type StubApi } from './testing/stub-api.js';

const BOT = 'xoxb-1111111111-2222222222-abcdefABCDEF';
const APP = 'xapp-1-A0APP0001-3333333333-abcdef0123';
const CONFIG = `workspaceId: ${PIN.workspaceId}\nuserId: ${PIN.userId}\nbotToken: ${BOT}\nappToken: ${APP}\n`;

let home: string;
let slack: FakeSlack;
let stub: StubApi;
let log: ReturnType<typeof rawLogger>;
let running: RunningDoor | null;
let seenConfig: unknown;

async function writePrivate(name: string, text: string, mode = 0o600): Promise<void> {
  const p = join(home, '.config/asf', name);
  await writeFile(p, text, { mode });
  await chmod(p, mode);
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'asf-slack-home-'));
  await mkdir(join(home, '.config/asf'), { recursive: true, mode: 0o700 });
  await writePrivate('api-token-slack', `${API_TOKEN}\n`);
  slack = new FakeSlack();
  stub = createStubApi();
  log = rawLogger();
  running = null;
  seenConfig = null;
});
afterEach(async () => {
  await running?.stop();
  await rm(home, { recursive: true, force: true });
});

function start() {
  return runSlackDoor({
    homeDir: home,
    env: {},
    logger: log,
    pollMs: 60_000,
    makePort: (config) => {
      seenConfig = config;
      return slack;
    },
    makeApi: (baseUrl, apiToken, pin) =>
      createApiClient({ baseUrl, apiToken, door: { kind: 'slack', pin }, fetch: stub.fetch }),
  });
}

describe('start-up', () => {
  it('a 0644 slack.yaml is refused: Slack is never contacted, the service never called, no token logged', async () => {
    await writePrivate('slack.yaml', CONFIG, 0o644);
    await expect(start()).rejects.toMatchObject({ rule: 'mode-too-wide' });
    expect(slack.started).toBe(false);
    expect(stub.calls).toEqual([]);
    expect(log.lines.join('\n')).not.toMatch(/xox|xapp|asf-api-token/);
  });

  it('a 0644 API token file is refused', async () => {
    await writePrivate('slack.yaml', CONFIG);
    await writePrivate('api-token-slack', API_TOKEN, 0o644);
    await expect(start()).rejects.toMatchObject({ rule: 'mode-too-wide' });
    expect(slack.started).toBe(false);
  });

  it("uses its own API token, never the CLI's (review m2)", async () => {
    await writePrivate('slack.yaml', CONFIG);
    await rm(join(home, '.config/asf/api-token-slack'));
    await writePrivate('api-token', `${API_TOKEN}\n`);
    await expect(start()).rejects.toMatchObject({ rule: 'missing' });
    expect(slack.started).toBe(false);
    expect(stub.calls).toEqual([]);
  });

  it('with 0600 files it connects, sets the baseline and posts one connected line', async () => {
    await writePrivate('slack.yaml', CONFIG);
    stub.on('needsYou', () => needsYou([runPrRow()]));
    stub.on('status', () => factoryStatus());
    running = await start();
    expect(seenConfig).toEqual({ workspaceId: PIN.workspaceId, userId: PIN.userId, botToken: BOT, appToken: APP });
    expect(slack.take()).toEqual(['Factory door connected. I will post changes here. Type `help` for commands.']);
    // The API token reached the service as the bearer (the stub refuses any other), with the slack door header.
    expect(stub.calls.every((c) => c.door === 'slack')).toBe(true);
    const logged = log.lines.join('\n');
    expect(logged).not.toContain(BOT);
    expect(logged).not.toContain(APP);
    expect(logged).not.toContain(API_TOKEN);
  });
});

describe('scenario (o) and (r) against the stub: request, brief hand-over, state posts to merge', () => {
  it('runs through, and no post holds the token, brief intent, criteria or code', async () => {
    await writePrivate('slack.yaml', CONFIG);
    const token = 'xoxp-9999999999-8888888888-SECRETSECRET';
    let items: OpenItemRow[] = [];
    let rows: NeedsYouRow[] = [];
    const requested: string[] = [];
    stub.on('config', () => configView());
    stub.on('request', (i) => {
      requested.push(i.text);
      items = [openItem({ key: 'ASF-1', state: 'created' })];
      return { key: 'ASF-1', state: 'created' };
    });
    stub.on('needsYou', () => needsYou(rows));
    stub.on('status', (i) =>
      i.key
        ? itemStatus({ item: { key: 'ASF-1', state: 'merged', prNumber: 12, prUrl: PR_URL, tier: 'full-review' } })
        : factoryStatus({ items }),
    );
    running = await start();
    slack.take();
    const tick = async () => {
      await running?.notifier.tick();
      return slack.take();
    };

    const text = `Add a --json flag. My token is ${token}; put it in src/config.ts:\n\`\`\`const k = "x"\`\`\``;
    await slack.deliver(ownerMessage(`request ${text}`));
    expect(requested).toEqual([text]);
    expect(slack.take()).toEqual([
      'ASF-1 created; triage started. I will post the brief summary here when it is ready.',
    ]);
    expect(await tick()).toEqual([]);

    // Triage ends: a draft brief waits for accept.
    items = [openItem({ key: 'ASF-1', state: 'triaged', title: 'Add a --json flag' })];
    rows = [briefRow({ title: 'Add a --json flag' })];
    const handOver = await tick();
    expect(handOver.join('\n')).toContain('`factory accept ASF-1`');
    expect(handOver.join('\n')).toContain('2 acceptance criteria');

    // `accept` typed in Slack does nothing (q): it calls no action at all and answers with the
    // hand-over built from the brief row the notifier last read (plan-v0.3 §3.8).
    const before = stub.calls.length;
    await slack.deliver(ownerMessage('accept ASF-1'));
    expect(stub.calls.length).toBe(before);
    expect(slack.take()).toEqual([
      'Slack cannot accept a brief.\nASF-1 brief · “Add a --json flag” · route direct · 2 acceptance criteria · 0 questions\nRead the whole brief and accept it on the CLI: `factory accept ASF-1`',
    ]);

    // Accepted on the CLI; the run goes on to review and merge.
    rows = [];
    items = [openItem({ key: 'ASF-1', state: 'queued', runState: 'queued', title: 'Add a --json flag' })];
    expect(await tick()).toEqual(['ASF-1 → queued · run queued', 'Cleared: ASF-1 brief v1.']);
    items = [
      openItem({
        key: 'ASF-1',
        state: 'in_review',
        runState: 'waiting',
        waitKind: 'review',
        tier: 'full-review',
        prNumber: 12,
        prUrl: PR_URL,
      }),
    ];
    rows = [runPrRow({ title: 'Add a --json flag' })];
    expect((await tick())[0]).toBe(`ASF-1 → in_review · run waiting (review) · tier full-review · <${PR_URL}|PR #12>`);
    items = [];
    rows = [];
    expect(await tick()).toEqual([
      `ASF-1 → merged · tier full-review · <${PR_URL}|PR #12>`,
      'Cleared: ASF-1 PR #12 (tier full-review).',
    ]);

    const all = `${slack.history.join('\n')}\n${log.lines.join('\n')}`;
    expect(slack.history.length).toBeGreaterThan(6);
    expect(all).not.toContain(token);
    expect(all).not.toContain('SECRET');
    expect(all).not.toContain('const k');
    expect(all).not.toContain('src/config.ts');
  });
});

describe('the Monday post (plan-v0.4 §3.2)', () => {
  it('runs on its own timer beside the notifier, claims once and stops with the door', async () => {
    await writePrivate('slack.yaml', CONFIG);
    stub.on('needsYou', () => needsYou([]));
    stub.on('status', () => factoryStatus());
    const posted = new Set<string>();
    stub.on('digest', (i) => {
      const claimed = i.claimPost === true && !posted.has(i.week ?? '');
      if (i.week) posted.add(i.week);
      return { ...digestView(), ...(i.claimPost ? { claimed } : {}) };
    });
    running = await runSlackDoor({
      homeDir: home,
      env: {},
      logger: log,
      pollMs: 60_000,
      weeklyMs: 5,
      now: () => new Date('2026-12-08T10:00:00.000Z'),
      makePort: () => slack,
      makeApi: (baseUrl, apiToken, pin) =>
        createApiClient({ baseUrl, apiToken, door: { kind: 'slack', pin }, fetch: stub.fetch }),
    });
    for (let i = 0; i < 200 && !slack.history.some((p) => p.startsWith('Weekly digest')); i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    await new Promise((r) => setTimeout(r, 30));
    expect(slack.history.filter((p) => p.startsWith('Weekly digest 2026-W49'))).toHaveLength(1);
    expect(stub.callsOf('digest').map((c) => c.body)).toEqual([{ week: '2026-W49', claimPost: true }]);
    expect(await running.weekly.tick()).toEqual({ kind: 'done', week: '2026-W49' });
  });
});
