// The fixed prep order (design, "Redaction is a step, not a prompt"; plan v1.x SHD-1, SHD-2).
//
// 1. Cut each recording into key frames and a transcript, in a take folder outside the repo.
// 2. Scan all text (transcripts, documents, session logs) with the redactor and the mask.
// 3. Stage every frame as withheld. The person picks; unpicked frames are deleted.
// 4. Only then can the drafting session open, on the take's `session/` folder alone.
//
// Take folder layout (mode 0700, created fresh):
//   private/take.json        raw input paths, for `cleanTake`; never inside `session/`; MAC'd under
//                            a per-machine key outside the take (`record-key.ts`; fix-cht-shd)
//   staging/withheld/<id>/   frames before the pick; deleted at the pick
//   staging/work/            narration audio; deleted after transcription
//   session/intent.txt       the intent line, masked
//   session/text/<id>.txt    redacted text, raw paths replaced
//   session/frames/<f>.png   picked frames only
//
// The raw file never enters `session/`: names inside it are derived (`input-1`, `f-001`), raw
// paths in text are replaced, and `sessionInputs` re-checks every session file before it answers.

import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import type { Redactor } from '@asf/api';
import { mask } from '@asf/api';
import { isOpenGate, type OpenGate } from './gate.js';
import { MAX_TAKE_SECONDS } from './inputs.js';
import { type TakeInput, validateManifest } from './manifest.js';
import { openTakeRecord, sealTakeRecord, takeRecordKey } from './record-key.js';
import { maskRedactor, REDACTOR_UNAVAILABLE, redactorUnavailable, redactText } from './redact.js';
import { formatTranscript, type MediaReducer, type Transcriber } from './reduce.js';
import { type Checked, refusal, ShadowingRefused } from './refusal.js';

export const TAKE_MARKER = 'asf.shadowing.take.v1';
const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const RAW_PLACEHOLDER = '[local-file]';

export type FrameStatus = 'withheld' | 'picked' | 'deleted';

export interface StagedFrame {
  readonly id: string;
  readonly inputId: string;
  /** Source timestamp inside the recording; absent for a screenshot. */
  readonly atSec?: number;
  status: FrameStatus;
  /** Absolute path: in `staging/` while withheld, in `session/frames/` once picked. */
  file: string;
}

export interface StagedText {
  readonly inputId: string;
  readonly kind: TakeInput['kind'] | 'narration';
  /** Absolute path inside `session/text/`. */
  readonly file: string;
  readonly via: string;
  readonly hiddenTextHits: number;
}

export interface SessionInputs {
  /** The only folder the drafting session may open. */
  readonly sessionDir: string;
  readonly intent: string;
  /** Paths relative to `sessionDir`. */
  readonly texts: readonly string[];
  readonly frames: readonly { readonly file: string; readonly atSec?: number }[];
}

export interface PrepareOptions {
  readonly gate: OpenGate;
  readonly manifest: unknown;
  /** Whether stdin is a TTY: the person started the prep at a terminal (SHD-3). */
  readonly fromTerminal: boolean;
  /** A new folder outside the repo; it must not exist yet. */
  readonly takeDir: string;
  readonly repoRoot: string;
  readonly reducer?: MediaReducer;
  readonly transcriber?: Transcriber;
  readonly redactor?: Redactor;
  readonly maxFramesPerRecording?: number;
  /**
   * v1.x fix-cht-shd (security review w23 finding 5): the person's home, whose config folder holds
   * the per-machine key the take record is MAC'd under (`LOCAL_FILES.shadowTakeKey`, made on first use).
   */
  readonly keyHome: string;
}

/**
 * One raw input the take owns, as it was when staged (v1.x wave 1 fix, security review 8): its
 * real path and its identity on disk. `cleanTake` deletes a path only while it is still that same
 * regular file, so a record edited later (the take folder is the person's, and a drafting session
 * may reach it) cannot turn `clean` into a delete of any other file.
 */
interface RawMediaRecord {
  path: string;
  dev: number;
  ino: number;
  size: number;
}

interface TakeRecord {
  marker: typeof TAKE_MARKER;
  takeId: string;
  /** Raw inputs the take owns and `cleanTake` deletes: recordings, screenshots, casts. */
  rawMedia: RawMediaRecord[];
  /** Every raw input path, for the SHD-2 check. */
  rawPaths: string[];
  /** v1.x wave 3: the prep's flags, written once the prep is done (`readTakeRecord`). */
  flags?: string[];
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function replaceRawPaths(text: string, rawPaths: readonly string[]): string {
  let out = text;
  for (const p of [...rawPaths].sort((a, b) => b.length - a.length)) out = out.split(p).join(RAW_PLACEHOLDER);
  return out;
}

/** A prepared take. Its methods enforce the order: pick, then session inputs, then clean. */
export class Take {
  readonly takeId: string;
  readonly takeDir: string;
  readonly sessionDir: string;
  readonly task: string;
  readonly goal: string;
  readonly frames: StagedFrame[];
  readonly texts: readonly StagedText[];
  readonly flags: readonly string[];
  private state: 'staged' | 'picked' | 'cleaned' = 'staged';
  readonly #rawPaths: readonly string[];
  readonly #keyHome: string;

  constructor(init: {
    takeId: string;
    takeDir: string;
    task: string;
    goal: string;
    frames: StagedFrame[];
    texts: StagedText[];
    flags: string[];
    rawPaths: string[];
    keyHome: string;
  }) {
    this.takeId = init.takeId;
    this.takeDir = init.takeDir;
    this.sessionDir = join(init.takeDir, 'session');
    this.task = init.task;
    this.goal = init.goal;
    this.frames = init.frames;
    this.texts = init.texts;
    this.flags = init.flags;
    this.#rawPaths = init.rawPaths;
    this.#keyHome = init.keyHome;
  }

  get status(): 'staged' | 'picked' | 'cleaned' {
    return this.state;
  }

  /** The person's pick. Picked frames move into `session/frames/`; every other frame is deleted. */
  async pick(frameIds: readonly string[]): Promise<void> {
    if (this.state !== 'staged') throw new Error(`pick: the take is ${this.state}`);
    const known = new Set(this.frames.map((f) => f.id));
    for (const id of frameIds) if (!known.has(id)) throw new Error(`pick: unknown frame ${id}`);
    const picked = new Set(frameIds);
    const outDir = join(this.sessionDir, 'frames');
    await mkdir(outDir, { recursive: true, mode: 0o700 });
    for (const f of this.frames) {
      if (picked.has(f.id)) {
        const to = join(outDir, `${f.id}${extname(f.file).toLowerCase() || '.png'}`);
        await rename(f.file, to);
        f.file = to;
        f.status = 'picked';
      } else {
        await rm(f.file, { force: true });
        f.status = 'deleted';
      }
    }
    // Nothing withheld survives the pick.
    await rm(join(this.takeDir, 'staging'), { recursive: true, force: true });
    this.state = 'picked';
  }

  /** What the drafting session reads (SHD-2: no raw path, only picked frames and scanned text). */
  async sessionInputs(): Promise<SessionInputs> {
    if (this.state !== 'picked') throw new Error('sessionInputs: the person has not picked frames yet');
    const out: SessionInputs = {
      sessionDir: this.sessionDir,
      intent: 'intent.txt',
      texts: this.texts.map((t) => relative(this.sessionDir, t.file)),
      frames: this.frames
        .filter((f) => f.status === 'picked')
        .map((f) =>
          f.atSec === undefined
            ? { file: relative(this.sessionDir, f.file) }
            : { file: relative(this.sessionDir, f.file), atSec: f.atSec },
        ),
    };
    await assertNoRawPaths(this.sessionDir, out, this.#rawPaths);
    return out;
  }

  /** Deletes the take folder and the raw media it owns (at merge or withdrawal). */
  async clean(reason: 'merged' | 'withdrawn'): Promise<CleanResult> {
    const r = await cleanTake(this.takeDir, reason, this.#keyHome);
    this.state = 'cleaned';
    return r;
  }
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(p)));
    else out.push(p);
  }
  return out;
}

async function assertNoRawPaths(sessionDir: string, inputs: SessionInputs, rawPaths: readonly string[]): Promise<void> {
  const leaks: string[] = [];
  const json = JSON.stringify({ ...inputs, sessionDir: '' });
  if (rawPaths.some((p) => json.includes(p))) leaks.push('session inputs');
  for (const file of await listFiles(sessionDir)) {
    if (extname(file) !== '.txt') continue;
    const body = await readFile(file, 'utf8');
    if (rawPaths.some((p) => body.includes(p))) leaks.push(relative(sessionDir, file));
  }
  if (leaks.length > 0) {
    throw new ShadowingRefused([refusal('raw-path-leak', `a raw input path reached the session: ${leaks.join(', ')}`)]);
  }
}

/**
 * Runs the fixed prep order on one take. Refuses before touching anything when the gate or the
 * manifest refuses; on any failure after the take folder exists, deletes it.
 */
export async function prepareTake(o: PrepareOptions): Promise<Checked<Take>> {
  if (!isOpenGate(o.gate)) return { ok: false, refusals: [refusal('gate-closed', 'no open gate: shadowing is off')] };
  const v = validateManifest(o.manifest, { gate: o.gate, fromTerminal: o.fromTerminal });
  if (!v.ok) return v;
  const { manifest, inputs } = v.value;

  if (!isAbsolute(o.takeDir) || !isAbsolute(o.repoRoot)) {
    return { ok: false, refusals: [refusal('take-dir-invalid', 'the take folder and repo root must be absolute')] };
  }
  let repo: string;
  let takeDir: string;
  try {
    repo = await realpath(o.repoRoot);
    takeDir = join(await realpath(dirname(resolve(o.takeDir))), basename(o.takeDir));
  } catch {
    return {
      ok: false,
      refusals: [refusal('take-dir-invalid', "the repo root or the take folder's parent is missing")],
    };
  }
  if (isInside(repo, takeDir)) {
    return { ok: false, refusals: [refusal('take-dir-in-repo', 'the take folder must be outside the repo')] };
  }
  if (isInside(takeDir, repo)) {
    return { ok: false, refusals: [refusal('take-dir-contains-repo', 'the take folder must not contain the repo')] };
  }
  if (await exists(takeDir)) {
    return { ok: false, refusals: [refusal('take-dir-exists', 'the take folder must be new')] };
  }
  if (!isAbsolute(o.keyHome)) {
    return { ok: false, refusals: [refusal('take-key-invalid', 'the key home must be absolute')] };
  }
  let key: Buffer;
  try {
    key = await takeRecordKey(o.keyHome, true);
  } catch (e) {
    if (e instanceof ShadowingRefused) return { ok: false, refusals: [...e.refusals] };
    return { ok: false, refusals: [refusal('take-key-invalid', 'the take record key could not be made')] };
  }
  const media = inputs.filter((i) => i.kind === 'video' || i.kind === 'recorder-export');
  if (media.length > 0 && (!o.reducer || !o.transcriber)) {
    return { ok: false, refusals: [refusal('reducer-missing', 'a recording needs the local reducer and transcriber')] };
  }
  for (const i of inputs) {
    if (isInside(repo, i.path)) {
      // A raw recording inside the repo could be committed; text inputs (runbooks) may live there.
      if (i.kind === 'video' || i.kind === 'recorder-export' || i.kind === 'screenshot') {
        return { ok: false, refusals: [refusal('raw-in-repo', `${i.id}: raw media must not sit inside the repo`)] };
      }
    }
  }

  // Probe recordings before any cut: the file's own length decides, not the manifest.
  for (const i of media) {
    const seconds = await o.reducer?.probeSeconds(i.path).catch(() => undefined);
    if (seconds === undefined || !(seconds <= MAX_TAKE_SECONDS)) {
      return { ok: false, refusals: [refusal('take-too-long', `${i.id}: over 15 minutes`)] };
    }
  }

  const redactor = o.redactor ?? maskRedactor;
  const rawPaths = inputs.map((i) => i.path);
  const maxFrames = o.maxFramesPerRecording ?? 200;
  const sessionDir = join(takeDir, 'session');
  const textDir = join(sessionDir, 'text');
  const withheld = join(takeDir, 'staging', 'withheld');
  const work = join(takeDir, 'staging', 'work');

  await mkdir(takeDir, { mode: 0o700 });
  try {
    for (const d of [join(takeDir, 'private'), textDir, withheld, work])
      await mkdir(d, { recursive: true, mode: 0o700 });
    const rawMedia: RawMediaRecord[] = [];
    for (const i of inputs) {
      if (!['video', 'recorder-export', 'screenshot', 'terminal-cast'].includes(i.kind)) continue;
      const path = await realpath(i.path);
      const st = await lstat(path);
      if (st.isFile()) rawMedia.push({ path, dev: st.dev, ino: st.ino, size: st.size });
    }
    const record: TakeRecord = { marker: TAKE_MARKER, takeId: manifest.takeId, rawMedia, rawPaths };
    const sealed = (r: TakeRecord) => `${JSON.stringify(sealTakeRecord(key, takeDir, r), null, 2)}\n`;
    await writeFile(join(takeDir, 'private', 'take.json'), sealed(record), { mode: 0o600 });

    const texts: StagedText[] = [];
    const frames: StagedFrame[] = [];
    const flags = new Set<string>();
    let frameNo = 0;
    const nextFrameId = () => `f-${String(++frameNo).padStart(3, '0')}`;

    const writeScanned = async (inputId: string, kind: StagedText['kind'], name: string, raw: string) => {
      const r = await redactText(raw, redactor);
      // D1: a redactor that cannot redact stops the prep; the mask-only copy is never staged instead.
      if (!r.ok) throw new ShadowingRefused([refusal(REDACTOR_UNAVAILABLE, redactorUnavailable(r.reason))]);
      if (r.hiddenText.length > 0) flags.add('hidden-text-in-input');
      const file = join(textDir, name);
      await writeFile(file, replaceRawPaths(r.text, rawPaths), { mode: 0o600 });
      texts.push({ inputId, kind, file, via: r.via, hiddenTextHits: r.hiddenText.length });
    };

    // Step 2 for text inputs, step 1 and 2 for recordings, step 3 for every frame.
    for (const i of inputs) {
      switch (i.kind) {
        case 'video':
        case 'recorder-export': {
          if (i.treatedAs === 'video' && i.kind === 'recorder-export') flags.add('recorder-export-treated-as-video');
          const frameDir = join(withheld, i.id);
          await mkdir(frameDir, { mode: 0o700 });
          const cut = (await o.reducer?.extractKeyFrames(i.path, frameDir, maxFrames)) ?? [];
          for (const k of cut) {
            if (!isInside(frameDir, k.file)) throw new Error('the reducer wrote a frame outside the take folder');
            frames.push({ id: nextFrameId(), inputId: i.id, atSec: k.atSec, status: 'withheld', file: k.file });
          }
          const wav = join(work, `${i.id}.wav`);
          await o.reducer?.extractAudio(i.path, wav);
          const segments = (await o.transcriber?.transcribe(wav)) ?? [];
          await rm(wav, { force: true });
          await writeScanned(i.id, 'narration', `${i.id}.narration.txt`, formatTranscript(segments));
          break;
        }
        case 'screenshot': {
          const frameDir = join(withheld, i.id);
          await mkdir(frameDir, { mode: 0o700 });
          const to = join(
            frameDir,
            `shot${
              extname(i.path)
                .toLowerCase()
                .replace(/[^a-z0-9.]/g, '') || '.png'
            }`,
          );
          await copyFile(i.path, to, constants.COPYFILE_EXCL);
          frames.push({ id: nextFrameId(), inputId: i.id, status: 'withheld', file: to });
          break;
        }
        default: {
          const st = await stat(i.path);
          if (!st.isFile() || st.size > MAX_TEXT_BYTES) throw new Error(`${i.id}: not a file, or over 5 MiB`);
          await writeScanned(i.id, i.kind, `${i.id}.txt`, await readFile(i.path, 'utf8'));
          break;
        }
      }
    }
    await rm(work, { recursive: true, force: true });
    // v1.x wave 3: the flags join the record, so `bundle` (another process) carries them on.
    await writeFile(join(takeDir, 'private', 'take.json'), sealed({ ...record, flags: [...flags].sort() }), {
      mode: 0o600,
    });
    await writeFile(join(sessionDir, 'intent.txt'), `${mask(`Task: ${manifest.task}\nGoal: ${manifest.goal}`)}\n`, {
      mode: 0o600,
    });

    return {
      ok: true,
      value: new Take({
        takeId: manifest.takeId,
        takeDir,
        task: manifest.task,
        goal: manifest.goal,
        frames,
        texts,
        flags: [...flags].sort(),
        rawPaths,
        keyHome: o.keyHome,
      }),
    };
  } catch (err) {
    await rm(takeDir, { recursive: true, force: true });
    if (err instanceof ShadowingRefused) return { ok: false, refusals: [...err.refusals] };
    return { ok: false, refusals: [refusal('prep-failed', err instanceof Error ? mask(err.message) : 'prep failed')] };
  }
}

export interface CleanResult {
  readonly reason: 'merged' | 'withdrawn';
  readonly rawMediaDeleted: number;
  /** Listed files left alone: not the regular file staged (another file, a link, changed, or a bad entry). */
  readonly rawMediaRefused: number;
}

/** True when `r` names, by its real path, the very regular file that was staged. */
async function sameStagedFile(r: unknown): Promise<boolean> {
  if (r === null || typeof r !== 'object') return false;
  const { path, dev, ino, size } = r as Partial<RawMediaRecord>;
  if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path) return false;
  if (![dev, ino, size].every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
  try {
    if ((await realpath(path)) !== path) return false;
    const st = await lstat(path);
    return st.isFile() && st.dev === dev && st.ino === ino && st.size === size;
  } catch {
    return false;
  }
}

/**
 * Reads and verifies `<takeDir>/private/take.json` (fix-cht-shd): its MAC, under this machine's key,
 * must cover the record and the take folder's real path. Returns the folder's real path and the
 * verified fields; refuses (`not-a-take`, `take-key-missing`, `take-record-forged`) otherwise.
 */
export async function readVerifiedTakeRecord(
  takeDir: string,
  keyHome: string,
): Promise<{ realDir: string; record: Record<string, unknown> }> {
  if (!isAbsolute(takeDir)) throw new ShadowingRefused([refusal('not-a-take', 'the take folder must be absolute')]);
  let realDir: string;
  let text: string;
  try {
    realDir = await realpath(takeDir);
    text = await readFile(join(realDir, 'private', 'take.json'), 'utf8');
  } catch {
    throw new ShadowingRefused([refusal('not-a-take', 'no take record in this folder')]);
  }
  if (!isAbsolute(keyHome)) throw new ShadowingRefused([refusal('take-key-invalid', 'the key home must be absolute')]);
  const key = await takeRecordKey(keyHome, false);
  return { realDir, record: openTakeRecord(key, realDir, text) };
}

/**
 * `prep clean`: at merge or withdrawal, deletes the raw media the take owns and the take folder.
 * Refuses a folder without the take marker, or whose record does not verify (fix-cht-shd), so it
 * never deletes anything else.
 */
export async function cleanTake(
  takeDir: string,
  reason: 'merged' | 'withdrawn',
  keyHome: string,
): Promise<CleanResult> {
  const { realDir, record: verified } = await readVerifiedTakeRecord(takeDir, keyHome);
  const record = verified as unknown as TakeRecord;
  if (record.marker !== TAKE_MARKER || !Array.isArray(record.rawMedia)) {
    throw new ShadowingRefused([refusal('not-a-take', 'no take record in this folder')]);
  }
  let rawMediaDeleted = 0;
  let rawMediaRefused = 0;
  for (const r of record.rawMedia as unknown[]) {
    const path = (r as { path?: unknown } | null)?.path;
    if (typeof path === 'string' && isAbsolute(path) && !(await exists(path))) continue; // already gone
    if (!(await sameStagedFile(r))) {
      rawMediaRefused += 1;
      continue;
    }
    await rm(path as string, { force: true });
    rawMediaDeleted += 1;
  }
  await rm(realDir, { recursive: true, force: true });
  return { reason, rawMediaDeleted, rawMediaRefused };
}
