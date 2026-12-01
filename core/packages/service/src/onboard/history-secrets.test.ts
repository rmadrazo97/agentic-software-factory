// inv-77, third clause (plan-v0.8 §7; onboarding §3): a secret in history blocks the onboarding
// pull request until acknowledged. The service scans every blob history added, lists findings by
// rule, commit and path (never a value), and binds an acknowledgement to a fingerprint.
import type { Repo } from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ackLine, ackState, needsAck, parseRaw, scanFingerprint, scanHistory } from './history-secrets.js';
import { HISTORY_ACK_PREFIX } from './proposed-contract.js';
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
    expect(scan).toMatchObject({ ok: true, truncated: true, findings: [] });
    if (scan.ok) expect(needsAck(scan)).toBe(true);
  });

  it('an unreadable head is not clean', async () => {
    const { gitDir } = await leakedAndRemoved();
    expect(await scanHistory(gitDir, 'c'.repeat(40))).toEqual({ ok: false });
  });
});

describe('acknowledgement', () => {
  const finding = (commit: string, path = 'a.py') => ({ rule: 'forge-token', commit, path, count: 1 });
  const scan = (findings = [finding('1'.repeat(40))], truncated = false) =>
    ({ ok: true, findings, truncated, blobs: 3, commits: 2 }) as const;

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
