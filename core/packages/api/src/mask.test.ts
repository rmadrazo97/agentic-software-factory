import { describe, expect, it } from 'vitest';
import { MASK_RULES, mask, maskDeep, maskLine } from './mask.js';

// The pattern table (invariant 15): one row per rule, plus text that must survive untouched.
// Built at run time: onboarding's secret scan blocks a key header even in a test file (issue 24).
const pemBegin = (kind: string): string => ['-----BEGIN', kind, 'PRIVATE KEY-----'].join(' ');

const MASKED: [rule: string, input: string, output: string][] = [
  ['email', 'mail jane.doe+x@example.co.uk now', 'mail [email] now'],
  ['phone-international', 'call +44 20 7946 0958 today', 'call [phone] today'],
  ['phone-international', 'call +1-555-123-4567', 'call [phone]'],
  ['phone-national', 'call (555) 123-4567 or 555.123.4567', 'call [phone] or [phone]'],
  ['phone-trunk', 'ring 020 7946 0958', 'ring [phone]'],
  ['card-number', 'card 4111 1111 1111 1111 exp', 'card [card] exp'],
  ['card-number', 'card 4111-1111-1111-1111', 'card [card]'],
  ['card-number', '5500005555555559', '[card]'],
  ['anthropic-key', 'key sk-ant-api03-AbCdEf_123-xyz', 'key [anthropic-key]'],
  // Built by concatenation so no fixture looks like a secret to a scanner (plan-v0.7 inv-63).
  [
    'openrouter-key',
    `key ${['sk', 'or', 'v1', '0123456789abcdef'.repeat(4)].join('-')} end`,
    'key [openrouter-key] end',
  ],
  ['github-token', 'ghp_0123456789abcdefghijABCDEFGHIJ012345', '[github-token]'],
  ['github-token', 'x ghs_0123456789abcdefghij0123 y', 'x [github-token] y'],
  ['github-token', 'github_pat_11ABCDEFG0123456789_abcdefghijklmnop', '[github-token]'],
  ['slack-token', 'xoxb-1234-5678-abcdEFGH', '[slack-token]'],
  ['slack-token', 'xapp-1-A0123-456-abcdef', '[slack-token]'],
  ['slack-token', 'xoxp-1234567890-abc', '[slack-token]'],
  ['factory-token', 'asfr_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG', '[factory-token]'],
  ['pem-block', `a\n${pemBegin('RSA')}\nMIIE\nabc\n-----END RSA PRIVATE KEY-----\nb`, 'a\n[pem]\nb'],
  ['pem-unterminated', `x ${pemBegin('OPENSSH')}\nb3Blbn`, 'x [pem]'],
  ['authorization-header', 'Authorization: Bearer abc.def.ghi', 'Authorization: [masked]'],
  ['authorization-header', 'authorization=Basic dXNlcjpwYXNz', 'authorization=[masked]'],
  ['bearer-value', 'use bearer eyJhbGciOi.eyJzdWIi0.sig123', 'use bearer [masked]'],
];

const KEPT = [
  'ASF-12 merged on 2026-11-30 at 10:00',
  'version 2.1.332 and v1.2.3, ip 10.0.0.1',
  'run 3f2b8c1e-9a4d-4c3e-8f1a-2b3c4d5e6f70',
  'commit 0123456789abcdef0123456789abcdef01234567',
  'timestamp 1700000000000 and count 1234567890123',
  'Add a --json flag to the export command',
  'the token bucket and a bearer of news',
  'see https://github.com/owner/repo/pull/12',
];

describe('mask pattern table', () => {
  it.each(MASKED)('%s: %j', (_rule, input, output) => {
    expect(mask(input)).toBe(output);
  });
  it.each(KEPT)('keeps %j', (input) => {
    expect(mask(input)).toBe(input);
  });
  it('every rule has at least one row', () => {
    const covered = new Set(MASKED.map(([r]) => r));
    for (const r of MASK_RULES) expect(covered, r.name).toContain(r.name);
  });
  it('is idempotent', () => {
    for (const [, input] of MASKED) expect(mask(mask(input))).toBe(mask(input));
  });
  it('masks a token hidden by a zero-width character or fullwidth letters', () => {
    expect(mask('key s\u200bk-ant-api03-AbCdEf_123-xyz')).toBe('key [anthropic-key]');
    expect(mask('ghp_0123456789\u2060abcdefghijABCDEFGHIJ012345')).toBe('[github-token]');
    expect(mask('\uff53\uff4b-ant-api03-AbCdEf_123-xyz')).toBe('[anthropic-key]');
    const odd = 'e\u200d\u0301 \uffa0x\u0301';
    expect(mask(mask(odd))).toBe(mask(odd));
  });
  it('masks deep structures and leaves non-strings', () => {
    expect(maskDeep({ a: ['x@y.io', 3], b: { c: 'sk-ant-12345678' }, d: null })).toEqual({
      a: ['[email]', 3],
      b: { c: '[anthropic-key]' },
      d: null,
    });
  });
  it('maskLine collapses and caps', () => {
    expect(maskLine('a\n b   ghp_0123456789abcdefghijABCDEF', 100)).toBe('a b [github-token]');
    expect([...maskLine('x'.repeat(200), 80)]).toHaveLength(80);
  });
});
