import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACCESS_LOG_LINE_MAX, DenialReader, parseAccessLogLine } from './denials.js';

const line = (o: Record<string, unknown>) => JSON.stringify(o);
const deny = (authority: string, listener = 'sandbox', method = 'CONNECT') =>
  line({ listener, authority, method, code: 403, action: 'deny', class: 'default' });
const allow = (authority: string) =>
  line({ listener: 'sandbox', authority, method: 'CONNECT', code: 200, action: 'allow', class: 'tunnel' });

describe('parseAccessLogLine', () => {
  it('reads the six fixed fields; splits the authority; a deny is a denial', () => {
    expect(parseAccessLogLine(deny('evil.example:443'))).toEqual({
      listener: 'sandbox',
      host: 'evil.example',
      port: 443,
      denied: true,
    });
    expect(parseAccessLogLine(deny('Registry.NPMJS.org', 'sandbox_ended', 'POST'))).toEqual({
      listener: 'sandbox_ended',
      host: 'registry.npmjs.org',
      port: 443,
      denied: true,
    });
    // V6-11 fix: a plain-HTTP request on a socket listener with no port names port 80, not 443.
    expect(parseAccessLogLine(deny('169.254.169.254', 'sandbox', 'GET'))).toMatchObject({ port: 80, denied: true });
    expect(parseAccessLogLine(deny('evil.example', 'seat', 'POST'))).toMatchObject({ port: 80 });
    expect(parseAccessLogLine(deny('evil.example:8080', 'sandbox', 'GET'))).toMatchObject({ port: 8080 });
    expect(parseAccessLogLine(allow('ok.example:443'))?.denied).toBe(false);
    expect(parseAccessLogLine(deny('[2606:4700::1111]:443'))).toMatchObject({ host: '2606:4700::1111', port: 443 });
    // An unreadable authority is still counted, under its raw (lowercased, capped) text and port 0.
    expect(parseAccessLogLine(deny('a:b:c'))).toMatchObject({ host: 'a:b:c', port: 0, denied: true });
    // No route matched: Envoy writes null metadata. Not a denial, not dropped.
    expect(
      parseAccessLogLine(
        line({ listener: 'sandbox', authority: 'x', method: null, code: 400, action: null, class: null }),
      ),
    ).toMatchObject({ denied: false });
  });

  it('drops a line with a missing, unknown or extra field or a wrong type, never parsing it loosely', () => {
    const good = {
      listener: 'sandbox',
      authority: 'a.example:443',
      method: 'CONNECT',
      code: 403,
      action: 'deny',
      class: 'default',
    };
    const { class: _c, ...missing } = good;
    for (const bad of [
      '',
      'not json',
      '[1,2]',
      'null',
      line(missing),
      line({ ...good, extra: 1 }),
      line({ ...good, host: 'a.example' }),
      line({ ...good, listener: 'admin' }),
      line({ ...good, action: 'maybe' }),
      line({ ...good, class: 'other' }),
      line({ ...good, code: '403' }),
      line({ ...good, code: 4030 }),
      line({ ...good, authority: 7 }),
      line({ ...good, authority: `${'a'.repeat(300)}.example:443` }),
      `${line(good)} trailing`,
    ]) {
      expect(parseAccessLogLine(bad), bad.slice(0, 60)).toBeNull();
    }
  });
});

describe('DenialReader', () => {
  let dir: string;
  let path: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'asf-denials-'));
    path = join(dir, 'access.log');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('a missing log is no denial', async () => {
    expect(await new DenialReader({ path }).read()).toEqual([]);
  });

  it('counts denials per host and port, incrementally, skipping allows and dropped lines', async () => {
    const r = new DenialReader({ path });
    await writeFile(path, `${deny('a.example:443')}\n${allow('b.example:443')}\n${deny('a.example:22')}\n`);
    expect(await r.read()).toEqual([
      { host: 'a.example', port: 443, count: 1 },
      { host: 'a.example', port: 22, count: 1 },
    ]);
    // A partial line is held until its newline arrives; a malformed one is dropped.
    const next = deny('a.example:443');
    await appendFile(path, `{"oops"\n${next.slice(0, 20)}`);
    expect((await r.read()).find((d) => d.port === 443)?.count).toBe(1);
    await appendFile(path, `${next.slice(20)}\n`);
    expect((await r.read()).find((d) => d.port === 443)?.count).toBe(2);
    expect(r.dropped).toBe(1);
  });

  it('drops an over-long line, even one written across reads, and keeps counting after it', async () => {
    const r = new DenialReader({ path });
    const huge = `{"listener":"sandbox","authority":"${'x'.repeat(ACCESS_LOG_LINE_MAX)}`;
    await writeFile(path, huge.slice(0, ACCESS_LOG_LINE_MAX + 10));
    await r.read();
    await appendFile(
      path,
      `${huge.slice(ACCESS_LOG_LINE_MAX + 10)}","method":"CONNECT","code":403,"action":"deny","class":"default"}\n`,
    );
    await appendFile(path, `${deny('c.example:443')}\n`);
    expect(await r.read()).toEqual([{ host: 'c.example', port: 443, count: 1 }]);
    expect(r.dropped).toBe(1);
  });

  it('a multi-byte character split across reads is read whole', async () => {
    const r = new DenialReader({ path });
    const text = `${deny('é.example:443')}\n`;
    const bytes = Buffer.from(text);
    const cut = bytes.indexOf(Buffer.from('é')) + 1;
    await writeFile(path, bytes.subarray(0, cut));
    await r.read();
    await appendFile(path, bytes.subarray(cut));
    expect(await r.read()).toEqual([{ host: 'é.example', port: 443, count: 1 }]);
  });

  it('a truncated log is read again from the start; counts taken stay', async () => {
    const r = new DenialReader({ path });
    await writeFile(path, `${deny('a.example:443')}\n${deny('a.example:443')}\n`);
    await r.read();
    await writeFile(path, `${deny('b.example:443')}\n`);
    expect(await r.read()).toEqual([
      { host: 'a.example', port: 443, count: 2 },
      { host: 'b.example', port: 443, count: 1 },
    ]);
  });
});
