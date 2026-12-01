// The pure parts of the proposed contract: the `age` header check, dump names, `DeployConfig.dump`
// (inv-82: no field and no value that is an identity), the restore check's comparison, the
// install gate and its event.
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AGE_HEADER_MAX,
  AGE_MAGIC,
  ageHours,
  checkAgeHeader,
  compareRowCounts,
  DeployDumpConfigSchema,
  dumpName,
  InstallRestoreCheckedSchema,
  installGate,
  isDumpName,
} from './proposed-contract.js';
import {
  ageEncrypt,
  ageFile,
  ageKeyPair,
  armoredAge,
  clearDump,
  hasAge,
  scryptAgeFile,
  sshAgeFile,
} from './testing/fixtures.js';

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

  it.skipIf(!hasAge())('accepts what the real `age -r` writes', () => {
    const { recipient } = ageKeyPair();
    const enc = ageEncrypt(randomBytes(1000), recipient);
    expect(checkAgeHeader(enc).ok).toBe(true);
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

const recipient = `age1${'q'.repeat(58)}`;
const good = {
  adapter: 's3',
  bucket: 'acme-asf-dumps',
  prefix: 'asf/shop-host',
  region: 'eu-central-1',
  recipients: [recipient],
  at: '02:30',
};

describe('inv-82: DeployConfig.dump holds no identity', () => {
  it('accepts the recipient (public half) only', () => {
    expect(DeployDumpConfigSchema.safeParse(good).success).toBe(true);
    expect(DeployDumpConfigSchema.safeParse({ ...good, endpoint: 'https://s3.example.net' }).success).toBe(true);
  });

  it('has exactly these fields: none is an identity, key, token or secret', () => {
    const fields = Object.keys(DeployDumpConfigSchema.shape).sort();
    expect(fields).toEqual(['adapter', 'at', 'bucket', 'endpoint', 'prefix', 'recipients', 'region']);
    for (const f of fields) expect(f).not.toMatch(/identity|secret|key|token|password|credential/i);
  });

  it('refuses an identity field, an identity as a recipient or anywhere else, and credentials in the endpoint', () => {
    const identity = ['AGE-SECRET-KEY-1', 'Q'.repeat(58)].join('');
    for (const bad of [
      { ...good, identity },
      { ...good, identityFile: '/etc/asf/dump.key' },
      { ...good, recipients: [identity] },
      { ...good, recipients: [] },
      { ...good, prefix: identity.toLowerCase() },
      { ...good, accessKeyId: 'x' },
      { ...good, endpoint: 'http://s3.example.net' },
      { ...good, endpoint: 'https://k:s@s3.example.net' },
      { ...good, endpoint: 'https://s3.example.net/bucket' },
      { ...good, at: '24:00' },
      { ...good, recipients: [recipient, recipient, recipient, recipient, recipient] },
    ]) {
      expect(DeployDumpConfigSchema.safeParse(bad).success, JSON.stringify(Object.keys(bad))).toBe(false);
    }
  });
});

describe('restore check and install gate', () => {
  it('compareRowCounts: exact per table, both ways; nothing counted proves nothing', () => {
    expect(compareRowCounts({ runs: 3, run_log: 10 }, { run_log: 10, runs: 3 })).toEqual({
      ok: true,
      tables: 2,
      mismatched: [],
    });
    expect(compareRowCounts({ runs: 3 }, { runs: 2 })).toMatchObject({ ok: false, mismatched: ['runs'] });
    expect(compareRowCounts({ runs: 3 }, {})).toMatchObject({ ok: false, mismatched: ['runs'] });
    expect(compareRowCounts({ runs: 3 }, { runs: 3, extra: 0 })).toMatchObject({ ok: false, mismatched: ['extra'] });
    expect(compareRowCounts({}, {})).toEqual({ ok: false, tables: 0, mismatched: [] });
  });

  it('installGate: before a passed restore check only `session` starts', () => {
    expect(installGate('session', null)).toBeNull();
    for (const lane of ['development', 'maintenance', 'triage', 'review']) {
      expect(installGate(lane, null)).toBe('install-incomplete');
      expect(installGate(lane, new Date())).toBeNull();
    }
  });

  it('install.restore_checked holds codes and numbers only, ok exactly without a failure', () => {
    const okRow = { ok: true, dump: 'asf-20261201T023000Z.dump.age', tables: 31, mismatched: 0, failure: null };
    expect(InstallRestoreCheckedSchema.safeParse(okRow).success).toBe(true);
    expect(InstallRestoreCheckedSchema.safeParse({ ...okRow, ok: false }).success).toBe(false);
    expect(InstallRestoreCheckedSchema.safeParse({ ...okRow, ok: false, failure: 'counts' }).success).toBe(true);
    expect(InstallRestoreCheckedSchema.safeParse({ ...okRow, identity: '/tmp/k' }).success).toBe(false);
    expect(InstallRestoreCheckedSchema.safeParse({ ...okRow, dump: '../x' }).success).toBe(false);
  });

  it('ageHours: whole hours, null for never', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    expect(ageHours(null, now)).toBeNull();
    expect(ageHours(new Date('2026-12-01T02:30:00Z'), now)).toBe(9);
    expect(ageHours(new Date('2026-12-02T00:00:00Z'), now)).toBe(0);
  });
});
