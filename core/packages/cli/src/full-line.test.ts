// v0.3 CLI door (plan-v0.3 §3.1, §3.4, §3.6, §3.8; V3-6): `answer`, `onboard`, `brief`, the new
// rows and fields, accept as the only completing door, and one command per catalogue action.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACTION_NAMES, ACTIONS, ApiError, type BriefBody, V03_ACTION_ERRORS } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { answerDraftCommand, answerRunCommand } from './answer-command.js';
import { renderAskReply } from './commands/ask.js';
import { buildProgram, CLI_COMMAND_OF, main } from './program.js';
import { realDeps } from './real-deps.js';
import { renderItemHeader } from './render.js';
import { needOf, summarizeItemStatus } from './render-topdown.js';
import { API_TOKEN, CLIENT_ID, makeTestEnv, type TestEnv, type TestEnvOptions } from './testing/env.js';
import { briefView, configView, DRAFT, itemStatus, RUN_ID, run, T0 } from './testing/fixtures.js';
import { startStubServer } from './testing/stub-server.js';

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

const QUESTIONS = [
  { n: 1, text: 'Which export formats?', recommended: 'JSON only' },
  { n: 2, text: 'Keep the table default?', recommended: 'Yes' },
  { n: 3, text: 'Pretty-print?', recommended: 'No' },
];

function parked(questions = QUESTIONS) {
  return itemStatus({
    key: 'ASF-9',
    state: 'running',
    brief: briefView({ status: 'accepted' }, { ...DRAFT, route: 'spec' }),
    run: run({ state: 'waiting', waitKind: 'answer', questions, attempts: 0 }),
  });
}

describe('factory answer', () => {
  it('sends every answer at once, text or recommended, through the cli door', async () => {
    t.server.on('answer', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    expect(await t.run('answer', 'ASF-9', '1', 'JSON and CSV', '2', '--recommended', '3', '--recommended')).toBe(0);
    const [call] = t.server.callsOf('answer');
    expect(call?.door).toBe('cli');
    expect(call?.body).toEqual({
      key: 'ASF-9',
      answers: [
        { n: 1, text: 'JSON and CSV' },
        { n: 2, recommended: true },
        { n: 3, recommended: true },
      ],
    });
    expect(t.stdout()).toContain(`Answered 3 questions of ASF-9: run ${RUN_ID} is queued on its branch`);
    // The answers were given as arguments: no status read, no prompt.
    expect(t.server.callsOf('status')).toHaveLength(0);
    expect(t.prompts).toHaveLength(0);
  });

  it('takes the pairs in any order; a text may start with a dash', async () => {
    t.server.on('answer', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    expect(await t.run('answer', 'ASF-9', '2', '-x is fine', '1', '--recommended')).toBe(0);
    expect(t.server.callsOf('answer')[0]?.body).toEqual({
      key: 'ASF-9',
      answers: [
        { n: 1, recommended: true },
        { n: 2, text: '-x is fine' },
      ],
    });
  });

  it('refuses malformed pairs locally and sends nothing', async () => {
    const bad: [string[], string][] = [
      [['1'], 'needs a text or --recommended'],
      [['0', 'x'], 'is not a question number'],
      [['6', 'x'], 'is not a question number'],
      [['one', 'x'], 'is not a question number'],
      [['1', 'a', '1', 'b'], 'question 1 is answered twice'],
      [['1', '   '], 'is empty'],
      [['1', 'x'.repeat(1001)], 'longer than 1000 characters'],
    ];
    for (const [args, msg] of bad) {
      t.err.length = 0;
      expect(await t.run('answer', 'ASF-9', ...args)).toBe(2);
      expect(t.stderr()).toContain(msg);
    }
    expect(t.server.calls).toHaveLength(0);
  });

  it('with no answers, shows the questions and asks for each at a terminal (Enter = recommended)', async () => {
    t.server.on('status', () => parked());
    t.server.on('answer', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    t.answers.push('CSV too', '', '  yes, pretty  ');
    expect(await t.run('answer', 'ASF-9')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('ASF-9: 3 questions to answer');
    expect(out).toContain('  1. Which export formats?\n     recommended: JSON only');
    expect(t.prompts).toHaveLength(3);
    expect(t.server.callsOf('answer')[0]?.body).toEqual({
      key: 'ASF-9',
      answers: [
        { n: 1, text: 'CSV too' },
        { n: 2, recommended: true },
        { n: 3, text: 'yes, pretty' },
      ],
    });
  });

  it('with no answers and no terminal, shows the questions and sends nothing', async () => {
    await env({ interactive: false });
    t.server.on('status', () => parked());
    expect(await t.run('answer', 'ASF-9')).toBe(1);
    expect(t.stdout()).toContain('2. Keep the table default?');
    expect(t.stderr()).toContain('Nothing answered. Answer every question at once: factory answer <key>');
    expect(t.server.callsOf('answer')).toHaveLength(0);
  });

  it('input ending at a prompt sends nothing', async () => {
    t.server.on('status', () => parked());
    t.answers.push('CSV', null);
    expect(await t.run('answer', 'ASF-9')).toBe(1);
    expect(t.server.callsOf('answer')).toHaveLength(0);
  });

  it('refuses an item that is not waiting for answers', async () => {
    t.server.on('status', () => itemStatus({ key: 'ASF-9', state: 'running', run: run() }));
    expect(await t.run('answer', 'ASF-9')).toBe(1);
    expect(t.stderr()).toContain('ASF-9 is not waiting for answers (state running)');
    expect(t.server.callsOf('answer')).toHaveLength(0);
  });

  describe('a plan with open questions: every place names the command that answers them', () => {
    const body = { ...DRAFT, questions: ['Which pages?', 'Also the README?'] };
    const draft = (state: 'triaged' | 'running' = 'triaged') => {
      const s = itemStatus({ key: 'ASF-9', state, brief: briefView({}, body) });
      const plain = { text: 'Waiting for the person who asked to answer its questions', who: 'requester' as const };
      return { ...s, item: { ...s.item, plain } };
    };
    const ADJUST = 'factory adjust ASF-9 --answer 1="<text>" 2="<text>"';

    it('`factory answer`, with and without answers', async () => {
      t.server.on('status', () => draft());
      t.server.on('answer', () => {
        throw new ApiError('conflict', 'the item has no run waiting on answers', 'not-waiting');
      });
      const said = `ASF-9's plan has 2 open questions, and no run waits yet. Answer and accept it: ${ADJUST}`;
      for (const answers of [[], ['1', 'All', '2', 'No']]) {
        t.err.length = 0;
        expect(await t.run('answer', 'ASF-9', ...answers)).toBe(1);
        expect(t.stderr()).toContain(said);
      }
    });

    it('`factory answer`: when the status cannot be read, the refusal stays', async () => {
      t.server.on('answer', () => {
        throw new ApiError('conflict', 'the item has no run waiting on answers', 'not-waiting');
      });
      t.server.on('status', () => {
        throw new ApiError('unavailable', 'down');
      });
      expect(await t.run('answer', 'ASF-9', '1', 'All')).toBe(1);
      expect(t.stderr()).toContain('refused (conflict/not-waiting)');
    });

    it('status and needs-you', () => {
      expect(summarizeItemStatus(draft(), new Date(T0), 'more')).toContain(`next: answer and accept: ${ADJUST}`);
      expect(renderItemHeader(draft(), new Date(T0))).toContain(`waiting for you: ${ADJUST}`);
      const i = { key: 'ASF-9', state: 'triaged', runState: null, waitKind: null, prUrl: null };
      expect(needOf({ ...i, plain: draft().item.plain })?.next).toBe('factory adjust ASF-9 --answer 1="<text>" ...');
      expect(needOf(i)?.next).toBe('factory accept ASF-9');
      // With the number of questions, the list names the same command, also where the owner answers them.
      const owner = { text: 'Waiting for the owner to accept the plan', who: 'owner' as const };
      expect(needOf({ ...i, plain: owner, questionCount: 2 })?.next).toBe(ADJUST);
      expect(needOf({ ...i, plain: draft().item.plain, questionCount: 2 })?.next).toBe(ADJUST);
      expect(needOf({ ...i, plain: owner, questionCount: 0 })?.next).toBe('factory accept ASF-9');
      // The changed plan of a run is accepted: `adjust` refuses it.
      expect(renderItemHeader(draft('running'), new Date(T0))).toContain('waiting for you: factory accept ASF-9');
    });
  });

  it('a command is only built for a well-formed key', () => {
    for (const build of [answerRunCommand, answerDraftCommand]) {
      expect(build('ASF-9')).toContain(' ASF-9');
      expect(() => build('ASF-9; rm -rf /')).toThrow();
    }
  });

  it('prints each v0.3 refusal with its rule and what to do', async () => {
    for (const rule of ['not-waiting', 'answers-incomplete', 'not-requester'] as const) {
      t.err.length = 0;
      t.server.on('answer', () => {
        throw new ApiError(V03_ACTION_ERRORS[rule], 'refused', rule);
      });
      expect(await t.run('answer', 'ASF-9', '1', '--recommended')).toBe(1);
      expect(t.stderr()).toContain(`/${rule}): refused`);
    }
    expect(t.stderr()).toContain('only the person who requested the item can answer');
  });
});

describe('factory onboard', () => {
  it('proposes the repo as an app and points at factory accept', async () => {
    t.server.on('onboard', () => ({ key: 'ASF-12', state: 'triaged' }));
    expect(await t.run('onboard', 'https://github.com/owner/shop.git', '--name', 'shop')).toBe(0);
    expect(t.server.callsOf('onboard')[0]?.body).toEqual({ repo: 'https://github.com/owner/shop', name: 'shop' });
    expect(t.stdout()).toContain('ASF-12: the onboarding estimate for https://github.com/owner/shop as app shop');
    expect(t.stdout()).toContain('Read and accept it in your terminal: factory accept ASF-12');
  });

  it('sends --color and --related as the app’s display colour and related apps', async () => {
    t.server.on('onboard', () => ({ key: 'ASF-12', state: 'triaged' }));
    expect(
      await t.run(
        'onboard',
        'https://github.com/owner/shop',
        '--name',
        'shop',
        '--color',
        'rose',
        '--related',
        'web, api',
      ),
    ).toBe(0);
    expect(t.server.callsOf('onboard')[0]?.body).toEqual({
      repo: 'https://github.com/owner/shop',
      name: 'shop',
      display: { color: 'rose' },
      related: ['web', 'api'],
    });
  });

  it('refuses a colour not in the list, or related apps that are not app names or repeat; sends nothing', async () => {
    const base = ['onboard', 'https://github.com/owner/shop', '--name', 'shop'];
    expect(await t.run(...base, '--color', 'pink')).toBe(2);
    expect(await t.run(...base, '--related', 'Web')).toBe(2);
    expect(await t.run(...base, '--related', 'web,web')).toBe(2);
    expect(await t.run(...base, '--related', ',')).toBe(2);
    expect(t.server.calls).toHaveLength(0);
  });

  it('needs an https GitHub URL and a valid --name; sends nothing otherwise', async () => {
    expect(await t.run('onboard', 'https://github.com/owner/shop')).toBe(2);
    expect(await t.run('onboard', 'git@github.com:owner/shop.git', '--name', 'shop')).toBe(2);
    expect(await t.run('onboard', 'https://gitlab.com/owner/shop', '--name', 'shop')).toBe(2);
    expect(await t.run('onboard', 'https://user:pw@github.com/owner/shop', '--name', 'shop')).toBe(2);
    expect(await t.run('onboard', 'https://github.com/owner/shop', '--name', '../x')).toBe(2);
    expect(t.server.calls).toHaveLength(0);
  });

  it('prints repo-not-installed and app-exists with a fix', async () => {
    t.server.on('onboard', (_i, n) => {
      const rule = n === 1 ? 'repo-not-installed' : 'app-exists';
      throw new ApiError(V03_ACTION_ERRORS[rule], 'refused', rule);
    });
    expect(await t.run('onboard', 'https://github.com/owner/shop', '--name', 'shop')).toBe(1);
    expect(t.stderr()).toContain('install the factory App on that repo');
    expect(await t.run('onboard', 'https://github.com/owner/shop', '--name', 'shop')).toBe(1);
    expect(t.stderr()).toContain('pick another --name');
  });
});

describe('factory brief', () => {
  it('prints the accepted brief from getStepInput with the key', async () => {
    t.server.on('getStepInput', (i) => ({
      kind: 'session',
      key: i.key ?? 'ASF-1',
      app: 'my-app',
      brief: { title: 'Add \u001b[31mJSON', intent: 'Line one\nLine two', acceptance: ['valid JSON', 'no change'] },
    }));
    expect(await t.run('brief', 'ASF-4')).toBe(0);
    expect(t.server.callsOf('getStepInput')[0]?.body).toEqual({ key: 'ASF-4' });
    const out = t.stdout();
    expect(out).toContain('ASF-4  my-app  Add \\u{1b}[31mJSON  (accepted brief)');
    expect(out).toContain('  Line one\n  Line two');
    expect(out).toContain('Acceptance criteria (2)\n  1. valid JSON\n  2. no change');
    expect(await t.run('brief', 'ASF-4', '--json')).toBe(0);
    expect(t.stdout()).toContain('"kind": "session"');
  });

  it('prints not-found when the item has no accepted brief', async () => {
    t.server.on('getStepInput', () => {
      throw new ApiError('not-found', 'no accepted brief');
    });
    expect(await t.run('brief', 'ASF-4')).toBe(1);
    expect(t.stderr()).toContain('refused (not-found): no accepted brief');
  });

  // AU-9 (issue #7): guide 02 step 5 reads the onboarding estimate with `factory brief`.
  it('AU-9: a draft brief is shown read-only, marked draft, with the accept command; nothing is accepted', async () => {
    t.server.on('getStepInput', () => {
      throw new ApiError('not-found', 'no accepted brief for that item', 'no-accepted-brief');
    });
    t.server.on('status', () => itemStatus({ key: 'ASF-4', state: 'triaged', brief: briefView() }));
    expect(await t.run('brief', 'ASF-4')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('DRAFT, not accepted: read only. Accept it in your own terminal: factory accept ASF-4');
    expect(out).toContain('status: draft');
    expect(out).toContain('Add a --json flag to the export command');
    expect(t.server.callsOf('accept')).toHaveLength(0);
    expect(t.prompts).toHaveLength(0);
    expect(await t.run('brief', 'ASF-4', '--json')).toBe(0);
    expect(t.stdout()).toContain('"kind": "draft"');
  });

  it('AU-9: an accepted or absent brief behind the not-found keeps the refusal', async () => {
    t.server.on('getStepInput', () => {
      throw new ApiError('not-found', 'no accepted brief');
    });
    t.server.on('status', () => itemStatus({ key: 'ASF-4', state: 'cancelled', brief: null }));
    expect(await t.run('brief', 'ASF-4')).toBe(1);
    expect(t.stderr()).toContain('refused (not-found): no accepted brief');
  });
});

describe('needs-you, status and config (v0.3 fields)', () => {
  it('a question row shows the key, the count, the expiry and the command, never question text', async () => {
    t.server.on('needsYou', () => ({
      rows: [
        {
          kind: 'question',
          id: `question:${RUN_ID}:3`,
          key: 'ASF-9',
          app: 'my-app',
          runId: RUN_ID,
          count: 3,
          expiresAt: T0,
        },
        {
          kind: 'run-pr',
          id: `run-pr:${RUN_ID}:full-review`,
          key: 'ASF-12',
          app: 'shop',
          runId: RUN_ID,
          title: 'Onboard shop',
          prNumber: 4,
          prUrl: 'https://github.com/owner/shop/pull/4',
          tier: 'full-review',
          tierReasons: ['onboarding'],
          state: 'waiting',
          waitKind: 'review',
          controlPr: { number: 7, url: 'https://github.com/owner/my-app/pull/7' },
        },
        {
          kind: 'brief',
          id: 'brief:ASF-13:1',
          key: 'ASF-13',
          app: 'shop',
          title: 'Onboard shop',
          route: 'onboard',
          acceptable: true,
          version: 1,
          acceptanceCount: 2,
          questionCount: 0,
          expiresAt: T0,
        },
      ],
      briefsTotal: 1,
      openSessionPrs: 0,
      forgeUnavailable: false,
    }));
    expect(await t.run('needs-you')).toBe(0);
    const out = t.stdout();
    expect(out).toContain(
      `Questions to answer\n  ASF-9     my-app  question  3 parked until ${T0}  factory answer ASF-9`,
    );
    expect(out).toContain(
      '[onboarding]  https://github.com/owner/shop/pull/4  control #7 https://github.com/owner/my-app/pull/7',
    );
    expect(out).toContain('[onboard, 2 criteria, 0 questions]  factory accept ASF-13');
  });

  it('status shows a parked run’s questions, the requeue count, the parent and the control pull request', async () => {
    const s = parked();
    t.server.on('status', () => ({
      ...s,
      item: { ...s.item, parentKey: 'ASF-3' },
      run: s.run && {
        ...s.run,
        attempts: 2,
        controlPr: { number: 7, url: 'https://github.com/owner/my-app/pull/7' },
      },
    }));
    expect(await t.run('status', 'ASF-9')).toBe(0);
    const out = t.stdout();
    expect(out).toContain('route: spec   from: ASF-3');
    expect(out).toContain('run: waiting (answer)');
    expect(out).toContain('requeued after a crash: 2 of 3');
    expect(out).toContain('control pr: #7 https://github.com/owner/my-app/pull/7');
    expect(out).toContain('3. Pretty-print?\n     recommended: No');
    expect(out).toContain('Answer all at once: factory answer ASF-9');
  });

  it('config shows the pack lock, the MCP sign-in and each app’s triggers', async () => {
    t.server.on('config', () =>
      configView({
        pack: { ref: 'v0.3.0', commit: 'c'.repeat(40), contentHash: `sha256:${'d'.repeat(64)}` },
        oauth: { issuer: 'https://github.com/login/oauth' },
        apps: [
          {
            name: 'my-app',
            repo: { owner: 'owner', name: 'my-app' },
            url: 'https://github.com/owner/my-app',
            triggers: ['request'],
          },
          { name: 'shop', repo: { owner: 'owner', name: 'shop' }, url: 'https://github.com/owner/shop', triggers: [] },
        ],
      }),
    );
    expect(await t.run('config')).toBe(0);
    let out = t.stdout();
    expect(out).toContain(`pack core      v0.3.0 at ${'c'.repeat(40)}, sha256:${'d'.repeat(64)}`);
    expect(out).toContain('mcp sign-in    https://github.com/login/oauth');
    expect(out).toContain('triggers: request');
    expect(out).toContain('shop             owner/shop  https://github.com/owner/shop  triggers: none');

    t.out.length = 0;
    t.server.on('config', () => configView({ pack: null, oauth: null }));
    expect(await t.run('config')).toBe(0);
    out = t.stdout();
    expect(out).toContain('NO valid lock applied: every run fails start check lock');
    expect(out).toContain('mcp sign-in    off');
  });
});

describe('accept completes only here (v0.3 §3.8, inv-13 extended)', () => {
  function triaged(body: BriefBody, over: Parameters<typeof briefView>[0] = {}) {
    return itemStatus({ key: 'ASF-9', state: 'triaged', brief: briefView(over, body as typeof DRAFT) });
  }

  it('without a terminal: exits non-zero and calls nothing, not even status', async () => {
    await env({ interactive: false });
    t.server.on('status', () => triaged(DRAFT));
    t.answers.push('ASF-9');
    expect(await t.run('accept', 'ASF-9')).toBe(1);
    expect(t.server.calls).toHaveLength(0);
    expect(t.prompts).toHaveLength(0);
    expect(t.deviceFlows).toHaveLength(0);
    expect(t.stderr()).toContain('needs a person at a terminal');
  });

  it('with the real stdin of a non-terminal process (`printf ASF-9 | factory accept ASF-9`): calls nothing', async () => {
    // Vitest's worker has no terminal on stdin, as a pipe has none.
    expect(process.stdin.isTTY === true && process.stdout.isTTY === true).toBe(false);
    const server = await startStubServer(API_TOKEN);
    const home = await mkdtemp(join(tmpdir(), 'asf-cli-real-'));
    try {
      // A home that reaches the stub server: without the refusal, accept would call it.
      await mkdir(join(home, '.config/asf'), { recursive: true, mode: 0o700 });
      await writeFile(join(home, '.config/asf/api-token'), `${API_TOKEN}\n`, { mode: 0o600 });
      await writeFile(
        join(home, '.config/asf/service.yaml'),
        `identityApp:\n  clientId: ${CLIENT_ID}\nports:\n  api: ${new URL(server.url).port}\n`,
        { mode: 0o600 },
      );
      const real = realDeps();
      const out: string[] = [];
      const code = await main(['accept', 'ASF-9'], {
        ...real,
        io: { ...real.io, out: (s) => out.push(s), err: (s) => out.push(s) },
        homeDir: home,
        env: {},
      });
      expect(code).not.toBe(0);
      expect(server.calls).toHaveLength(0);
      expect(out.join('\n')).toContain('needs a person at a terminal');
    } finally {
      await server.close();
      await rm(home, { recursive: true, force: true });
    }
  });

  it('accepts a spec-route brief, an onboarding estimate and a changed-criteria version', async () => {
    t.server.on('accept', (i) => ({ key: i.key, runId: RUN_ID, state: 'queued' }));
    const onboard: BriefBody = {
      route: 'onboard',
      title: 'Onboard owner/shop as shop',
      intent: 'Repo https://github.com/owner/shop: 120 files, 40 commits.',
      acceptance: ['AGENTS.md at the app root', 'A control-repo pull request adding app shop'],
      questions: [],
    };
    const cases: [BriefBody, number][] = [
      [{ ...DRAFT, route: 'spec' }, 1],
      [onboard, 1],
      [{ ...DRAFT, route: 'spec', acceptance: [...DRAFT.acceptance, 'CSV too'] }, 2],
    ];
    for (const [body, version] of cases) {
      t.server.on('status', () => triaged(body, { version }));
      t.answers.push('ASF-9');
      expect(await t.run('accept', 'ASF-9')).toBe(0);
      expect(t.stdout()).toContain(`route: ${body.route}   version: ${version}`);
    }
    expect(t.server.callsOf('accept').map((c) => (c.body as { version: number }).version)).toEqual([1, 1, 2]);
    expect(t.deviceFlows).toEqual([{ clientId: CLIENT_ID, kind: 'github-app' }]);
  });
});

describe('one catalogue (inv-28)', () => {
  it('every action the cli door holds has its command; nothing else is a service command', () => {
    const program = buildProgram(t.deps, () => {});
    const commands = program.commands.map((c) => c.name());
    for (const n of ACTION_NAMES) {
      expect((ACTIONS[n].doors as readonly string[]).includes('cli'), n).toBe(true);
      expect(commands, n).toContain(CLI_COMMAND_OF[n]);
    }
    // `start` is also `takeover`'s command (the launcher records the takeover marker).
    // v0.4 §3.3: `explain` is a local spec verb, like `validate` and `install`.
    // v0.7 3.1: `credential check` reads the key file on this host; no service action.
    // v1.x SHD (wave 3): `shadow`, the local prep of `core:shadow` (hidden; no service action).
    // AU-11 (#18): `instances` lists this machine's factories from their files (no service action).
    // AU-7: `vm toolchain sync` runs the start-up script (poc.sh toolchain-sync); it reads the
    // optional `vmToolchains` action.
    const local = [
      'validate',
      'install',
      'explain',
      'up',
      'login',
      'logout',
      'credential',
      'shadow',
      'instances',
      'vm',
      // AU-20: `explain-feature` reads the GET route `/v1/items/<key>/explain` (no service action).
      'explain-feature',
      // plan-ofs WP5: `init` writes a new .factory/ and installs its packs, locally (no service action).
      'init',
      // plan-ofs WP6c: `migrate` rewrites the checkout's .factory/ and host.yaml, locally (no service action, S22).
      'migrate',
      // plan-ofs WP8b: `github rulesets check|apply` compares the committed rulesets with a repo's,
      // through the person's own gh (no service action).
      'github',
      // Sign-in item 25: `setup signin` makes the sign-in App; `doctor` checks this host's files (no service action).
      'setup',
      'doctor',
    ];
    // v1.x ASK (wave 1): `ask`, an optional action (`OPTIONAL_ACTIONS`), shown in the help.
    // V1 plan, item 7: `undo` (`UNDO_ACTION`), the CLI's only, on no list of the catalogue.
    // plan-ofs WP7b: `operations`; WP7c: `settings` (`settings propose`). Optional actions, served only on an OFS install.
    // The context browser: `context` (`contextFiles`, `contextFile`).
    // The pipeline screen: `pipeline`. The Skills & tools screen: `skills`. The machines screen: `machines`.
    // The Agents screen: `agents`. The Security & access screen: `access`.
    const optional = [
      'ask',
      'undo',
      'operations',
      'settings',
      'context',
      'pipeline',
      'skills',
      'machines',
      'agents',
      'access',
    ];
    expect(commands.filter((c) => !Object.values(CLI_COMMAND_OF).includes(c)).sort()).toEqual(
      [...local, ...optional].sort(),
    );
    expect(
      program
        .helpInformation()
        .split('\n')
        .filter((l) => /^ {2}(ask|shadow)\b/.test(l))
        .map((l) => l.trim().split(/\s+/).slice(0, 6).join(' ')),
    ).toEqual(['ask [options] <question> Ask your context']);
  });

  it('`ask` prints each quote with its source, or "I don’t know"', () => {
    const claim = { quote: 'Deploys go out on Tuesdays.', scope: 'control', path: 'AGENTS.md', commit: 'a'.repeat(40) };
    const text = renderAskReply({
      claims: [
        { ...claim, behind: 0, overdue: false },
        { ...claim, quote: 'Refunds take\u001b[31m five days.', scope: 'apps/shop', behind: 3, overdue: true },
      ],
      notFound: false,
    });
    expect(text).toContain('1. “Deploys go out on Tuesdays.”\n   Source: control/AGENTS.md @ aaaaaaaaaaaa\n');
    expect(text).toContain(
      'Source: apps/shop/AGENTS.md @ aaaaaaaaaaaa (3 changes in the repo since this was written; past its review date)',
    );
    expect(text).not.toContain('\u001b');
    expect(renderAskReply({ claims: [], notFound: true })).toMatch(/^I don't know: /);
  });
});
