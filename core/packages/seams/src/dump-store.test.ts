// The dump store's pure rules (inv-82; request ahead-v08-ops 1): the `age` header check every store
// applies before a byte leaves, and the dump names. The rules are api's; the fixtures the seam's.
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ageFile, armoredAge, clearDump, scryptAgeFile, sshAgeFile } from './contract/dump-fixtures.js';
import { AGE_HEADER_MAX, AGE_MAGIC, checkAgeHeader, dumpName, isDumpName } from './index.js';

describe('checkAgeHeader', () => {
  it('accepts X25519 headers (one or more recipients, with grease) and reports the header length', () => {
    for (const f of [
      ageFile(),
      ageFile(randomBytes(10), { recipients: 3 }),
      ageFile(randomBytes(10), { grease: true }),
    ]) {
      const c = checkAgeHeader(f);
      expect(c.ok).toBe(true);
      if (c.ok)
        expect(f.subarray(c.headerBytes - 48, c.headerBytes).toString('latin1')).toMatch(/^--- [A-Za-z0-9+/]{43}\n$/);
    }
  });

  it('asks for more bytes on every prefix of a valid header, and never accepts one early', () => {
    const f = ageFile(Buffer.alloc(0), { grease: true });
    for (let i = 0; i < f.length; i += 1)
      expect(checkAgeHeader(f.subarray(0, i))).toEqual({ ok: false, reason: 'need-more' });
    expect(checkAgeHeader(f).ok).toBe(true);
  });

  it('refuses clear text, armored age, passphrase and SSH recipients, and malformed headers', () => {
    expect(checkAgeHeader(clearDump())).toEqual({ ok: false, reason: 'not-age' });
    expect(checkAgeHeader(Buffer.from('-- PostgreSQL database dump'))).toEqual({ ok: false, reason: 'not-age' });
    expect(checkAgeHeader(armoredAge())).toEqual({ ok: false, reason: 'not-age' });
    expect(checkAgeHeader(scryptAgeFile())).toEqual({ ok: false, reason: 'age-recipient' });
    expect(checkAgeHeader(sshAgeFile())).toEqual({ ok: false, reason: 'age-recipient' });
    const m = AGE_MAGIC;
    const k = 'A'.repeat(43);
    for (const bad of [
      `${m}--- ${k}\n`, // no stanza
      `${m}-> X25519 short\n${k}\n--- ${k}\n`, // share is not 32 bytes
      `${m}-> X25519 ${k} extra\n${k}\n--- ${k}\n`, // extra argument
      `${m}-> X25519 ${k}\n${'A'.repeat(65)}\n--- ${k}\n`, // body line too long
      `${m}-> X25519 ${k}\n${k}\n--- short\n`, // bad MAC
      `${m}garbage\n`,
      `${m}-> X25519 ${k}\n*not base64*\n--- ${k}\n`,
      `${m}-> é\n${k}\n--- ${k}\n`,
    ]) {
      expect(checkAgeHeader(Buffer.from(bad, 'latin1')), JSON.stringify(bad)).toEqual({ ok: false, reason: 'not-age' });
    }
    // Only grease: no real recipient.
    expect(checkAgeHeader(Buffer.from(`${m}-> x-grease\n\n--- ${k}\n`, 'latin1'))).toEqual({
      ok: false,
      reason: 'age-recipient',
    });
  });

  it('refuses a header that never ends within the limit', () => {
    const k = 'A'.repeat(64);
    const long = Buffer.from(
      `${AGE_MAGIC}-> X25519 ${'A'.repeat(43)}\n${`${k}\n`.repeat(AGE_HEADER_MAX / 64)}`,
      'latin1',
    );
    expect(checkAgeHeader(long)).toEqual({ ok: false, reason: 'not-age' });
  });
});

describe('dump names', () => {
  it('dumpName is UTC, sortable and a valid name', () => {
    const n = dumpName(new Date('2026-12-01T02:30:05.999Z'));
    expect(n).toBe('asf-20261201T023005Z.dump.age');
    expect(isDumpName(n)).toBe(true);
    expect(dumpName(new Date('2026-12-02T00:00:00Z')) > n).toBe(true);
  });
});
