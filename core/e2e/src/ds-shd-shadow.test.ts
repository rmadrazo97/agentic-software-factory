// v1.x SHD scenario (plan-v1.x §4 "SHD"; wave 3 wiring). Shadowing runs on the person's machine, not
// in the service: no route, door, store or step applies (the design's "Spec delta: none"), so this
// scenario drives the shipped script itself, `packs/core/skills/shadow/scripts/prep.sh`, at a
// terminal (`script` gives it one), over the real `factory` bin.
// E-SHD-a: a text-only take yields a draft skill and an outcome check that passes on the recorded
//   state and fails on an untouched one. The draft is the skill's own JSON example, so the prose the
//   drafting session reads and the tool that checks its output cannot drift.
// SHD-3: no terminal, nothing starts; the local hidden-text check runs before the push; `clean`
//   deletes the take at merge. Off: no sheet block, nothing is written. X-3: the core pack carries
//   the skill as text only; no step of the service loads it.
import { execFile, spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { V08_STEP_KINDS } from '@asf/api';
import { corePack } from '@asf/pack-core';
import { DraftInputSchema } from '@asf/shadowing';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { ensureCliBuilt } from './support/cli.js';

const CORE = fileURLToPath(new URL('../../', import.meta.url));
const SKILL = join(CORE, '../packs/core/skills/shadow/SKILL.md');
const PREP = join(CORE, '../packs/core/skills/shadow/scripts/prep.sh');
const CLI_BIN = join(CORE, 'packages/cli/dist/bin.js');
const SUBJECT = 'person-7f3a';
const TASK = 'Rotate the staging TLS certificate';

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

interface Run {
  code: number | null;
  out: string;
}

let dir: string;
let bin: string;

/** `prep.sh <args>`: at a terminal (`script`), or piped. `factory` on PATH is the real bin. */
function prep(args: string[], o: { terminal?: boolean; cwd?: string } = {}): Promise<Run> {
  const env = { PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}`, HOME: dir, LANG: 'C.UTF-8' };
  const command = ['bash', PREP, ...args].map(q).join(' ');
  const argv = o.terminal === false ? ['bash', PREP, ...args] : ['script', '-qec', command, '/dev/null'];
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0] as string, argv.slice(1), { cwd: o.cwd ?? dir, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => {
      out += String(d);
    });
    child.stderr.on('data', (d) => {
      out += String(d);
    });
    child.stdin.end();
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out: out.replace(/\r\n/g, '\n') }));
  });
}

async function writeState(root: string, state: Record<string, string>): Promise<void> {
  for (const [p, body] of Object.entries(state)) {
    await mkdir(dirname(join(root, p)), { recursive: true });
    await writeFile(join(root, p), body);
  }
}

async function runCheck(script: string, cwd: string): Promise<number> {
  try {
    await promisify(execFile)('sh', [script], { cwd });
    return 0;
  } catch (e) {
    return (e as { code?: number }).code ?? -1;
  }
}

/** The ```json example of the shadow skill: what the drafting session is told to write. */
async function skillExample(): Promise<unknown> {
  const text = await readFile(SKILL, 'utf8');
  const m = /\n```json\n([\s\S]*?)\n```\n/.exec(text);
  if (!m?.[1]) throw new Error('the shadow skill has no JSON example');
  return JSON.parse(m[1]);
}

describe('(ds) SHD: shadowing on the person’s machine', () => {
  beforeAll(ensureCliBuilt, 180_000);
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'asf-e2e-shd-'));
    bin = join(dir, 'bin');
    await mkdir(bin);
    await writeFile(join(bin, 'factory'), `#!/bin/sh\nexec ${q(process.execPath)} ${q(CLI_BIN)} "$@"\n`);
    await chmod(join(bin, 'factory'), 0o755);
  });
  afterEach(async () => rm(dir, { recursive: true, force: true }));

  async function takeFiles(o: { sheet?: boolean } = {}) {
    const repo = join(dir, 'repo');
    await mkdir(repo);
    const session = join(dir, 'session.jsonl');
    const notes = join(dir, 'notes.md');
    await writeFile(session, '{"tool":"certtool renew staging.example.org","by":"ops@example.com"}\n');
    await writeFile(notes, 'Why: the old certificate expires on the 3rd; VERSION triggers the reload.\n');
    const sheet = join(dir, 'sheet.yaml');
    const consent = join(dir, 'consent.yaml');
    const manifest = join(dir, 'take.yaml');
    if (o.sheet !== false) {
      await writeFile(
        sheet,
        stringify({
          version: 1,
          client: 'client-acme',
          size: 'startup',
          level: 'session-only',
          purposeLimitTerm: { signed: true, signedOn: '2026-11-01', documentRef: 'contract#purpose' },
          worksCouncil: { exists: false },
          factoryOwners: [SUBJECT, 'owner-b21c'],
        }),
      );
    }
    await writeFile(
      consent,
      stringify({
        version: 1,
        subjectRef: SUBJECT,
        task: TASK,
        form: 'written',
        signedOn: '2026-11-20',
        documentRef: 'consent-0042',
        purpose: 'describe-one-named-task',
        inputs: ['session', 'document'],
      }),
    );
    await writeFile(
      manifest,
      stringify({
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
      }),
    );
    return { repo, session, notes, sheet, consent, manifest, take: join(dir, 'take') };
  }

  it('E-SHD-a: a text-only take yields a draft skill and an outcome check (passes recorded, fails untouched)', async () => {
    const f = await takeFiles();
    const prepared = await prep(
      [
        'prep',
        '--sheet',
        f.sheet,
        '--consent',
        f.consent,
        '--manifest',
        f.manifest,
        '--take',
        f.take,
        '--repo',
        f.repo,
      ],
      { cwd: f.repo },
    );
    expect(prepared.out).toContain('Prepared take cert-take-1: 2 scanned text file(s), no frames.');
    expect(prepared.code).toBe(0);
    const sessionDir = join(f.take, 'session');
    const scanned = await readFile(join(sessionDir, 'text', 'input-1.txt'), 'utf8');
    expect(scanned).toContain('[email]');
    expect(scanned).not.toContain('ops@example.com');

    // The drafting session writes its draft in the session folder: here, the skill's own example.
    const example = await skillExample();
    expect(DraftInputSchema.safeParse(example).success).toBe(true);
    await writeFile(join(sessionDir, 'draft.json'), JSON.stringify(example));
    const bundled = await prep(['bundle', '--sheet', f.sheet, '--consent', f.consent, '--take', f.take], {
      cwd: f.repo,
    });
    expect(bundled.out).toContain('passes on the recorded state (yes), fails on an untouched one (yes)');
    expect(bundled.code).toBe(0);
    const skill = join(f.repo, '.factory/skills/rotate-staging-tls-cert/SKILL.md');
    const check = join(f.repo, 'test/outcome-checks/rotate-staging-tls-cert.sh');
    expect(await readFile(skill, 'utf8')).toContain('name: rotate-staging-tls-cert');

    // The outcome check as the client's CI runs it: passes on the recorded state, fails untouched.
    const ex = example as { selfTest: { recorded: Record<string, string>; untouched: Record<string, string> } };
    const recorded = join(dir, 'recorded');
    const untouched = join(dir, 'untouched');
    await writeState(recorded, ex.selfTest.recorded);
    await writeState(untouched, ex.selfTest.untouched);
    expect(await runCheck(check, recorded)).toBe(0);
    expect(await runCheck(check, untouched)).toBe(1);

    // SHD-3: the local hidden-text check before the push, then deletion at merge.
    const checked = await prep(['check', '--take', f.take, skill, check], { cwd: f.repo });
    expect(checked.out).toContain('no hidden text, no raw input path');
    expect(checked.code).toBe(0);
    const cleaned = await prep(['clean', f.take, '--merged']);
    expect(cleaned.code).toBe(0);
    await expect(stat(f.take)).rejects.toThrow();
    expect((await stat(f.notes)).isFile()).toBe(true);
  });

  it('SHD-3: with no terminal nothing starts; off (no sheet block): refused, nothing written', async () => {
    const f = await takeFiles({ sheet: false });
    const piped = await prep(['prep', '--manifest', f.manifest, '--take', f.take], { terminal: false });
    expect(piped.code).toBe(2);
    expect(piped.out).toContain('needs a person at a terminal');
    const off = await prep(['prep', '--consent', f.consent, '--manifest', f.manifest, '--take', f.take], {
      cwd: f.repo,
    });
    expect(off.out).toContain('refused (off)');
    expect(off.code).toBe(1);
    await expect(stat(f.take)).rejects.toThrow();
    expect(await readdir(f.repo)).toEqual([]);
  });

  it('X-3: the core pack carries the skill as text only; no step of the service loads it', () => {
    expect(Object.keys(corePack.skills)).not.toContain('shadow');
    for (const k of V08_STEP_KINDS) expect(corePack.kitText[k] ?? '').not.toContain('# Shadow');
    expect(corePack.sessionKitText).not.toContain('# Shadow');
  });
});
