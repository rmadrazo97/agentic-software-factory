// What the shipped entry point (`factory shadow`, called by `core:shadow`'s `scripts/prep.sh`) adds
// on top of the typed core (v1.x wave 3, SHD; plan v1.x SHD-1 to SHD-3, owner call 7):
//
// - Session and text only (call 7): until the local speech-to-text and frame OCR spikes pass, the
//   entry point refuses every media input (video, recorder export, screenshot) before the gate's
//   own level and spike checks, whatever the sheet says, and wires no reducer or transcriber. The
//   library keeps its media path for the day a code change lifts `MEDIA_PATHS_ENABLED`.
// - The take record: the raw paths (SHD-2) and the prep's flags, read back for `bundle` and `check`.
// - The local hidden-text check (SHD-3): run over the draft's files before the person pushes the
//   `session` pull request, until the spike confirms the publish-time check covers that pull request.
//   It also refuses any raw input path in those files (SHD-2).

import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { findHiddenText } from '@asf/api';
import { type InputKind, MEDIA_KINDS } from './inputs.js';
import { type Refusal, refusal, ShadowingRefused } from './refusal.js';
import { TAKE_MARKER } from './stage.js';

/**
 * Owner call 7: media paths stay off until the STT and OCR spikes pass. A code change, not a sheet
 * flag, lifts it: the sheet's `spikes` record what passed, this constant is what ships.
 */
export const MEDIA_PATHS_ENABLED = false;

/** Refuses each media input of a raw manifest while media paths are off (call 7). Pure. */
export function refuseMediaInputs(manifest: unknown): Refusal[] {
  if (MEDIA_PATHS_ENABLED) return [];
  const inputs = (manifest as { inputs?: unknown } | null)?.inputs;
  if (!Array.isArray(inputs)) return [];
  const out: Refusal[] = [];
  inputs.forEach((entry, i) => {
    const kind = (entry as { kind?: unknown } | null)?.kind;
    if (typeof kind === 'string' && MEDIA_KINDS.has(kind as InputKind)) {
      out.push(
        refusal(
          'media-off',
          `input-${i + 1}: ${kind} is off until the local speech-to-text and frame OCR spikes pass (session and text only)`,
        ),
      );
    }
  });
  return out;
}

/** What a take folder's private record says, for `bundle` and `check`. */
export interface TakeRecordView {
  readonly takeId: string;
  /** Every raw input path (SHD-2): none may appear in a draft file. */
  readonly rawPaths: readonly string[];
  /** The prep's flags (e.g. `hidden-text-in-input`), carried into the pull request. */
  readonly flags: readonly string[];
}

/** Reads `<takeDir>/private/take.json`. Refuses a folder that is not a take. */
export async function readTakeRecord(takeDir: string): Promise<TakeRecordView> {
  if (!isAbsolute(takeDir)) throw new ShadowingRefused([refusal('not-a-take', 'the take folder must be absolute')]);
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(join(takeDir, 'private', 'take.json'), 'utf8'));
  } catch {
    throw new ShadowingRefused([refusal('not-a-take', 'no take record in this folder')]);
  }
  const r = raw as { marker?: unknown; takeId?: unknown; rawPaths?: unknown; flags?: unknown } | null;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');
  if (r?.marker !== TAKE_MARKER || typeof r.takeId !== 'string' || !strings(r.rawPaths)) {
    throw new ShadowingRefused([refusal('not-a-take', 'no take record in this folder')]);
  }
  return { takeId: r.takeId, rawPaths: r.rawPaths, flags: strings(r.flags) ? r.flags : [] };
}

export interface DraftFile {
  /** As shown to the person: the repo-relative path. */
  readonly path: string;
  readonly content: string;
}

/**
 * The local hidden-text check (SHD-3) and the raw-path check (SHD-2) over a draft's files: every
 * hidden-text hit (security 3's kinds: invisible, bidi, comments, bare CR) and every raw input path
 * refuses, naming the file and where. Pure.
 */
export function checkDraftFiles(files: readonly DraftFile[], rawPaths: readonly string[]): Refusal[] {
  const out: Refusal[] = [];
  for (const f of files) {
    for (const h of findHiddenText(f.content)) {
      out.push(refusal('hidden-text', `${f.path}:${h.line}:${h.column}: hidden text (${h.kind})`));
    }
    if (rawPaths.some((p) => p !== '' && f.content.includes(p))) {
      out.push(refusal('raw-path-leak', `${f.path}: holds a raw input path`));
    }
  }
  return out;
}
