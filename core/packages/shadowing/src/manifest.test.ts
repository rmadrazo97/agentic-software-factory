import { describe, expect, it } from 'vitest';
import type { OpenGate } from './gate.js';
import { validateManifest } from './manifest.js';
import { gate, mediaGate, mediaSheet, SUBJECT, TASK } from './testing/fixtures.js';

function manifest(inputs: unknown[], over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    takeId: 'take-1',
    task: TASK,
    goal: 'staging serves the new certificate',
    subjectRef: SUBJECT,
    onlySubjectAppears: true,
    inputs,
    ...over,
  };
}

const video = (seconds = 600, path = '/home/p/rec/take.mp4') => ({
  kind: 'video',
  path,
  seconds,
  narrated: true,
  oneWindow: true,
});

function codes(raw: unknown, g: OpenGate = mediaGate(), fromTerminal = true): string[] {
  const r = validateManifest(raw, { gate: g, fromTerminal });
  return r.ok ? [] : r.refusals.map((x) => x.code);
}

describe('SHD-3: what the script refuses', () => {
  it('accepts one narrated recording under 15 minutes', () => {
    expect(codes(manifest([video()]))).toEqual([]);
  });

  it('refuses a start with no terminal', () => {
    expect(codes(manifest([video()]), mediaGate(), false)).toContain('no-terminal');
  });

  it('refuses more than one recording', () => {
    expect(codes(manifest([video(100, '/a/1.mp4'), video(100, '/a/2.mp4')]))).toContain('more-than-one-recording');
  });

  it('refuses a take over 15 minutes', () => {
    expect(codes(manifest([video(901)]))).toContain('take-too-long');
  });

  it('refuses every "Never" input by name', () => {
    for (const kind of ['webcam', 'keystroke-log', 'background-capture', 'admin-started', 'other-person-session']) {
      expect(codes(manifest([{ kind, path: '/x' }]))).toEqual(['never-input']);
    }
  });

  it('refuses unknown kinds', () => {
    expect(codes(manifest([{ kind: 'screen-stream', path: '/x' }]))).toEqual(['unknown-input']);
  });

  it('refuses a terminal cast that captures input', () => {
    expect(codes(manifest([{ kind: 'terminal-cast', path: '/c.cast', capturesInput: true }]))).toContain('never-input');
  });

  it('refuses an unnarrated or multi-window video', () => {
    expect(codes(manifest([{ ...video(), narrated: false }]))).toContain('not-narrated');
    expect(codes(manifest([{ ...video(), oneWindow: false }]))).toContain('not-one-window');
  });

  it('sends third-party text to the request path', () => {
    expect(codes(manifest([{ kind: 'document', path: '/d/vendor.md', author: 'third-party' }]))).toContain(
      'third-party-text',
    );
  });

  it('refuses relative or unnormalised paths', () => {
    expect(codes(manifest([{ kind: 'document', path: 'notes.md', author: 'subject' }]))).toContain('manifest-invalid');
    expect(codes(manifest([{ kind: 'document', path: '/a/../b.md', author: 'subject' }]))).toContain(
      'manifest-invalid',
    );
  });

  it('refuses a take of another person', () => {
    expect(codes(manifest([video()], { subjectRef: 'person-other' }))).toContain('not-started-by-subject');
  });
});

describe('the gate decides what a take may hold', () => {
  it('refuses video at session-only level', () => {
    expect(codes(manifest([video()]), gate())).toContain('input-not-allowed');
  });

  it('treats a recorder export that does not mask at capture as video', () => {
    const g = gate(
      mediaSheet({
        recorderConsole: {
          viewers: ['person-7f3a'],
          retention: '7 days',
          deletedAtMerge: true,
          adminCanViewAllTakes: false,
        },
      }),
      { inputs: ['recorder-export', 'video'] },
    );
    const r = validateManifest(
      manifest([
        { kind: 'recorder-export', path: '/r/guide.zip', seconds: 300, masksAtCapture: false, hasFrames: true },
      ]),
      { gate: g, fromTerminal: true },
    );
    expect(r.ok && r.value.inputs[0]?.treatedAs).toBe('video');
  });

  it('refuses a recorder export when the sheet does not name its console viewers', () => {
    const g = gate(mediaSheet(), { inputs: ['recorder-export'] });
    expect(
      codes(
        manifest([{ kind: 'recorder-export', path: '/r/g.zip', seconds: 30, masksAtCapture: true, hasFrames: true }]),
        g,
      ),
    ).toContain('recorder-console-unknown');
  });

  it('at self-shadowing nobody else may appear', () => {
    const g = gate({ level: 'self-shadowing' });
    expect(
      codes(manifest([{ kind: 'session', path: '/s/session.jsonl' }], { onlySubjectAppears: false }), g),
    ).toContain('others-appear');
  });
});
