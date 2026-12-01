import { describe, expect, it } from 'vitest';
import { digestsEqual, signAlert, signGithub, verifyAlertSignature, verifyGithubSignature } from './verify.js';

const enc = (s: string) => Buffer.from(s, 'utf8');

describe('GitHub signature (X-Hub-Signature-256)', () => {
  // Test vector from GitHub's "Validating webhook deliveries" page.
  const secret = enc("It's a Secret to Everybody");
  const body = enc('Hello, World!');
  const documented = 'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17';

  it("matches GitHub's documented test vector", () => {
    expect(signGithub(secret, body)).toBe(documented);
    expect(verifyGithubSignature(secret, body, documented)).toBe(true);
  });

  it('refuses a body that differs by one byte, a different secret, or a missing header', () => {
    expect(verifyGithubSignature(secret, enc('Hello, World?'), documented)).toBe(false);
    expect(verifyGithubSignature(enc("It's a secret to everybody"), body, documented)).toBe(false);
    expect(verifyGithubSignature(secret, body, undefined)).toBe(false);
    expect(verifyGithubSignature(secret, body, '')).toBe(false);
  });

  it.each([
    ['upper-case hex', `sha256=${documented.slice('sha256='.length).toUpperCase()}`],
    ['upper-case scheme', `SHA256=${documented.slice('sha256='.length)}`],
    ['SHA-1 scheme', 'sha1=757107ea0eb2509fc211221cce984b8a37570b6d'],
    ['no prefix', documented.slice('sha256='.length)],
    ['truncated', documented.slice(0, -2)],
    ['one hex digit longer', `${documented}0`],
    ['surrounding space', ` ${documented}`],
    ['trailing space', `${documented} `],
    ['two values joined by a proxy', `${documented}, ${documented}`],
    ['non-hex', documented.replace(/.$/, 'g')],
  ])('refuses a malformed header: %s', (_name, header) => {
    expect(verifyGithubSignature(secret, body, header)).toBe(false);
  });

  it('verifies the exact raw bytes: re-serialised JSON with the same meaning fails', () => {
    const raw = enc('{"a":1,"b":2}');
    const header = signGithub(secret, raw);
    expect(verifyGithubSignature(secret, enc('{"b":2,"a":1}'), header)).toBe(false);
    expect(verifyGithubSignature(secret, enc('{"a": 1,"b":2}'), header)).toBe(false);
    expect(verifyGithubSignature(secret, raw, header)).toBe(true);
  });
});

describe('alert signature (asf-hook-v1)', () => {
  const secret = enc('alert-secret-0123456789abcdef0123456789abcdef');
  const body = enc('{"alert_id":"INC-1","firing":true}');
  const base = { source: 'sensor', timestamp: 1_796_000_000, deliveryId: 'd-1', body };

  it('round-trips', () => {
    const h = signAlert(secret, base);
    expect(
      verifyAlertSignature(secret, {
        source: 'sensor',
        timestamp: h['x-asf-timestamp'] as string,
        deliveryId: 'd-1',
        body,
        header: h['x-asf-signature'],
      }),
    ).toBe(true);
  });

  it.each([
    ['another source', { source: 'sensor-b' }],
    ['another timestamp', { timestamp: '1796000001' }],
    ['another delivery ID', { deliveryId: 'd-2' }],
    ['another body', { body: enc('{"alert_id":"INC-1","firing":false}') }],
  ])('binds the signature to %s', (_n, change) => {
    const h = signAlert(secret, base);
    const input = {
      source: 'sensor',
      timestamp: h['x-asf-timestamp'] as string,
      deliveryId: 'd-1',
      body,
      header: h['x-asf-signature'],
      ...change,
    };
    expect(verifyAlertSignature(secret, input)).toBe(false);
  });

  it('refuses the GitHub prefix and a malformed header', () => {
    const h = signAlert(secret, base);
    const hex = (h['x-asf-signature'] as string).slice(3);
    const input = { source: 'sensor', timestamp: '1796000000', deliveryId: 'd-1', body };
    expect(verifyAlertSignature(secret, { ...input, header: `sha256=${hex}` })).toBe(false);
    expect(verifyAlertSignature(secret, { ...input, header: `v1=${hex.toUpperCase()}` })).toBe(false);
    expect(verifyAlertSignature(secret, { ...input, header: undefined })).toBe(false);
  });
});

describe('digestsEqual', () => {
  it('compares 32-byte digests only', () => {
    const a = Buffer.alloc(32, 1);
    expect(digestsEqual(a, Buffer.alloc(32, 1))).toBe(true);
    expect(digestsEqual(a, Buffer.alloc(32, 2))).toBe(false);
    expect(digestsEqual(a, Buffer.alloc(31, 1))).toBe(false);
    expect(digestsEqual(Buffer.alloc(0), Buffer.alloc(0))).toBe(false);
  });
});
