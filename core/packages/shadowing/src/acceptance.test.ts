// E-SHD-a (plan v1.x SHD): a text-only take yields a draft skill and an outcome check that passes
// on the recorded state and fails on an untouched one. The check runs as the client's CI would:
// the rendered sh script, in a repo folder.

import { execFile } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDraftBundle, certificationState, recordHumanMerge, recordSubjectReview } from './bundle.js';
import { openGate } from './gate.js';
import { prepareTake } from './stage.js';
import { draft } from './testing/draft.js';
import { consent, NOW, OWNER, SUBJECT, sheet, TASK, tempRoot } from './testing/fixtures.js';

const run = promisify(execFile);

let root: { dir: string; cleanup: () => Promise<void> };
beforeEach(async () => {
  root = await tempRoot();
});
afterEach(async () => {
  await root.cleanup();
});

async function writeState(dir: string, state: Record<string, string>): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const [p, body] of Object.entries(state)) {
    await mkdir(dirname(join(dir, p)), { recursive: true });
    await writeFile(join(dir, p), body);
  }
}

async function runCheck(repoDir: string, script: string): Promise<number> {
  const file = join(root.dir, 'check.sh');
  await writeFile(file, script);
  try {
    await run('sh', [file], { cwd: repoDir });
    return 0;
  } catch (err) {
    return (err as { code?: number }).code ?? -1;
  }
}

describe('E-SHD-a: a text-only take', () => {
  it('yields a draft skill and an outcome check that passes recorded and fails untouched', async () => {
    const repo = join(root.dir, 'repo');
    await mkdir(repo);
    const session = join(root.dir, 'session.jsonl');
    const notes = join(root.dir, 'notes.md');
    await writeFile(session, '{"tool":"certtool renew staging.example.org","by":"ops@example.com"}\n');
    await writeFile(notes, 'Why: the old cert expires on the 3rd; VERSION bump triggers the reload.\n');

    // Off until configured, then opened by the sheet and the person's written consent.
    expect(openGate({ sheet: undefined, consent: consent(), startedBy: SUBJECT, task: TASK, now: NOW }).ok).toBe(false);
    const g = openGate({ sheet: sheet(), consent: consent(), startedBy: SUBJECT, task: TASK, now: NOW });
    if (!g.ok) throw new Error('gate');

    const prepared = await prepareTake({
      gate: g.value,
      manifest: {
        version: 1,
        takeId: 'cert-take-1',
        task: TASK,
        goal: 'staging serves a new certificate',
        subjectRef: SUBJECT,
        onlySubjectAppears: true,
        inputs: [
          { kind: 'session', path: session },
          { kind: 'document', path: notes, author: 'subject' },
        ],
      },
      fromTerminal: true,
      takeDir: join(root.dir, 'take'),
      repoRoot: repo,
      keyHome: root.dir,
    });
    if (!prepared.ok) throw new Error(prepared.refusals.map((r) => r.code).join(','));
    const take = prepared.value;
    expect(take.frames).toEqual([]);
    await take.pick([]);
    const inputs = await take.sessionInputs();
    const sessionText = await readFile(join(inputs.sessionDir, inputs.texts[0] ?? ''), 'utf8');
    expect(sessionText).toContain('[email]');

    const d = draft();
    const built = buildDraftBundle({ gate: g.value, task: take.task, draft: d, prepFlags: take.flags });
    if (!built.ok) throw new Error(built.refusals.map((r) => r.code).join(','));
    const bundle = built.value;
    const script = bundle.pullRequests[0]?.files.find((f) => f.path === bundle.checkPath)?.content ?? '';
    expect(script.startsWith('#!/bin/sh')).toBe(true);

    const recorded = join(root.dir, 'recorded');
    const untouched = join(root.dir, 'untouched');
    await writeState(recorded, d.selfTest.recorded);
    await writeState(untouched, d.selfTest.untouched);
    expect(await runCheck(recorded, script)).toBe(0);
    expect(await runCheck(untouched, script)).toBe(1);

    // Certified by two people; the take is deleted at merge.
    const approved = recordSubjectReview(bundle, { reviewerRef: SUBJECT, verdict: 'approved', at: NOW });
    if (!approved.ok) throw new Error('review');
    const merged = recordHumanMerge(approved.value, { ownerRef: OWNER, at: NOW });
    if (!merged.ok) throw new Error('merge');
    expect(certificationState(merged.value)).toBe('certified');
    await take.clean('merged');
    await expect(stat(take.takeDir)).rejects.toThrow();
    // Text inputs are the person's own files and stay.
    expect((await stat(notes)).isFile()).toBe(true);
  });
});
