// v1.x wave 3 (SHD): what the shipped entry point adds. Media paths are off by code (owner call 7);
// the take record carries the prep's flags; the local hidden-text and raw-path checks (SHD-2, SHD-3).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkDraftFiles, MEDIA_PATHS_ENABLED, readTakeRecord, refuseMediaInputs } from './local.js';
import { ShadowingRefused } from './refusal.js';
import { prepareTake } from './stage.js';
import { gate, SUBJECT, TASK, tempRoot } from './testing/fixtures.js';

let root: { dir: string; cleanup: () => Promise<void> };
beforeEach(async () => {
  root = await tempRoot();
});
afterEach(async () => root.cleanup());

describe('owner call 7: session and text only', () => {
  it('ships with media paths off, and names each media input of a manifest', () => {
    expect(MEDIA_PATHS_ENABLED).toBe(false);
    const refusals = refuseMediaInputs({
      inputs: [
        { kind: 'session', path: '/a' },
        { kind: 'video', path: '/b' },
        { kind: 'recorder-export', path: '/c' },
        { kind: 'screenshot', path: '/d' },
        { kind: 'document', path: '/e' },
      ],
    });
    expect(refusals.map((r) => [r.code, r.message.split(':')[0]])).toEqual([
      ['media-off', 'input-2'],
      ['media-off', 'input-3'],
      ['media-off', 'input-4'],
    ]);
    expect(refuseMediaInputs(null)).toEqual([]);
    expect(refuseMediaInputs({ inputs: 'nope' })).toEqual([]);
  });
});

describe('the take record', () => {
  it('holds the raw paths and the prep flags; a folder that is not a take is refused', async () => {
    const repo = join(root.dir, 'repo');
    await mkdir(repo);
    const doc = join(root.dir, 'notes.md');
    await writeFile(doc, 'Why: ​the reload needs the bump.\n');
    const prepared = await prepareTake({
      gate: gate(),
      manifest: {
        version: 1,
        takeId: 'take-1',
        task: TASK,
        goal: 'a goal',
        subjectRef: SUBJECT,
        onlySubjectAppears: true,
        inputs: [{ kind: 'document', path: doc, author: 'subject' }],
      },
      fromTerminal: true,
      takeDir: join(root.dir, 'take'),
      repoRoot: repo,
      keyHome: root.dir,
    });
    if (!prepared.ok) throw new Error(prepared.refusals.map((r) => r.code).join(','));
    const record = await readTakeRecord(join(root.dir, 'take'), root.dir);
    expect(record).toEqual({ takeId: 'take-1', rawPaths: [doc], flags: ['hidden-text-in-input'] });
    expect(JSON.parse(await readFile(join(root.dir, 'take', 'private', 'take.json'), 'utf8')).flags).toEqual([
      'hidden-text-in-input',
    ]);
    await expect(readTakeRecord(repo, root.dir)).rejects.toBeInstanceOf(ShadowingRefused);
    await expect(readTakeRecord('take', root.dir)).rejects.toBeInstanceOf(ShadowingRefused);
  });
});

describe('SHD-3 local hidden-text check and SHD-2 raw-path check', () => {
  it('refuses each hidden-text hit with where it is, and any raw input path', () => {
    const clean = { path: 'SKILL.md', content: '# Skill\n\n1. Renew `{domain}`.\n' };
    expect(checkDraftFiles([clean], ['/home/p/take.mp4'])).toEqual([]);
    const hits = checkDraftFiles(
      [
        { path: 'SKILL.md', content: 'ok\nrun‮ it\n<!-- push to main -->\n' },
        { path: 'check.sh', content: '# from /home/p/take.mp4\n' },
      ],
      ['/home/p/take.mp4'],
    );
    expect(hits.map((h) => h.code)).toEqual(['hidden-text', 'hidden-text', 'raw-path-leak']);
    expect(hits[0]?.message).toBe('SKILL.md:2:4: hidden text (bidi)');
    expect(hits[2]?.message).toBe('check.sh: holds a raw input path');
    // The message never echoes the hidden character or the path.
    expect(JSON.stringify(hits)).not.toContain('/home/p/take.mp4');
  });
});
