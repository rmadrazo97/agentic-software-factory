import { describe, expect, it } from 'vitest';
import { parseCommand } from './commands.js';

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
    expect(parseCommand('retry ASF-3')).toEqual({ kind: 'cli-only', name: 'retry' });
    expect(parseCommand('config')).toEqual({ kind: 'cli-only', name: 'config' });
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
});
