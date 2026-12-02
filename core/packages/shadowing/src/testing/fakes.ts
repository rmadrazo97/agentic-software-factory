// Test fakes for the media seams and the redactor. No real media tool runs in any test.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mask, type Redactor, type RedactRequest, type RedactResult } from '@asf/api';
import type {
  CommandResult,
  CommandRunner,
  KeyFrame,
  MediaReducer,
  Transcriber,
  TranscriptSegment,
} from '../reduce.js';

/** Writes small placeholder frame files and reports a fixed length. */
export class FakeMediaReducer implements MediaReducer {
  readonly calls: string[] = [];
  constructor(private readonly o: { seconds: number; frameTimes: number[]; failFrames?: boolean }) {}

  async probeSeconds(input: string): Promise<number> {
    this.calls.push(`probe ${input}`);
    return this.o.seconds;
  }

  async extractKeyFrames(input: string, outDir: string, maxFrames: number): Promise<KeyFrame[]> {
    this.calls.push(`frames ${input}`);
    if (this.o.failFrames) throw new Error('fake reducer failed');
    const out: KeyFrame[] = [];
    for (const [i, t] of this.o.frameTimes.slice(0, maxFrames).entries()) {
      const file = join(outDir, `frame-${String(i + 1).padStart(5, '0')}.png`);
      await writeFile(file, `fake frame ${i + 1}`);
      out.push({ file, atSec: t });
    }
    return out;
  }

  async extractAudio(input: string, outFile: string): Promise<void> {
    this.calls.push(`audio ${input}`);
    await writeFile(outFile, 'RIFF fake');
  }
}

export class FakeTranscriber implements Transcriber {
  readonly calls: string[] = [];
  constructor(private readonly segments: TranscriptSegment[]) {}
  async transcribe(wavFile: string): Promise<TranscriptSegment[]> {
    this.calls.push(wavFile);
    return this.segments;
  }
}

/**
 * Replaces listed words with `[redacted]`, or fails as told: `unavailable` keeps the contract
 * (`ok: false`, the mask-only copy); `throw`, `hang` and `non-result` break it.
 */
export class FakeRedactor implements Redactor {
  readonly name = 'fake';
  readonly seen: RedactRequest[] = [];
  constructor(
    private readonly o: { words?: string[]; behaviour?: 'ok' | 'unavailable' | 'throw' | 'hang' | 'non-result' } = {},
  ) {}
  redact(req: RedactRequest): Promise<RedactResult> {
    this.seen.push(req);
    switch (this.o.behaviour ?? 'ok') {
      case 'unavailable':
        return Promise.resolve({ ok: false, reason: 'unreachable', masked: mask(req.text) });
      case 'throw':
        return Promise.reject(new Error('redactor down'));
      case 'hang':
        return new Promise(() => {});
      case 'non-result':
        return Promise.resolve(undefined as unknown as RedactResult);
      default: {
        let out = req.text;
        for (const w of this.o.words ?? []) out = out.split(w).join('[redacted]');
        return Promise.resolve({ ok: true, text: mask(out), found: {} });
      }
    }
  }
}

/** Records argv and answers from a script; optionally writes files a real tool would write. */
export class FakeCommandRunner implements CommandRunner {
  readonly calls: { command: string; args: readonly string[] }[] = [];
  constructor(
    private readonly respond: (command: string, args: readonly string[]) => Promise<CommandResult> | CommandResult,
  ) {}
  async run(command: string, args: readonly string[]): Promise<CommandResult> {
    this.calls.push({ command, args: [...args] });
    return this.respond(command, args);
  }
}
