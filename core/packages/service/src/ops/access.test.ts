// inv-84 (plan-v0.8 §7), the service half: every host session the hook reports is one
// `operator.access` row: a fixed-field line becomes the account class, PAM service and PID (never
// the login), and anything else (hostile, empty, oversized, off the clock) is still a row,
// `unreadable`. The real hook script (`deploy/hook/asf-session-hook --print`) feeds the socket.
// Scenario (cb): a session opens and closes: two events, one digest line.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OperatorAccessDataSchema } from '@asf/api';
import { pairSessions } from '@asf/operator-access';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AccessListener, createAccessListener } from './access.js';
import { FakeOpsStore, silentLog } from './testing/fake-ops-store.js';

const HOOK = fileURLToPath(new URL('../../../../deploy/hook/asf-session-hook', import.meta.url));

function send(path: string, bytes: Buffer | string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = connect(path, () => {
      s.end(bytes);
    });
    s.on('close', () => resolve());
    s.on('error', reject);
  });
}

function hookLine(type: string, user: string, at: Date): string {
  return execFileSync('bash', [HOOK, '--print'], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      PAM_TYPE: type,
      PAM_USER: user,
      PAM_SERVICE: 'sshd',
    },
    // The hook's own time (`date -u`) is replaced by the test clock's: only its shape matters here.
  }).replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/, at.toISOString().replace(/\.\d{3}Z$/, 'Z'));
}

describe('inv-84: the session hook socket', () => {
  let dir: string;
  let path: string;
  let store: FakeOpsStore;
  let now: Date;
  let listener: AccessListener;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'asf-access-'));
    path = join(dir, 'access.sock');
    now = new Date('2026-12-01T10:00:00Z');
    store = new FakeOpsStore(() => now);
    listener = createAccessListener({ store, now: () => now, log: silentLog, path });
    await listener.listen();
  });
  afterEach(async () => {
    await listener.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('the socket is 0600', () => {
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it('(cb) the real hook: an operator session opens and closes, two rows, one digest line, no login', async () => {
    // The session PID is the hook's parent ($PPID): pinned here so open and close share it.
    const open = hookLine('open_session', 'asf-ops', now);
    await send(path, open.replace(/ \d+\n$/, ' 4242\n'));
    now = new Date('2026-12-01T10:25:00Z');
    const close = hookLine('close_session', 'asf-ops', now);
    await send(path, close.replace(/ \d+\n$/, ' 4242\n'));
    await listener.settled();
    const rows = store.events('operator.access');
    expect(rows.map((r) => r.data)).toEqual([
      { kind: 'open', at: '2026-12-01T10:00:00Z', account: 'operator-write', service: 'sshd', session: 4242 },
      { kind: 'close', at: '2026-12-01T10:25:00Z', account: 'operator-write', service: 'sshd', session: 4242 },
    ]);
    expect(rows.every((r) => r.actor === 'service' && r.runId === null && r.workItemId === null)).toBe(true);
    expect(pairSessions(rows.map((r) => r.data))).toEqual([
      {
        account: 'operator-write',
        service: 'sshd',
        openedAt: '2026-12-01T10:00:00Z',
        closedAt: '2026-12-01T10:25:00Z',
        minutes: 25,
        unreadable: false,
      },
    ]);
    expect(JSON.stringify(store.log)).not.toContain('asf-ops');
  });

  it("the client's own login is `other`, never its name", async () => {
    await send(path, `asf-access v1 open 2026-12-01T10:00:00Z alice sshd 77\n`);
    await listener.settled();
    expect(store.events('operator.access')[0]?.data).toMatchObject({ account: 'other' });
    expect(JSON.stringify(store.log)).not.toContain('alice');
  });

  it('every connection is a row: hostile, empty, oversized, two lines or off the clock is `unreadable`', async () => {
    const bad = [
      '',
      'hello\n',
      `asf-access v1 open 2026-12-01T10:00:00Z ? sshd 77\n`,
      `asf-access v1 open 2026-12-01T10:00:00Z root$(id) sshd 77\n`,
      `asf-access v1 open 2026-12-01T09:50:00Z asf-read sshd 77\n`,
      `asf-access v1 open 2026-12-01T10:00:00Z asf-read sshd 77\nasf-access v1 close 2026-12-01T10:00:00Z asf-read sshd 77\n`,
      'x'.repeat(5000),
      Buffer.from([0x61, 0x00, 0xff, 0x0a]),
    ];
    for (const b of bad) await send(path, b);
    await listener.settled();
    const rows = store.events('operator.access');
    expect(rows).toHaveLength(bad.length);
    for (const r of rows) {
      expect(r.data).toEqual({ kind: 'unreadable', at: '2026-12-01T10:00:00Z' });
      expect(OperatorAccessDataSchema.safeParse(r.data).success).toBe(true);
    }
  });

  it('a stale socket from an earlier process is replaced; anything else at the path is refused', async () => {
    await listener.close();
    const again = createAccessListener({ store, now: () => now, log: silentLog, path });
    await again.listen();
    await send(path, `asf-access v1 open 2026-12-01T10:00:00Z asf-read sshd 9\n`);
    await again.settled();
    expect(store.events('operator.access')).toHaveLength(1);
    await again.close();

    const file = join(dir, 'plain');
    writeFileSync(file, 'not a socket');
    await expect(createAccessListener({ store, now: () => now, log: silentLog, path: file }).listen()).rejects.toThrow(
      /something else/,
    );
    listener = createAccessListener({ store, now: () => now, log: silentLog, path });
    await listener.listen();
  });

  it('a store failure is logged, never thrown at the hook', async () => {
    const errors: string[] = [];
    await listener.close();
    store.failAppend = true;
    listener = createAccessListener({
      store,
      now: () => now,
      log: { ...silentLog, error: (e: string) => errors.push(e) },
      path,
    });
    await listener.listen();
    await send(path, `asf-access v1 open 2026-12-01T10:00:00Z asf-read sshd 9\n`);
    await listener.settled();
    expect(errors).toEqual(['ops.access_unrecorded']);
  });
});
