import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FfmpegReducer,
  formatTranscript,
  nodeCommandRunner,
  parseShowinfoTimes,
  parseWhisperCppJson,
  ReduceError,
  WhisperCppTranscriber,
} from './reduce.js';
import { FakeCommandRunner } from './testing/fakes.js';
import { tempRoot } from './testing/fixtures.js';

let root: { dir: string; cleanup: () => Promise<void> };
beforeEach(async () => {
  root = await tempRoot();
});
afterEach(async () => {
  await root.cleanup();
});

const SHOWINFO = [
  '[Parsed_showinfo_1 @ 0x1] n:   0 pts:  12800 pts_time:1.0     duration:512',
  'frame=    1 fps=0.0',
  '[Parsed_showinfo_1 @ 0x1] n:   1 pts: 640000 pts_time:50.25   duration:512',
].join('\n');

describe('FfmpegReducer (argv only; no real ffmpeg)', () => {
  it('passes argv with no shell, file protocol only, input as a file: URL', async () => {
    const runner = new FakeCommandRunner(() => ({ code: 0, stdout: '123.4\n', stderr: '' }));
    const r = new FfmpegReducer({ runner });
    expect(await r.probeSeconds('/media/take one.mp4')).toBeCloseTo(123.4);
    const call = runner.calls[0];
    expect(call?.command).toBe('ffprobe');
    expect(call?.args).toContain('file:/media/take one.mp4');
    expect(
      call?.args.slice(call.args.indexOf('-protocol_whitelist'), call.args.indexOf('-protocol_whitelist') + 2),
    ).toEqual(['-protocol_whitelist', 'file']);
  });

  it('refuses an unreadable length', async () => {
    const r = new FfmpegReducer({ runner: new FakeCommandRunner(() => ({ code: 0, stdout: 'N/A', stderr: '' })) });
    await expect(r.probeSeconds('/m.mp4')).rejects.toBeInstanceOf(ReduceError);
  });

  it('cuts key frames and pairs them with showinfo times', async () => {
    const out = join(root.dir, 'frames');
    await mkdir(out);
    const runner = new FakeCommandRunner(async (_cmd, args) => {
      expect(args).toContain('-nostdin');
      expect(args.some((a) => a.startsWith("select='gt(scene,0.3)'"))).toBe(true);
      await writeFile(join(out, 'frame-00001.png'), 'a');
      await writeFile(join(out, 'frame-00002.png'), 'b');
      return { code: 0, stdout: '', stderr: SHOWINFO };
    });
    const frames = await new FfmpegReducer({ runner }).extractKeyFrames('/m.mp4', out, 10);
    expect(frames.map((f) => f.atSec)).toEqual([1, 50.25]);
    expect(frames[1]?.file).toBe(join(out, 'frame-00002.png'));
  });

  it('fails closed when frames and reported times disagree', async () => {
    const out = join(root.dir, 'frames');
    await mkdir(out);
    const runner = new FakeCommandRunner(async () => {
      await writeFile(join(out, 'frame-00001.png'), 'a');
      return { code: 0, stdout: '', stderr: SHOWINFO };
    });
    await expect(new FfmpegReducer({ runner }).extractKeyFrames('/m.mp4', out, 10)).rejects.toBeInstanceOf(ReduceError);
  });

  it('extracts 16 kHz mono narration', async () => {
    const runner = new FakeCommandRunner(() => ({ code: 0, stdout: '', stderr: '' }));
    await new FfmpegReducer({ runner }).extractAudio('/m.mp4', '/t/a.wav');
    expect(runner.calls[0]?.args).toEqual(expect.arrayContaining(['-vn', '-ac', '1', '-ar', '16000', 'file:/t/a.wav']));
  });

  it('parses showinfo lines only', () => {
    expect(parseShowinfoTimes(SHOWINFO)).toEqual([1, 50.25]);
  });
});

describe('WhisperCppTranscriber (no real whisper)', () => {
  it('runs the CLI with JSON output and reads, then deletes, the JSON', async () => {
    const wav = join(root.dir, 'input-1.wav');
    const runner = new FakeCommandRunner(async (_cmd, args) => {
      const base = args[args.indexOf('-of') + 1];
      await writeFile(
        `${base}.json`,
        JSON.stringify({
          transcription: [
            {
              timestamps: { from: '00:00:00,000', to: '00:00:04,000' },
              offsets: { from: 0, to: 4000 },
              text: ' Open the vault.',
            },
            {
              timestamps: { from: '00:01:05,000', to: '00:01:09,000' },
              offsets: { from: 65000, to: 69000 },
              text: ' Then renew.',
            },
          ],
        }),
      );
      return { code: 0, stdout: '', stderr: '' };
    });
    const t = new WhisperCppTranscriber({ runner, model: '/models/ggml-base.bin' });
    const segs = await t.transcribe(wav);
    expect(runner.calls[0]?.command).toBe('whisper-cli');
    expect(runner.calls[0]?.args).toEqual([
      '-m',
      '/models/ggml-base.bin',
      '-f',
      wav,
      '-oj',
      '-of',
      join(root.dir, 'input-1'),
      '-np',
    ]);
    expect(segs).toEqual([
      { fromSec: 0, toSec: 4, text: 'Open the vault.' },
      { fromSec: 65, toSec: 69, text: 'Then renew.' },
    ]);
    expect(await readdir(root.dir)).toEqual([]);
    expect(formatTranscript(segs)).toBe('[00:00] Open the vault.\n[01:05] Then renew.');
  });

  it('fails closed on malformed output', () => {
    expect(() => parseWhisperCppJson('nope')).toThrow(ReduceError);
    expect(() => parseWhisperCppJson('{"transcription":[{"text":"x"}]}')).toThrow(ReduceError);
  });
});

describe('nodeCommandRunner', () => {
  it('passes shell metacharacters literally (no shell)', async () => {
    const r = await nodeCommandRunner().run(
      process.execPath,
      ['-e', 'process.stdout.write(process.argv[1])', '$(echo hi); rm -rf x'],
      { timeoutMs: 10_000 },
    );
    expect(r.code).toBe(0);
    expect(r.stdout).toBe('$(echo hi); rm -rf x');
  });
});
