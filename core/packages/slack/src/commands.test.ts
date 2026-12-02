import { describe, expect, it } from 'vitest';
import { parseCommand } from './commands.js';

describe('v1.x ASK: ask <question>', () => {
  it('the rest of the message is the question, as data; empty or over 1000 characters is help', () => {
    expect(parseCommand('ask how do refunds work?')).toEqual({ kind: 'ask', question: 'how do refunds work?' });
    expect(parseCommand('ask   ')).toEqual({ kind: 'help', problem: 'bad-arguments' });
    expect(parseCommand(`ask ${'x'.repeat(1001)}`)).toEqual({ kind: 'help', problem: 'bad-arguments' });
  });
});

describe('parseCommand', () => {
  it('reads each command', () => {
    expect(parseCommand('status')).toEqual({ kind: 'status', key: null });
    expect(parseCommand('  Status asf-12 ')).toEqual({ kind: 'status', key: 'ASF-12' });
    expect(parseCommand('needs-you')).toEqual({ kind: 'needs-you' });
    expect(parseCommand('needsyou')).toEqual({ kind: 'needs-you' });
    expect(parseCommand('needs you')).toEqual({ kind: 'needs-you' });
    expect(parseCommand('pause')).toEqual({ kind: 'pause' });
    expect(parseCommand('RESUME')).toEqual({ kind: 'resume' });
    expect(parseCommand('kill ASF-3')).toEqual({ kind: 'kill', target: { key: 'ASF-3' } });
    expect(parseCommand('kill --all')).toEqual({ kind: 'kill', target: { all: true } });
    expect(parseCommand('accept ASF-3')).toEqual({ kind: 'accept', key: 'ASF-3' });
    expect(parseCommand('accept')).toEqual({ kind: 'accept', key: null });
    expect(parseCommand('help')).toEqual({ kind: 'help', problem: null });
    expect(parseCommand('retry asf-3')).toEqual({ kind: 'retry', key: 'ASF-3' });
    expect(parseCommand('brief ASF-9')).toEqual({ kind: 'brief', key: 'ASF-9' });
    expect(parseCommand('config')).toEqual({ kind: 'config', refresh: false });
    expect(parseCommand('config --refresh')).toEqual({ kind: 'config', refresh: true });
    expect(parseCommand('onboard https://github.com/me/shop --name shop')).toEqual({
      kind: 'onboard',
      repo: 'https://github.com/me/shop',
      name: 'shop',
    });
    expect(parseCommand('answer ASF-9 1 --recommended')).toEqual({
      kind: 'answer',
      key: 'ASF-9',
      answers: [{ n: 1, recommended: true }],
    });
    for (const name of ['validate', 'start', 'up', 'logout', 'install']) {
      expect(parseCommand(name)).toEqual({ kind: 'cli-only', name });
    }
  });

  it('retry and brief take exactly one key', () => {
    for (const text of ['retry', 'retry ASF-0', 'retry ASF-1 ASF-2', 'brief', 'brief all']) {
      expect(parseCommand(text)).toEqual({ kind: 'help', problem: 'bad-key' });
    }
    expect(parseCommand('config now')).toEqual({ kind: 'help', problem: 'bad-arguments' });
  });

  it('request keeps the text exactly as typed after the command and --app', () => {
    const text = 'Add  a flag\n\n  with `code` & <stuff>  ';
    expect(parseCommand(`request ${text}`)).toEqual({ kind: 'request', app: null, text });
    expect(parseCommand(`request --app my-app ${text}`)).toEqual({ kind: 'request', app: 'my-app', text });
    expect(parseCommand(`request --app=my-app ${text}`)).toEqual({ kind: 'request', app: 'my-app', text });
    expect(parseCommand('request\nkill --all')).toEqual({ kind: 'request', app: null, text: 'kill --all' });
  });

  it('a request text is never read for commands or options past --app', () => {
    expect(parseCommand('request accept ASF-1')).toEqual({ kind: 'request', app: null, text: 'accept ASF-1' });
    expect(parseCommand('request --app a --app b x')).toEqual({ kind: 'request', app: 'a', text: '--app b x' });
  });

  it('bad input is help, never an action', () => {
    expect(parseCommand('request')).toEqual({ kind: 'help', problem: 'empty-request' });
    expect(parseCommand('request --app my-app   ')).toEqual({ kind: 'help', problem: 'empty-request' });
    expect(parseCommand('request --app')).toEqual({ kind: 'help', problem: 'bad-app' });
    expect(parseCommand('request --app ../x y')).toEqual({ kind: 'help', problem: 'bad-app' });
    expect(parseCommand(`request ${'x'.repeat(8001)}`)).toEqual({ kind: 'help', problem: 'request-too-long' });
    expect(parseCommand('status ASF-0')).toEqual({ kind: 'help', problem: 'bad-key' });
    expect(parseCommand('status ASF-1 ASF-2')).toEqual({ kind: 'help', problem: 'bad-key' });
    expect(parseCommand('kill')).toEqual({ kind: 'help', problem: 'bad-key' });
    expect(parseCommand('kill all')).toEqual({ kind: 'help', problem: 'bad-key' });
    expect(parseCommand('pause now')).toEqual({ kind: 'help', problem: 'bad-arguments' });
    expect(parseCommand('hello there')).toEqual({ kind: 'help', problem: 'unknown' });
    expect(parseCommand('')).toEqual({ kind: 'help', problem: 'unknown' });
  });

  it('answer: quoted texts (straight or smart quotes) and --recommended, the texts exactly as typed', () => {
    expect(parseCommand('answer asf-9 1 "Use  the <blue> one" 2 --recommended 3 “Keep it\nsmall”')).toEqual({
      kind: 'answer',
      key: 'ASF-9',
      answers: [
        { n: 1, text: 'Use  the <blue> one' },
        { n: 2, recommended: true },
        { n: 3, text: 'Keep it\nsmall' },
      ],
    });
    // The last answer may be unquoted: the rest of the message, never read for commands.
    expect(parseCommand('answer ASF-9 2 --recommended 1 accept ASF-1 and kill --all')).toEqual({
      kind: 'answer',
      key: 'ASF-9',
      answers: [
        { n: 2, recommended: true },
        { n: 1, text: 'accept ASF-1 and kill --all' },
      ],
    });
    expect(parseCommand('answer ASF-9 1 "a"\n2 "b"')).toMatchObject({ answers: [{ n: 1 }, { n: 2 }] });
  });

  it('answer: bad shapes are help, never an action', () => {
    const bad: [string, string][] = [
      ['answer', 'bad-key'],
      ['answer 1 "x"', 'bad-key'],
      ['answer ASF-9', 'bad-answers'],
      ['answer ASF-9 1', 'bad-answers'],
      ['answer ASF-9 1 ""', 'bad-answers'],
      ['answer ASF-9 1 "   "', 'bad-answers'],
      ['answer ASF-9 1 "open', 'bad-answers'],
      ['answer ASF-9 1 "a"b', 'bad-answers'],
      ['answer ASF-9 0 "a"', 'bad-answers'],
      ['answer ASF-9 6 "a"', 'bad-answers'],
      ['answer ASF-9 1 "a" 1 "b"', 'bad-answers'],
      ['answer ASF-9 1 "a" x', 'bad-answers'],
      ['answer ASF-9 one "a"', 'bad-answers'],
      ['answer ASF-9 1 --recommended 2', 'bad-answers'],
      [`answer ASF-9 1 "${'x'.repeat(1001)}"`, 'answer-too-long'],
      [`answer ASF-9 1 ${'x'.repeat(1001)}`, 'answer-too-long'],
    ];
    for (const [text, problem] of bad) expect(parseCommand(text), text).toEqual({ kind: 'help', problem });
    expect(parseCommand(`answer ASF-9 1 "${'x'.repeat(1000)}"`)).toMatchObject({ kind: 'answer' });
  });

  it('onboard: a GitHub repo URL (as Slack wraps it) and --name, in either order', () => {
    const want = { kind: 'onboard', repo: 'https://github.com/me/shop', name: 'shop' };
    expect(parseCommand('onboard <https://github.com/me/shop> --name shop')).toEqual(want);
    expect(parseCommand('onboard <https://github.com/me/shop|github.com/me/shop> --name=shop')).toEqual(want);
    expect(parseCommand('onboard --name shop https://github.com/me/shop')).toEqual(want);
    const bad: [string, string][] = [
      ['onboard', 'bad-repo'],
      ['onboard --name shop', 'bad-repo'],
      ['onboard https://github.com/me/shop', 'bad-app'],
      ['onboard https://github.com/me/shop --name', 'bad-arguments'],
      ['onboard https://github.com/me/shop --name ../x', 'bad-app'],
      ['onboard https://github.com/me/shop --name a --name b', 'bad-arguments'],
      ['onboard https://github.com/me/shop https://github.com/me/other --name shop', 'bad-arguments'],
      ['onboard http://github.com/me/shop --name shop', 'bad-repo'],
      ['onboard https://github.com/me/shop.git --name shop', 'bad-repo'],
      ['onboard https://user:pw@github.com/me/shop --name shop', 'bad-repo'],
      ['onboard <https://evil.example/me/shop|https://github.com/me/shop> --name shop', 'bad-repo'],
    ];
    for (const [text, problem] of bad) expect(parseCommand(text), text).toEqual({ kind: 'help', problem });
  });
});
