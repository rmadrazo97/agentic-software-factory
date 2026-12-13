// GH-115 part 3 (specs/GH-115/3-adjust-cancel-answer.md): `factory adjust` and `factory cancel`.
// Each AGENT_ENV_MARKERS variable refuses both before any call to the service; `adjust --answer`
// prints the whole brief and asks for the typed key at a terminal only, as `factory accept` does.
// The commands run with an injected `io` and `env` and a client that records its calls.
import type { ActionInput, ApiClient, BriefView } from '@asf/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AGENT_ENV_MARKERS } from './commands/accept.js';
import { adjustCommand, assertAdjustPossible, parseAdjustAnswers, withRemember } from './commands/adjust.js';
import { cancelCommand } from './commands/cancel.js';
import { CliError } from './errors.js';
import { makeTestEnv, type TestEnv } from './testing/env.js';
import { briefView, configView, DRAFT, itemStatus, RUN_ID } from './testing/fixtures.js';

const QUESTIONED = { ...DRAFT, questions: ['JSON lines or one array?', 'Keep the table header?'] };

/** A client that records every call and answers from `answers`; any other call fails the test. */
function recordingClient(answers: Partial<Record<keyof ApiClient, (input: never) => unknown>>) {
  const calls: { name: string; input: unknown }[] = [];
  const client = new Proxy({} as ApiClient, {
    get(_t, name: string) {
      return async (input: unknown) => {
        calls.push({ name, input });
        const answer = answers[name as keyof ApiClient];
        if (!answer) throw new Error(`unexpected call: ${name}`);
        return answer(input as never);
      };
    },
  });
  return { client, calls };
}

function drafted(brief: BriefView = briefView({}, QUESTIONED)) {
  return itemStatus({ key: 'ASF-1', state: 'triaged', brief });
}

async function refusal(p: Promise<unknown> | (() => unknown)): Promise<CliError> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    if (e instanceof CliError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}

describe('GH-115 part 3: factory adjust and factory cancel', () => {
  let t: TestEnv;
  beforeEach(async () => {
    t = await makeTestEnv();
  });
  afterEach(async () => {
    await t.cleanup();
  });

  it('each AGENT_ENV_MARKERS variable refuses adjust (both modes) and cancel before any call', async () => {
    expect([...AGENT_ENV_MARKERS]).toEqual(['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']);
    for (const marker of AGENT_ENV_MARKERS) {
      t.deps.env = { [marker]: '1' };
      const { client, calls } = recordingClient({});
      const note = await refusal(adjustCommand(t.deps, client, 'ASF-1', { note: 'keep the header' }));
      expect(note.message).toContain(`adjust refuses to run inside an agent session (${marker} is set)`);
      const answer = await refusal(adjustCommand(t.deps, client, 'ASF-1', { answer: ['1=one array'] }));
      expect(answer.message).toContain(`${marker} is set`);
      const cancel = await refusal(cancelCommand(t.deps, client, 'ASF-1', {}));
      expect(cancel.message).toContain(`cancel refuses to run inside an agent session (${marker} is set)`);
      expect(calls).toEqual([]);
    }
    expect(t.prompts).toHaveLength(0);
  });

  it('the program refuses adjust and cancel in an agent session before it connects', async () => {
    for (const marker of AGENT_ENV_MARKERS) {
      t.deps.env = { [marker]: '1' };
      expect(await t.run('adjust', 'ASF-1', '--note', 'keep the header')).toBe(1);
      expect(await t.run('adjust', 'ASF-1', '--answer', '1=one array')).toBe(1);
      expect(await t.run('cancel', 'ASF-1')).toBe(1);
      expect(t.stderr()).toContain(`${marker} is set`);
    }
    expect(t.server.callsOf('status')).toHaveLength(0);
    expect(t.server.callsOf('adjust')).toHaveLength(0);
    expect(t.server.callsOf('cancel')).toHaveLength(0);
  });

  it('an empty marker is no agent session: cancel sends the key and the reason', async () => {
    t.deps.env = { CLAUDECODE: '' };
    const { client, calls } = recordingClient({
      cancel: (i: ActionInput<'cancel'>) => ({ key: i.key, state: 'cancelled', runId: RUN_ID }),
    });
    expect(await cancelCommand(t.deps, client, 'ASF-1', { reason: 'duplicate' })).toBe(0);
    expect(calls).toEqual([{ name: 'cancel', input: { key: 'ASF-1', reason: 'duplicate' } }]);
    expect(t.stdout()).toContain(`ASF-1: cancelled (run ${RUN_ID} stopped).`);
    const plain = recordingClient({ cancel: (i: ActionInput<'cancel'>) => ({ key: i.key, state: 'cancelled' }) });
    expect(await cancelCommand(t.deps, plain.client, 'ASF-1', {})).toBe(0);
    expect(plain.calls).toEqual([{ name: 'cancel', input: { key: 'ASF-1' } }]);
  });

  it('adjust --note sends the draft version and the note (no typed key, no sign-in)', async () => {
    const { client, calls } = recordingClient({
      status: () => drafted(briefView({ version: 3 }, QUESTIONED)),
      adjust: (i: ActionInput<'adjust'>) => ({ key: i.key, state: 'created' }),
    });
    expect(await adjustCommand(t.deps, client, 'ASF-1', { note: '  keep the header  ' })).toBe(0);
    expect(calls.map((c) => c.name)).toEqual(['status', 'adjust']);
    expect(calls[1]?.input).toEqual({ key: 'ASF-1', mode: 'triage', version: 3, note: 'keep the header' });
    expect(t.prompts).toHaveLength(0);
    expect(t.deviceFlows).toHaveLength(0);
  });

  it('adjust --answer needs a person at a terminal: no TTY refuses before any call', async () => {
    const n = await makeTestEnv({ interactive: false });
    try {
      const { client, calls } = recordingClient({});
      const e = await refusal(adjustCommand(n.deps, client, 'ASF-1', { answer: ['1=one array', '2=yes'] }));
      expect(e.message).toContain('adjust needs a person at a terminal');
      expect(calls).toEqual([]);
      expect(n.prompts).toHaveLength(0);
      // --note needs no terminal.
      expect(() => assertAdjustPossible(n.deps, { note: 'a note' })).not.toThrow();
    } finally {
      await n.cleanup();
    }
  });

  describe('--remember', () => {
    const answer = ['1=one array', '2=yes'];
    const client = (path?: string, brief?: BriefView) =>
      recordingClient({
        status: () => drafted(brief),
        config: () => {
          const c = configView();
          return { ...c, apps: c.apps.map((a) => ({ ...a, ...(path ? { path } : {}) })) };
        },
        adjust: (i: ActionInput<'adjust'>) => ({ key: i.key, runId: RUN_ID, state: 'queued' }),
      });

    it('prints each sentence as it is kept, its file and who may read it before the typed key', async () => {
      const key = ['ghp_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
      const c = client('apps/web');
      t.answers.push('ASF-2'); // not the key: nothing is sent
      const remember = ['1=Exports are one array.', '2'];
      expect(await adjustCommand(t.deps, c.client, 'ASF-1', { answer: ['1=x', `2=yes ${key}`], remember })).toBe(1);
      const out = t.stdout();
      expect(out).toContain('It will remember (2)');
      expect(out).toContain('apps/web/context/decisions/ASF-1-1.md');
      expect(out).toContain('kept:  Exports are one array.');
      expect(out).toContain('apps/web/context/decisions/ASF-1-2.md');
      expect(out).toMatch(/kept: {2}yes /);
      expect(out.slice(out.indexOf('It will remember'))).not.toContain(key);
      expect(out).toContain("If the app's repository is public, it becomes public.");
      expect(c.calls.map((x) => x.name)).toEqual(['status', 'config']);
    });

    it('sends it with the answer; without it nothing is printed or read', async () => {
      const c = client();
      t.answers.push('ASF-1');
      expect(await adjustCommand(t.deps, c.client, 'ASF-1', { answer, remember: ['2'] })).toBe(0);
      expect(c.calls.at(-1)?.input).toMatchObject({
        answers: [
          { n: 1, text: 'one array' },
          { n: 2, text: 'yes', remember: true },
        ],
      });
      const plain = client();
      t.answers.push('ASF-1');
      expect(await adjustCommand(t.deps, plain.client, 'ASF-1', { answer })).toBe(0);
      expect(plain.calls.map((x) => x.name)).toEqual(['status', 'adjust']);
      expect(t.stdout().match(/It will remember/g)).toHaveLength(1);
    });

    it('refuses what it cannot keep, before any call', async () => {
      const answers = parseAdjustAnswers(answer);
      for (const pair of ['x', '0', '1:a', '3', '1=', '1= ', '1=a\nb', `1=${'a'.repeat(301)}`])
        expect(() => withRemember(answers, [pair]), pair).toThrow(CliError);
      expect(() => withRemember(answers, ['1', '1=a'])).toThrow('given twice');
      expect(() => assertAdjustPossible(t.deps, { note: 'a', remember: ['1'] })).toThrow('goes with --answer');
    });

    it('a plan that only writes specs is told so', async () => {
      const c = client(undefined, briefView({}, { ...QUESTIONED, route: 'program' }));
      const e = await refusal(adjustCommand(t.deps, c.client, 'ASF-1', { answer, remember: ['1'] }));
      expect(e.message).toContain('leave --remember out');
      expect(c.calls.map((x) => x.name)).toEqual(['status']);
    });
  });

  it('adjust --answer prints the whole brief and sends nothing when the typed key differs', async () => {
    const { client, calls } = recordingClient({ status: () => drafted() });
    t.answers.push('ASF-2');
    expect(await adjustCommand(t.deps, client, 'ASF-1', { answer: ['1=one array', '2=yes'] })).toBe(1);
    expect(t.stdout()).toContain(QUESTIONED.title);
    expect(t.stdout()).toContain(QUESTIONED.questions[0]);
    expect(t.prompts).toHaveLength(1);
    expect(t.prompts[0]).toContain('Type ASF-1');
    expect(calls.map((c) => c.name)).toEqual(['status']);
    expect(t.stderr()).toContain('Not accepted.');
  });

  it('adjust --answer sends the typed key, the shown version and hash, the answers and the user token', async () => {
    const brief = briefView({ version: 2 }, QUESTIONED);
    const { client, calls } = recordingClient({
      status: () => drafted(brief),
      adjust: (i: ActionInput<'adjust'>) => ({ key: i.key, runId: RUN_ID, state: 'queued' }),
    });
    t.answers.push('ASF-1');
    expect(await adjustCommand(t.deps, client, 'ASF-1', { answer: ['2=yes', '1=one array'] })).toBe(0);
    const sent = calls.find((c) => c.name === 'adjust')?.input as Extract<ActionInput<'adjust'>, { mode: 'accept' }>;
    expect(sent.mode).toBe('accept');
    expect(sent.confirmKey).toBe('ASF-1');
    expect(sent.version).toBe(2);
    expect(sent.sha256).toBe(brief.sha256);
    expect(sent.answers).toEqual([
      { n: 2, text: 'yes' },
      { n: 1, text: 'one array' },
    ]);
    expect(sent.userToken.length).toBeGreaterThan(0);
    expect(t.stdout()).toContain(`Accepted ASF-1 with your answers: run ${RUN_ID} is queued`);
  });

  it('parses <n>=<text> pairs: each question once, a text that is not empty', () => {
    expect(parseAdjustAnswers(['1=a=b', '2=-dash'])).toEqual([
      { n: 1, text: 'a=b' },
      { n: 2, text: '-dash' },
    ]);
    expect(() => parseAdjustAnswers(['1=a', '1=b'])).toThrow('answered twice');
    expect(() => parseAdjustAnswers(['1='])).toThrow('empty');
    expect(() => parseAdjustAnswers(['x=a'])).toThrow('not <n>=<text>');
    expect(() => parseAdjustAnswers(['0=a'])).toThrow('not <n>=<text>');
  });

  it('adjust takes exactly one of --note and --answer', () => {
    expect(() => assertAdjustPossible(t.deps, {})).toThrow('either --note or --answer');
    expect(() => assertAdjustPossible(t.deps, { note: 'n', answer: ['1=a'] })).toThrow('either --note or --answer');
    expect(() => assertAdjustPossible(t.deps, { note: '   ' })).toThrow('the note is empty');
  });
});
