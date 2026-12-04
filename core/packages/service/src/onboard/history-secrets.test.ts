// inv-77, third clause (plan-v0.8 §7; onboarding §3): a secret in history blocks the onboarding
// pull request until acknowledged. The service scans every blob history added, lists findings by
// rule, commit and path (never a value), and binds an acknowledgement to a fingerprint.
import type { Repo } from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HISTORY_ACK_PREFIX, HISTORY_SCAN_LIMITS } from './constants.js';
import { ackLine, ackState, needsAck, parseRaw, scanFingerprint, scanHistory } from './history-secrets.js';
import { scanCommit } from './secrets.js';
import { OWNER } from './testing/fixtures.js';
import { ALICE, BOB, commitAs } from './testing/history.js';

const KEY = ['AKIA', 'Z7Q2EXAMPLE0FAKE'].join('');
const TOKEN = `ghp_${'b'.repeat(36)}`;

describe('scanHistory', () => {
  let forge: FakeForge;
  const shop: Repo = { owner: 'owner', name: 'shop' };
  beforeEach(() => {
    forge = new FakeForge({ owner: OWNER });
  });
  afterEach(() => forge.cleanup());

  async function leakedAndRemoved(): Promise<{ head: string; leak: string; gitDir: string }> {
    await forge.addRepo(shop, { 'README.md': '# shop\n' });
    const leak = await commitAs(forge, shop, [
      { author: ALICE, files: { 'config/settings.py': `KEY = "${KEY}"\n`, '.env': 'X=1\n' }, message: 'add config' },
    ]);
    const head = await commitAs(forge, shop, [
      { author: BOB, files: { 'config/settings.py': 'KEY = os.environ["KEY"]\n' }, deletes: ['.env'], message: 'rm' },
    ]);
    const { gitDir } = await forge.mirror(shop);
    return { head, leak, gitDir };
  }

  it('finds a secret removed from the tree, by rule, commit and path; the tree scan does not', async () => {
    const { head, leak, gitDir } = await leakedAndRemoved();
    const tree = await scanCommit(gitDir, head);
    expect(tree).toMatchObject({ ok: true, findings: [] });
    const scan = await scanHistory(gitDir, head);
    expect(scan.ok).toBe(true);
    if (!scan.ok) return;
    expect(scan.findings).toEqual([
      { rule: 'env-file', commit: leak, path: '.env', count: 1 },
      { rule: 'cloud-access-key', commit: leak, path: 'config/settings.py', count: 1 },
    ]);
    expect(scan).toMatchObject({ truncated: false, commits: 3 });
    expect(needsAck(scan)).toBe(true);
    expect(JSON.stringify(scan)).not.toContain(KEY);
  });

  it('a clean history needs nothing; the same blob at two paths is read once', async () => {
    await forge.addRepo(shop, { 'README.md': '# shop\n' });
    const head = await commitAs(forge, shop, [{ author: ALICE, files: { 'docs/README.md': '# shop\n' } }]);
    const { gitDir } = await forge.mirror(shop);
    const scan = await scanHistory(gitDir, head);
    expect(scan).toMatchObject({ ok: true, findings: [], truncated: false, blobs: 1 });
    if (scan.ok) expect(ackLine(scan)).toBe(`${HISTORY_ACK_PREFIX} no findings in 2 commits.`);
  });

  it('stops at its bounds as `truncated`, which needs an acknowledgement too', async () => {
    const { head, gitDir } = await leakedAndRemoved();
    const scan = await scanHistory(gitDir, head, { maxBlobs: 1, maxBytes: 1 << 30 });
    // Unread blobs yield no content finding, but the name rules still run on every path.
    expect(scan).toMatchObject({ ok: true, truncated: true, findings: [{ rule: 'env-file', path: '.env' }] });
    if (scan.ok) expect(needsAck(scan)).toBe(true);
  });

  it('an unreadable head is not clean', async () => {
    const { gitDir } = await leakedAndRemoved();
    expect(await scanHistory(gitDir, 'c'.repeat(40))).toEqual({ ok: false });
  });

  // Issue 24: history findings in the declared fixture paths are counted per rule, need no
  // acknowledgement and are not in the fingerprint; the rest still need one.
  it('counts findings in declared fixture paths apart; the others still need an acknowledgement', async () => {
    await forge.addRepo(shop, { 'README.md': '# shop\n' });
    const head = await commitAs(forge, shop, [
      {
        author: ALICE,
        files: { 'test/auth.test.ts': `const t = "${TOKEN}";\nconst k = "${KEY}";\n`, 'src/app.ts': 'ok\n' },
        message: 'tests',
      },
    ]);
    const { gitDir } = await forge.mirror(shop);
    const all = await scanHistory(gitDir, head);
    const fx = await scanHistory(gitDir, head, HISTORY_SCAN_LIMITS, ['**/*.test.ts']);
    if (!all.ok || !fx.ok) throw new Error('scan failed');
    expect(needsAck(all)).toBe(true);
    expect(fx.findings).toEqual([]);
    expect(fx.fixtures).toEqual([
      { rule: 'cloud-access-key', path: 'test/auth.test.ts', count: 1 },
      { rule: 'forge-token', path: 'test/auth.test.ts', count: 1 },
    ]);
    expect(needsAck(fx)).toBe(false);
    expect(ackState(fx, null)).toBe('clean');
    expect(JSON.stringify(fx)).not.toContain(TOKEN);

    // A real-looking key outside the fixture paths still needs one; the fixture hits stay apart.
    const later = await commitAs(forge, shop, [{ author: BOB, files: { 'src/app.ts': `k = "${KEY}"\n` } }]);
    const mixed = await scanHistory((await forge.mirror(shop)).gitDir, later, HISTORY_SCAN_LIMITS, ['**/*.test.ts']);
    if (!mixed.ok) throw new Error('scan failed');
    expect(mixed.findings).toEqual([{ rule: 'cloud-access-key', commit: later, path: 'src/app.ts', count: 1 }]);
    expect(mixed.fixtures).toHaveLength(2);
    expect(needsAck(mixed)).toBe(true);
  });

  it('a private key header or a .env file blocks inside the fixture paths too', async () => {
    await forge.addRepo(shop, { 'README.md': '# shop\n' });
    const pem = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ');
    const head = await commitAs(forge, shop, [
      { author: ALICE, files: { 'test/key.test.ts': `${pem}\n`, 'test/.env.test': `T=${TOKEN}\n` }, message: 'f' },
    ]);
    const { gitDir } = await forge.mirror(shop);
    const scan = await scanHistory(gitDir, head, HISTORY_SCAN_LIMITS, ['test/**']);
    if (!scan.ok) throw new Error('scan failed');
    expect(scan.findings.map((f) => `${f.rule} ${f.path}`).sort()).toEqual([
      'env-file test/.env.test',
      'forge-token test/.env.test',
      'private-key test/key.test.ts',
    ]);
    expect(scan.fixtures).toEqual([]);
    expect(needsAck(scan)).toBe(true);
  });

  // Security review of #24 (finding 1): a blob is read once, but every path that held it counts.
  // Content first committed in a fixture path and later copied out of it (then deleted) blocks.
  const COPIES = ['.env.production', 'secrets/x', 'server.pem', 'src/config.txt'];
  const copiedOut = (head: string, copies: string[]) =>
    expect.arrayContaining([
      { rule: 'env-file', commit: head, path: '.env.production', count: 1 },
      ...copies.map((path) => ({ rule: 'forge-token', commit: head, path, count: 1 })),
    ]);

  it('fixture content copied out of the fixture path in a later commit, then deleted, blocks', async () => {
    await forge.addRepo(shop, { 'README.md': '# shop\n' });
    const body = `t = "${TOKEN}"\n`;
    await commitAs(forge, shop, [{ author: ALICE, files: { 'test/fixtures/a.json': body }, message: 'fixture' }]);
    const copy = await commitAs(forge, shop, [
      { author: ALICE, files: Object.fromEntries(COPIES.map((p) => [p, body])), message: 'copy' },
    ]);
    const head = await commitAs(forge, shop, [{ author: BOB, deletes: COPIES, message: 'rm' }]);
    const scan = await scanHistory((await forge.mirror(shop)).gitDir, head, HISTORY_SCAN_LIMITS, ['test/fixtures/**']);
    if (!scan.ok) throw new Error('scan failed');
    expect(scan.findings).toEqual(copiedOut(copy, COPIES));
    expect(scan.findings).toHaveLength(COPIES.length + 1);
    expect(scan.fixtures).toEqual([]);
    expect(needsAck(scan)).toBe(true);
  });

  it('the same, with the fixture and the copies added in one commit (either path order)', async () => {
    await forge.addRepo(shop, { 'README.md': '# shop\n' });
    // Paths come in byte order within a commit: `-fixtures/` before the copies, `test/` after them.
    for (const fixture of ['-fixtures/a.json', 'test/fixtures/a.json']) {
      const body = `t = "${TOKEN}"\n# ${fixture}\n`;
      const added = await commitAs(forge, shop, [
        { author: ALICE, files: Object.fromEntries([fixture, ...COPIES].map((p) => [p, body])), message: 'all' },
      ]);
      const head = await commitAs(forge, shop, [{ author: BOB, deletes: [fixture, ...COPIES], message: 'rm' }]);
      const globs = [fixture];
      const scan = await scanHistory((await forge.mirror(shop)).gitDir, head, HISTORY_SCAN_LIMITS, globs);
      if (!scan.ok) throw new Error('scan failed');
      expect(scan.findings, fixture).toEqual(copiedOut(added, COPIES));
      expect(scan.findings.some((f) => f.path === fixture)).toBe(false);
      expect(scan.fixtures).toEqual([]);
    }
  });

  it('content held only in fixture paths, even at two of them, is one fixture hit', async () => {
    await forge.addRepo(shop, { 'README.md': '# shop\n' });
    const body = `t = "${TOKEN}"\n`;
    const head = await commitAs(forge, shop, [
      { author: ALICE, files: { 'test/fixtures/a.json': body, 'test/fixtures/b.json': body }, message: 'f' },
    ]);
    const scan = await scanHistory((await forge.mirror(shop)).gitDir, head, HISTORY_SCAN_LIMITS, ['test/fixtures/**']);
    if (!scan.ok) throw new Error('scan failed');
    expect(scan.findings).toEqual([]);
    expect(scan.fixtures).toEqual([{ rule: 'forge-token', path: 'test/fixtures/a.json', count: 1 }]);
  });
});

describe('acknowledgement', () => {
  const finding = (commit: string, path = 'a.py') => ({ rule: 'forge-token', commit, path, count: 1 });
  const scan = (findings = [finding('1'.repeat(40))], truncated = false) =>
    ({
      ok: true,
      findings,
      fixtures: [] as { rule: string; path: string; count: number }[],
      truncated,
      blobs: 3,
      commits: 2,
    }) as const;

  it('the fixed acceptance line holds counts and the fingerprint, never a value or path', () => {
    const s = scan();
    const line = ackLine(s);
    expect(line.startsWith(HISTORY_ACK_PREFIX)).toBe(true);
    expect(line).toContain(scanFingerprint(s));
    expect(line).not.toContain('a.py');
    expect(line.length).toBeLessThanOrEqual(300);
    expect(ackLine(scan([], true))).toContain('stopped at its bounds');
  });

  it('acknowledged only by the same fingerprint; a new finding, path or cut changes it', () => {
    const s = scan();
    expect(ackState(s, ['other line', ackLine(s)])).toBe('acknowledged');
    expect(ackState(s, null)).toBe('unacknowledged');
    expect(ackState(s, [`${HISTORY_ACK_PREFIX} no findings in 2 commits.`])).toBe('unacknowledged');
    const more = scan([finding('1'.repeat(40)), finding('2'.repeat(40))]);
    expect(ackState(more, [ackLine(s)])).toBe('unacknowledged');
    expect(scanFingerprint(scan([finding('1'.repeat(40), 'b.py')]))).not.toBe(scanFingerprint(s));
    expect(scanFingerprint(scan(s.findings, true))).not.toBe(scanFingerprint(s));
    // Order does not matter.
    const two = [finding('1'.repeat(40)), finding('2'.repeat(40))];
    expect(scanFingerprint(scan(two))).toBe(scanFingerprint(scan([...two].reverse())));
    // A clean scan needs no line at all.
    expect(ackState(scan([]), null)).toBe('clean');
  });

  it('a token in a path or line is never in the line', () => {
    const s = scan([{ rule: 'forge-token', commit: '1'.repeat(40), path: `${TOKEN}.txt`, count: 2 }]);
    expect(ackLine(s)).not.toContain(TOKEN);
  });
});

describe('parseRaw', () => {
  it('reads added and changed blobs, skips deletions and submodules, keeps non-UTF-8 paths as null', () => {
    const c = 'c'.repeat(40);
    const z = '0'.repeat(40);
    const b = 'b'.repeat(40);
    const out = Buffer.concat([
      Buffer.from(`\u001e${c}\0\n`),
      Buffer.from(`:000000 100644 ${z} ${b} A\0new.txt\0`),
      Buffer.from(`:100644 000000 ${b} ${z} D\0gone.txt\0`),
      Buffer.from(`:000000 160000 ${z} ${b} A\0sub\0`),
      Buffer.from(`:000000 100644 ${z} ${b} A\0`),
      Buffer.from([0xff, 0x00]),
      Buffer.from(`:000000 100644 ${z} ${b} A\0\u001e-looks-like-a-commit\0`),
    ]);
    const r = parseRaw(out);
    expect(r.commits).toBe(1);
    expect(r.added.map((a) => a.path)).toEqual(['new.txt', null, '\u001e-looks-like-a-commit']);
    expect(r.added.every((a) => a.commit === c)).toBe(true);
  });
});
