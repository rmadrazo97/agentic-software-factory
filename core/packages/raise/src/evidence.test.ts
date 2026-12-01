// inv-40: evidence is re-run, never believed. One table per kind, with the payloads the review
// and an adversarial agent would send.
import { describe, expect, it } from 'vitest';
import {
  evaluateCommand,
  evaluateQuote,
  evaluateRun,
  evidenceAfterInterruption,
  isTrivialScript,
  planCommandCheck,
  planQuoteCheck,
  quotePathAllowed,
  quoteWeakness,
} from './evidence.js';

const enc = (s: string) => new TextEncoder().encode(s);
const FILE = `export function parseOrder(cart: Cart): Order {\n  return cart.items.map((i) => i.price).reduce(sum, 0);\n}\n`;
const GOOD = 'return cart.items.map((i) => i.price).reduce(sum, 0);';

describe('quote: meaningful, verbatim, at an allowed path', () => {
  it('the review blocker: a one-character quote is never checked, even when found', () => {
    expect(quoteWeakness('r')).toBe('too-short');
    expect(planQuoteCheck({ kind: 'quote', path: 'src/orders.ts', quote: 'r' }, [])).toEqual({ result: 'unverified' });
    expect(evaluateQuote('r', enc(FILE))).toBe('unverified');
  });

  it('a 39-character quote is unverified; a 40-character one can be checked', () => {
    const q40 = 'xport function parseOrder(cart: Cart): O';
    expect([...q40].length).toBe(40);
    expect(evaluateQuote(q40.slice(0, 39), enc(FILE))).toBe('unverified');
    expect(evaluateQuote(q40, enc(FILE))).toBe('checked');
    // Edge white space does not count towards the 40.
    expect(evaluateQuote('export function parseOrder(cart: Cart): ', enc(FILE))).toBe('unverified');
  });

  it.each([
    ['padding with spaces does not count', `${' '.repeat(30)}return cart;${' '.repeat(30)}`, 'too-short'],
    ['40 dashes', '-'.repeat(40), 'too-few-letters'],
    ['braces and new lines', '}\n'.repeat(40), 'too-few-letters'],
    ['one letter repeated', 'a'.repeat(60), 'too-repetitive'],
    ['two letters alternating', 'ab'.repeat(30), 'too-repetitive'],
    ['zero-width characters', '​'.repeat(60), 'too-few-letters'],
    ['punctuation soup', '(){}[];:,.<>=+-*/&|!?'.repeat(3), 'too-few-letters'],
    ['over 1000', `${GOOD} `.repeat(30), 'too-long'],
  ])('%s is too weak', (_n, quote, why) => {
    expect(quoteWeakness(quote)).toBe(why);
    expect(evaluateQuote(quote, enc(quote.repeat(2)))).toBe('unverified');
  });

  it('is matched verbatim: no case folding, no white-space folding, no normalisation', () => {
    expect(evaluateQuote(GOOD, enc(FILE))).toBe('checked');
    expect(evaluateQuote(GOOD.toUpperCase(), enc(FILE))).toBe('unverified');
    expect(evaluateQuote(GOOD.replace('  ', ' '), enc(FILE.replace('(i) =>', '(i)  =>')))).toBe('unverified');
    const line = `const label = "${'café'.normalize('NFC')} au lait, served hot and fresh";`;
    expect(evaluateQuote(line, enc(line))).toBe('checked');
    expect(evaluateQuote(line.normalize('NFD'), enc(line))).toBe('unverified');
  });

  it('a missing file or one that is not valid UTF-8 is unverified', () => {
    expect(evaluateQuote(GOOD, null)).toBe('unverified');
    const bad = new Uint8Array([...enc(GOOD), 0xff, 0xfe]);
    expect(evaluateQuote(GOOD, bad)).toBe('unverified');
  });

  it.each([
    ['../etc/passwd'],
    ['/etc/passwd'],
    ['src/../../x'],
    ['./src/a.ts'],
    ['src\\a.ts'],
    ['src//a.ts'],
    ['.github/workflows/ci.yml'],
    ['.GitHub/workflows/ci.yml'],
    ['.factory/factory.yaml'],
    ['.FACTORY/factory.yaml'],
    ['.claude/settings.json'],
    ['packages/x/.mcp.json'],
    ['CODEOWNERS'],
    ['codeowners'],
    ['.git/config'],
    ['.gitmodules'],
    ['secrets/prod.env'],
    ['Secrets/prod.env'],
    ['config/.env.local'],
    ['src/a‮.ts'],
    ['src/a​.ts'],
    ['src/\u0000a.ts'],
  ])('path %s is refused before anything is read', (path) => {
    const deny = ['secrets/**', '.env*'];
    expect(quotePathAllowed(path, deny)).toBe(false);
    expect(planQuoteCheck({ kind: 'quote', path, quote: GOOD }, deny)).toEqual({ result: 'unverified' });
  });

  it('an ordinary path is read', () => {
    expect(planQuoteCheck({ kind: 'quote', path: 'src/orders.ts', quote: GOOD }, ['secrets/**'])).toEqual({
      read: 'src/orders.ts',
    });
  });
});

describe('command: runs and fails', () => {
  it.each([
    [1, 'checked'],
    [2, 'checked'],
    [125, 'checked'],
    [0, 'unverified'],
    [126, 'unverified'],
    [127, 'unverified'],
    [128, 'unverified'],
    [137, 'unverified'],
    [255, 'unverified'],
    [-1, 'unverified'],
  ])('exit %i is %s', (code, result) => {
    expect(evaluateCommand({ exitCode: code, timedOut: false })).toBe(result);
  });

  it('a signal or a timeout is unverified, whatever the code', () => {
    expect(evaluateCommand({ exitCode: null, timedOut: false })).toBe('unverified');
    expect(evaluateCommand({ exitCode: 1, timedOut: true })).toBe('unverified');
  });

  it('the plan: sh -e from stdin, an empty environment, 5 minutes; the script is on no argv', () => {
    const script = 'npm test -- --grep "CANARY-script"';
    const p = planCommandCheck({ kind: 'command', script });
    expect(p).toEqual({ run: { argv: ['/bin/sh', '-e', '-s'], env: {}, stdin: script, timeoutMs: 300_000 } });
    if ('run' in p) expect(p.run.argv.join(' ')).not.toContain('CANARY');
  });

  it.each([
    'exit 1',
    'false',
    '  exit 3  # fails, honest',
    '#!/bin/sh\nset -e\nfalse',
    'true && false',
    '! true',
    ':; exit 2',
    '[ ]',
    'kill $$',
    'kill -9 $$',
    'return 1',
  ])('a script that fails by itself is unverified without a run: %j', (script) => {
    expect(isTrivialScript(script)).toBe(true);
    expect(planCommandCheck({ kind: 'command', script })).toEqual({ result: 'unverified' });
  });

  it.each(['npm test -- orders', 'node scripts/repro.mjs', 'grep -q "TODO" src/a.ts && exit 1', 'pnpm vitest run x'])(
    'a script that touches the repo is run: %j',
    (script) => {
      expect(isTrivialScript(script)).toBe(false);
    },
  );
});

describe('run: another run of this app that failed or was refused', () => {
  const raiser = { runId: '11111111-1111-4111-8111-111111111111', app: 'web' };
  const other = '22222222-2222-4222-8222-222222222222';
  it('checked when it exists, is another run of the app and failed', () => {
    expect(evaluateRun({ kind: 'run', runId: other }, raiser, { app: 'web', failedOrRefused: true })).toBe('checked');
  });
  it('the raiser own run does not count, in any letter case', () => {
    const own = { kind: 'run' as const, runId: raiser.runId.toUpperCase() };
    expect(evaluateRun(own, raiser, { app: 'web', failedOrRefused: true })).toBe('unverified');
  });
  it('a missing run, another app, or a run with no failed or refused row is unverified', () => {
    expect(evaluateRun({ kind: 'run', runId: other }, raiser, null)).toBe('unverified');
    expect(evaluateRun({ kind: 'run', runId: other }, raiser, { app: 'api', failedOrRefused: true })).toBe(
      'unverified',
    );
    expect(evaluateRun({ kind: 'run', runId: other }, raiser, { app: 'web', failedOrRefused: false })).toBe(
      'unverified',
    );
  });
});

describe('tries', () => {
  it('a check cut short is tried again, and is unverified after three', () => {
    expect(evidenceAfterInterruption(0)).toBeNull();
    expect(evidenceAfterInterruption(1)).toBeNull();
    expect(evidenceAfterInterruption(2)).toBe('unverified');
  });
});
