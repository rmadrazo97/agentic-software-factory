// Key frames and transcript (design, "Redaction is a step, not a prompt", step 1).
//
// A recording is cut on the person's machine into key frames and a narration transcript. The
// tools sit behind two small adapter seams, `MediaReducer` and `Transcriber`, so tests use fakes
// and never run a real media tool. The shipped adapters wrap `ffmpeg`/`ffprobe` and whisper.cpp's
// CLI through a `CommandRunner`: argv arrays, no shell, file protocol only, bounded time.
//
// Spikes (plan v1.x SHD): which local speech-to-text, and local OCR over frames. Until the sheet
// records both as passed, the gate allows no video, so these adapters are not reached.

import { execFile } from 'node:child_process';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

export interface KeyFrame {
  /** Absolute path of the frame image, inside the take folder. */
  readonly file: string;
  /** Where the frame sits in the recording, in seconds (a source timestamp, not a duration). */
  readonly atSec: number;
}

export interface TranscriptSegment {
  readonly fromSec: number;
  readonly toSec: number;
  readonly text: string;
}

/** Cuts a recording. Every output lands in `outDir` / `outFile`, which the caller owns. */
export interface MediaReducer {
  /** The recording's length in seconds, read from the file itself. */
  probeSeconds(input: string): Promise<number>;
  /** Key frames (scene changes), at most `maxFrames`, written into `outDir`. */
  extractKeyFrames(input: string, outDir: string, maxFrames: number): Promise<KeyFrame[]>;
  /** The narration track as 16 kHz mono WAV, for the transcriber. */
  extractAudio(input: string, outFile: string): Promise<void>;
}

/** Local speech-to-text over a WAV file. Never sends audio off the machine. */
export interface Transcriber {
  transcribe(wavFile: string): Promise<TranscriptSegment[]>;
}

export interface CommandResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs one program with an argv array (no shell). */
export interface CommandRunner {
  run(command: string, args: readonly string[], opts: { readonly timeoutMs: number }): Promise<CommandResult>;
}

/** The Node runner: `execFile`, no shell, a minimal environment, a time limit and an output cap. */
export function nodeCommandRunner(
  env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin' },
): CommandRunner {
  return {
    run: (command, args, opts) =>
      new Promise((resolve) => {
        execFile(
          command,
          [...args],
          { shell: false, env, timeout: opts.timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
          (err, stdout, stderr) => {
            const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
            resolve({ code, stdout: String(stdout), stderr: String(stderr) });
          },
        );
      }),
  };
}

export class ReduceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReduceError';
  }
}

/** `file:` prefix so ffmpeg never treats a path as a URL or another protocol. */
function fileUrl(path: string): string {
  return `file:${path}`;
}

export interface FfmpegReducerOptions {
  readonly runner: CommandRunner;
  readonly ffmpeg?: string;
  readonly ffprobe?: string;
  /** Scene-change threshold for `select='gt(scene,T)'`. */
  readonly sceneThreshold?: number;
  readonly timeoutMs?: number;
}

/** `ffmpeg`/`ffprobe` behind the `MediaReducer` seam. */
export class FfmpegReducer implements MediaReducer {
  private readonly o: Required<FfmpegReducerOptions>;
  constructor(o: FfmpegReducerOptions) {
    this.o = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', sceneThreshold: 0.3, timeoutMs: 10 * 60_000, ...o };
  }

  /** argv for the duration probe (exported for tests and the notes). */
  probeArgs(input: string): string[] {
    return [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      fileUrl(input),
    ];
  }

  framesArgs(input: string, outDir: string, maxFrames: number): string[] {
    return [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'info',
      '-protocol_whitelist',
      'file',
      '-i',
      fileUrl(input),
      '-an',
      '-vf',
      `select='gt(scene,${this.o.sceneThreshold})',showinfo`,
      '-fps_mode',
      'vfr',
      '-frames:v',
      String(maxFrames),
      fileUrl(join(outDir, 'frame-%05d.png')),
    ];
  }

  audioArgs(input: string, outFile: string): string[] {
    return [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-protocol_whitelist',
      'file',
      '-i',
      fileUrl(input),
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'pcm_s16le',
      '-y',
      fileUrl(outFile),
    ];
  }

  async probeSeconds(input: string): Promise<number> {
    const r = await this.o.runner.run(this.o.ffprobe, this.probeArgs(input), { timeoutMs: this.o.timeoutMs });
    const seconds = Number.parseFloat(r.stdout.trim());
    if (r.code !== 0 || !Number.isFinite(seconds) || seconds <= 0) {
      throw new ReduceError('ffprobe could not read the recording length');
    }
    return seconds;
  }

  async extractKeyFrames(input: string, outDir: string, maxFrames: number): Promise<KeyFrame[]> {
    const r = await this.o.runner.run(this.o.ffmpeg, this.framesArgs(input, outDir, maxFrames), {
      timeoutMs: this.o.timeoutMs,
    });
    if (r.code !== 0) throw new ReduceError('ffmpeg could not cut key frames');
    const times = parseShowinfoTimes(r.stderr);
    const files = (await readdir(outDir)).filter((f) => /^frame-\d{5}\.png$/.test(f)).sort();
    if (files.length !== times.length) {
      throw new ReduceError(`ffmpeg wrote ${files.length} frames but reported ${times.length}`);
    }
    return files.map((f, i) => ({ file: join(outDir, f), atSec: times[i] ?? 0 }));
  }

  async extractAudio(input: string, outFile: string): Promise<void> {
    const r = await this.o.runner.run(this.o.ffmpeg, this.audioArgs(input, outFile), { timeoutMs: this.o.timeoutMs });
    if (r.code !== 0) throw new ReduceError('ffmpeg could not extract the narration');
  }
}

/** `pts_time:` of each frame the `showinfo` filter printed, in order. */
export function parseShowinfoTimes(stderr: string): number[] {
  const out: number[] = [];
  for (const line of stderr.split('\n')) {
    if (!line.includes('Parsed_showinfo')) continue;
    const m = /\bpts_time:\s*(-?\d+(?:\.\d+)?)/.exec(line);
    if (m?.[1] !== undefined) out.push(Math.max(0, Number.parseFloat(m[1])));
  }
  return out;
}

export interface WhisperCppOptions {
  readonly runner: CommandRunner;
  /** Path to the local ggml model file. */
  readonly model: string;
  readonly binary?: string;
  readonly timeoutMs?: number;
}

/** whisper.cpp's CLI behind the `Transcriber` seam (JSON output, `-oj -of <base>`). */
export class WhisperCppTranscriber implements Transcriber {
  private readonly o: Required<WhisperCppOptions>;
  constructor(o: WhisperCppOptions) {
    this.o = { binary: 'whisper-cli', timeoutMs: 30 * 60_000, ...o };
  }

  args(wavFile: string, outBase: string): string[] {
    return ['-m', this.o.model, '-f', wavFile, '-oj', '-of', outBase, '-np'];
  }

  async transcribe(wavFile: string): Promise<TranscriptSegment[]> {
    const outBase = wavFile.replace(/\.wav$/, '');
    const r = await this.o.runner.run(this.o.binary, this.args(wavFile, outBase), { timeoutMs: this.o.timeoutMs });
    if (r.code !== 0) throw new ReduceError('the transcriber failed');
    const jsonFile = `${outBase}.json`;
    try {
      return parseWhisperCppJson(await readFile(jsonFile, 'utf8'));
    } finally {
      await rm(jsonFile, { force: true });
    }
  }
}

/** Parses whisper.cpp's `-oj` output: `transcription[].offsets.{from,to}` in ms and `text`. */
export function parseWhisperCppJson(json: string): TranscriptSegment[] {
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    throw new ReduceError('the transcriber wrote no valid JSON');
  }
  const list = (doc as { transcription?: unknown }).transcription;
  if (!Array.isArray(list)) throw new ReduceError('the transcriber JSON has no transcription list');
  return list.map((seg) => {
    const s = seg as { offsets?: { from?: unknown; to?: unknown }; text?: unknown };
    const from = Number(s.offsets?.from);
    const to = Number(s.offsets?.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || typeof s.text !== 'string') {
      throw new ReduceError('the transcriber JSON has a malformed segment');
    }
    return { fromSec: from / 1000, toSec: to / 1000, text: s.text.trim() };
  });
}

/** Renders segments as `[mm:ss] text` lines (the timestamps let steps cite their source). */
export function formatTranscript(segments: readonly TranscriptSegment[]): string {
  return segments
    .map((s) => {
      const t = Math.floor(s.fromSec);
      const mm = String(Math.floor(t / 60)).padStart(2, '0');
      const ss = String(t % 60).padStart(2, '0');
      return `[${mm}:${ss}] ${s.text}`;
    })
    .join('\n');
}
