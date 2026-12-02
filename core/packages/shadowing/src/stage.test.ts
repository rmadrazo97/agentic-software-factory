import { chmod, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OpenGate } from './gate.js';
import { readTakeRecord } from './local.js';
import { sealTakeRecord, takeRecordKey } from './record-key.js';
import { cleanTake, type PrepareOptions, prepareTake, type Take } from './stage.js';
import { FakeMediaReducer, FakeRedactor, FakeTranscriber } from './testing/fakes.js';
import { gate, mediaGate, SUBJECT, TASK, tempRoot } from './testing/fixtures.js';

let root: { dir: string; cleanup: () => Promise<void> };
let repo: string;
let raw: string;
beforeEach(async () => {
  root = await tempRoot();
  repo = join(root.dir, 'repo');
  raw = join(root.dir, 'raw');
  await mkdir(repo);
  await mkdir(raw);
});
afterEach(async () => {
  await root.cleanup();
});

async function exists(p: string): Promise<boolean> {
  return stat(p).then(
    () => true,
    () => false,
  );
}

async function videoTake(over: Partial<PrepareOptions> = {}, g: OpenGate = mediaGate()) {
  const video = join(raw, 'ana-tuesday.mp4');
  const doc = join(raw, 'runbook.md');
  await writeFile(video, 'fake video bytes');
  await writeFile(doc, `Steps. Mail ops@example.com. The recording is ${video}.\n`);
  const reducer = new FakeMediaReducer({ seconds: 420, frameTimes: [3, 61, 125] });
  const transcriber = new FakeTranscriber([
    { fromSec: 2, toSec: 5, text: 'I open the vault, token ghp_abcdefghijklmnopqrstuvwxyz0123' },
    { fromSec: 60, toSec: 64, text: 'then I renew for Globex' },
  ]);
  const r = await prepareTake({
    gate: g,
    manifest: {
      version: 1,
      takeId: 'take-1',
      task: TASK,
      goal: 'staging serves the new certificate',
      subjectRef: SUBJECT,
      onlySubjectAppears: true,
      inputs: [
        { kind: 'video', path: video, seconds: 420, narrated: true, oneWindow: true },
        { kind: 'document', path: doc, author: 'subject' },
      ],
    },
    fromTerminal: true,
    takeDir: join(root.dir, 'take-1'),
    repoRoot: repo,
    reducer,
    keyHome: root.dir,
    transcriber,
    redactor: new FakeRedactor({ words: ['Globex'] }),
    ...over,
  });
  return { r, video, doc, reducer, transcriber };
}

function ok(r: Awaited<ReturnType<typeof prepareTake>>): Take {
  if (!r.ok) throw new Error(`refused: ${r.refusals.map((x) => `${x.code} ${x.message}`).join('; ')}`);
  return r.value;
}

describe('SHD-1: the fixed order', () => {
  it('cuts, scans all text, and stages every frame as withheld', async () => {
    const { r } = await videoTake();
    const take = ok(r);
    expect(take.status).toBe('staged');
    expect(take.frames.map((f) => [f.id, f.status, f.atSec])).toEqual([
      ['f-001', 'withheld', 3],
      ['f-002', 'withheld', 61],
      ['f-003', 'withheld', 125],
    ]);
    // Withheld frames are not in the session folder.
    expect(await exists(join(take.sessionDir, 'frames'))).toBe(false);
    const narration = await readFile(join(take.sessionDir, 'text', 'input-1.narration.txt'), 'utf8');
    expect(narration).toContain('[00:02] I open the vault');
    expect(narration).not.toContain('ghp_');
    expect(narration).not.toContain('Globex');
    const doc = await readFile(join(take.sessionDir, 'text', 'input-2.txt'), 'utf8');
    expect(doc).toContain('[email]');
    expect(take.texts.every((t) => t.via === 'fake+mask')).toBe(true);
    // The narration audio is gone.
    expect(await exists(join(take.takeDir, 'staging', 'work'))).toBe(false);
  });

  it('deletes unpicked frames at the pick and keeps only picked ones', async () => {
    const take = ok((await videoTake()).r);
    await take.pick(['f-002']);
    expect(take.frames.map((f) => f.status)).toEqual(['deleted', 'picked', 'deleted']);
    expect(await readdir(join(take.sessionDir, 'frames'))).toEqual(['f-002.png']);
    expect(await exists(join(take.takeDir, 'staging'))).toBe(false);
    await expect(take.pick(['f-001'])).rejects.toThrow(/picked/);
  });

  it('refuses an unknown frame id at the pick', async () => {
    const take = ok((await videoTake()).r);
    await expect(take.pick(['f-999'])).rejects.toThrow(/unknown frame/);
  });

  it('opens no session before the pick', async () => {
    const take = ok((await videoTake()).r);
    await expect(take.sessionInputs()).rejects.toThrow(/not picked/);
  });

  it.each(['unavailable', 'throw'] as const)(
    'D1: a redactor that cannot redact (%s) stops the prep: no take, no mask-only copy staged',
    async (behaviour) => {
      const { r } = await videoTake({ redactor: new FakeRedactor({ behaviour }) });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.refusals.map((x) => x.code)).toEqual(['redactor-unavailable']);
      expect(r.refusals[0]?.message).toMatch(/^redactor-unavailable:(unreachable|internal)$/);
    },
  );
});

describe('SHD-2: the raw path never reaches the session', () => {
  it('names files by derived ids and replaces raw paths in text', async () => {
    const { r, video } = await videoTake();
    const take = ok(r);
    await take.pick(['f-001', 'f-003']);
    const inputs = await take.sessionInputs();
    expect(JSON.stringify(inputs)).not.toContain(video);
    expect(JSON.stringify(inputs)).not.toContain('ana-tuesday');
    expect(inputs.frames).toEqual([
      { file: 'frames/f-001.png', atSec: 3 },
      { file: 'frames/f-003.png', atSec: 125 },
    ]);
    const doc = await readFile(join(take.sessionDir, 'text', 'input-2.txt'), 'utf8');
    expect(doc).not.toContain(video);
    expect(doc).toContain('[local-file]');
    // The raw-path record sits outside the session folder.
    expect(await exists(join(take.takeDir, 'private', 'take.json'))).toBe(true);
    expect(inputs.sessionDir).toBe(join(take.takeDir, 'session'));
  });

  it('refuses to answer if a raw path reached a session file', async () => {
    const { r, video } = await videoTake();
    const take = ok(r);
    await take.pick([]);
    await writeFile(join(take.sessionDir, 'text', 'planted.txt'), `see ${video}`);
    await expect(take.sessionInputs()).rejects.toThrow(/raw-path-leak/);
  });
});

describe('SHD-3 and the take folder', () => {
  it('refuses a take folder inside the repo, or one that contains it', async () => {
    const a = await videoTake({ takeDir: join(repo, 'take') });
    expect(a.r.ok ? [] : a.r.refusals.map((x) => x.code)).toEqual(['take-dir-in-repo']);
    const b = await videoTake({ takeDir: root.dir, repoRoot: repo });
    expect(b.r.ok ? [] : b.r.refusals.map((x) => x.code)).toContain('take-dir-contains-repo');
  });

  it('refuses an existing take folder', async () => {
    await mkdir(join(root.dir, 'take-1'));
    const { r } = await videoTake();
    expect(r.ok ? [] : r.refusals.map((x) => x.code)).toEqual(['take-dir-exists']);
  });

  it('re-probes the recording and refuses one over 15 minutes before any cut', async () => {
    const reducer = new FakeMediaReducer({ seconds: 901, frameTimes: [1] });
    const { r } = await videoTake({ reducer });
    expect(r.ok ? [] : r.refusals.map((x) => x.code)).toEqual(['take-too-long']);
    expect(reducer.calls.some((c) => c.startsWith('frames'))).toBe(false);
    expect(await exists(join(root.dir, 'take-1'))).toBe(false);
  });

  it('refuses a recording with no local reducer', async () => {
    const { r } = await videoTake({ reducer: undefined, transcriber: undefined });
    expect(r.ok ? [] : r.refusals.map((x) => x.code)).toEqual(['reducer-missing']);
  });

  it('deletes the take folder when a step fails', async () => {
    const { r } = await videoTake({
      reducer: new FakeMediaReducer({ seconds: 10, frameTimes: [1], failFrames: true }),
    });
    expect(r.ok ? [] : r.refusals.map((x) => x.code)).toEqual(['prep-failed']);
    expect(await exists(join(root.dir, 'take-1'))).toBe(false);
  });

  it('refuses raw media inside the repo', async () => {
    const video = join(repo, 'rec.mp4');
    await writeFile(video, 'x');
    const r = await prepareTake({
      gate: mediaGate(),
      manifest: {
        version: 1,
        takeId: 'take-2',
        task: TASK,
        goal: 'g',
        subjectRef: SUBJECT,
        onlySubjectAppears: true,
        inputs: [{ kind: 'video', path: video, seconds: 10, narrated: true, oneWindow: true }],
      },
      fromTerminal: true,
      takeDir: join(root.dir, 'take-2'),
      repoRoot: repo,
      reducer: new FakeMediaReducer({ seconds: 10, frameTimes: [] }),
      keyHome: root.dir,
      transcriber: new FakeTranscriber([]),
    });
    expect(r.ok ? [] : r.refusals.map((x) => x.code)).toEqual(['raw-in-repo']);
  });

  it('refuses without an open gate (shadowing off)', async () => {
    const { r } = await videoTake({}, { ...mediaGate() });
    expect(r.ok ? [] : r.refusals.map((x) => x.code)).toEqual(['gate-closed']);
  });

  it('refuses video when the gate allows only session and text', async () => {
    const { r } = await videoTake({}, gate());
    expect(r.ok ? [] : r.refusals.map((x) => x.code)).toContain('input-not-allowed');
    expect(await exists(join(root.dir, 'take-1'))).toBe(false);
  });
});

describe('clean at merge or withdrawal', () => {
  it('deletes the raw recording and the take folder, not the person’s documents', async () => {
    const { r, video, doc } = await videoTake();
    const take = ok(r);
    const res = await take.clean('withdrawn');
    expect(res).toEqual({ reason: 'withdrawn', rawMediaDeleted: 1, rawMediaRefused: 0 });
    expect(await exists(video)).toBe(false);
    expect(await exists(take.takeDir)).toBe(false);
    expect(await exists(doc)).toBe(true);
  });

  it('security review 8, under a verifying MAC (the key leaked): a record listing another file deletes nothing but the take', async () => {
    const { r, video, doc } = await videoTake();
    const take = ok(r);
    const recordFile = join(take.takeDir, 'private', 'take.json');
    const { mac: _mac, ...record } = JSON.parse(await readFile(recordFile, 'utf8')) as {
      mac: string;
      rawMedia: Record<string, unknown>[];
    };
    const staged = record.rawMedia[0] as Record<string, unknown>;
    // Another path with the staged file's identity, a bare path (the old format), and a link to the doc.
    const link = join(dirname(video), 'link-to-doc');
    await symlink(doc, link);
    record.rawMedia = [{ ...staged, path: doc }, doc as never, { ...staged, path: link }];
    // Defence in depth: even re-sealed with this machine's key, the identity check holds.
    await writeFile(
      recordFile,
      JSON.stringify(sealTakeRecord(await takeRecordKey(root.dir, false), take.takeDir, record)),
    );
    const res = await cleanTake(take.takeDir, 'merged', root.dir);
    expect(res).toEqual({ reason: 'merged', rawMediaDeleted: 0, rawMediaRefused: 3 });
    expect(await exists(doc)).toBe(true);
    expect(await exists(video)).toBe(true);
    expect(await exists(take.takeDir)).toBe(false);
  });

  it('fix-cht-shd (security w23 #5): a record forged by the session (no key) is refused; nothing is deleted', async () => {
    const { r, video, doc } = await videoTake();
    const take = ok(r);
    const recordFile = join(take.takeDir, 'private', 'take.json');
    const original = await readFile(recordFile, 'utf8');
    const record = JSON.parse(original) as { mac: string; rawMedia: Record<string, unknown>[]; rawPaths: string[] };
    const { mac: _mac, ...unsealed } = record;
    const docStat = await stat(doc);
    // The finding's attack: the doc's real identity in rawMedia, and rawPaths emptied (SHD-2 off).
    const forgeries: unknown[] = [
      { ...record, rawMedia: [{ path: doc, dev: docStat.dev, ino: docStat.ino, size: docStat.size }] },
      { ...record, rawPaths: [] },
      { ...record, flags: ['injected flag text'] },
      unsealed,
      // Sealed under another machine's key.
      sealTakeRecord(Buffer.alloc(32, 7), take.takeDir, unsealed),
    ];
    for (const forged of forgeries) {
      await writeFile(recordFile, JSON.stringify(forged));
      await expect(cleanTake(take.takeDir, 'merged', root.dir)).rejects.toThrow(/take-record-forged/);
      await expect(readTakeRecord(take.takeDir, root.dir)).rejects.toThrow(/take-record-forged/);
    }
    expect(await exists(doc)).toBe(true);
    expect(await exists(video)).toBe(true);
    expect(await exists(take.takeDir)).toBe(true);
    // A valid record copied into another take does not verify there (the MAC binds the folder).
    const other = join(root.dir, 'take-copy');
    await mkdir(join(other, 'private'), { recursive: true });
    await writeFile(join(other, 'private', 'take.json'), original);
    await expect(cleanTake(other, 'merged', root.dir)).rejects.toThrow(/take-record-forged/);
    // Without this machine's key nothing verifies; the untouched record still cleans with it.
    await writeFile(recordFile, original);
    await expect(cleanTake(take.takeDir, 'merged', join(root.dir, 'elsewhere'))).rejects.toThrow(/take-key-missing/);
    expect(await cleanTake(take.takeDir, 'merged', root.dir)).toMatchObject({ rawMediaDeleted: 1 });
    expect(await exists(video)).toBe(false);
    expect(await exists(doc)).toBe(true);
  });

  it('fix-cht-shd: the key lives in the config folder, 0600, outside the take; a wide key file is refused', async () => {
    const { r } = await videoTake();
    const take = ok(r);
    const keyFile = join(root.dir, '.config', 'asf', 'shadow-take.key');
    expect((await stat(keyFile)).mode & 0o777).toBe(0o600);
    expect(keyFile.startsWith(take.takeDir)).toBe(false);
    await chmod(keyFile, 0o644);
    await expect(cleanTake(take.takeDir, 'merged', root.dir)).rejects.toThrow(/take-key-invalid/);
    expect(await exists(take.takeDir)).toBe(true);
  });

  it('a staged file replaced by another one (same path, new inode) is left alone', async () => {
    const { r, video } = await videoTake();
    const take = ok(r);
    await rm(video);
    await writeFile(video, 'a different file now');
    expect(await take.clean('merged')).toMatchObject({ rawMediaDeleted: 0, rawMediaRefused: 1 });
    expect(await exists(video)).toBe(true);
  });

  it('refuses a folder that is not a take', async () => {
    await expect(cleanTake(repo, 'merged', root.dir)).rejects.toThrow(/not-a-take/);
    expect(await exists(repo)).toBe(true);
  });
});
