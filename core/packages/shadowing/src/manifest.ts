// The take manifest: what one take holds (design, "Inputs"; plan v1.x SHD-3).
//
// A take is one known task, recorded on purpose and started by the person, with one intent line
// (task and goal). The manifest lists its inputs by local path. Paths stay on the person's
// machine: nothing in this package copies a raw path into what the drafting session reads
// (see stage.ts).

import { isAbsolute, normalize } from 'node:path';
import { z } from 'zod';
import { normaliseTask, type OpenGate } from './gate.js';
import { INPUT_KINDS, type InputKind, MAX_TAKE_SECONDS, NEVER_INPUTS } from './inputs.js';
import { type Checked, type Refusal, refusal, schemaRefusals } from './refusal.js';

const localPath = z
  .string()
  .min(2)
  .max(4096)
  .refine((p) => isAbsolute(p) && normalize(p) === p && !p.includes('\0'), 'an absolute, normalised local path');
const author = z.enum(['subject', 'third-party']);

const InputEntrySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('session'), path: localPath }),
  z.strictObject({
    kind: z.literal('video'),
    path: localPath,
    /** As stated by the person; the prep re-probes the file and refuses on its own reading. */
    seconds: z.number().positive(),
    narrated: z.boolean(),
    oneWindow: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('recorder-export'),
    path: localPath,
    seconds: z.number().positive(),
    /** The capability rule: does the tool redact before capture or on the device? */
    masksAtCapture: z.boolean(),
    /** The export carries frames (a guide, a trace) rather than a plain video file. */
    hasFrames: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('terminal-cast'), path: localPath, capturesInput: z.boolean() }),
  z.strictObject({ kind: z.literal('document'), path: localPath, author }),
  z.strictObject({ kind: z.literal('screenshot'), path: localPath }),
  z.strictObject({ kind: z.literal('transcript'), path: localPath, author }),
  z.strictObject({ kind: z.literal('typed-description'), path: localPath, author }),
]);
export type InputEntry = z.infer<typeof InputEntrySchema>;

export const TakeManifestSchema = z.strictObject({
  version: z.literal(1),
  takeId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  /** The intent line: the task, and its goal. */
  task: z.string().trim().min(1).max(200),
  goal: z.string().trim().min(1).max(300),
  subjectRef: z.string().min(1).max(128),
  /** The person attests that nobody else appears in any input (required at self-shadowing). */
  onlySubjectAppears: z.boolean(),
  inputs: z.array(InputEntrySchema).min(1).max(50),
});
export type TakeManifest = z.infer<typeof TakeManifestSchema>;

/** An input after the capability rule: a recorder export that does not mask at capture is video. */
export type TakeInput = InputEntry & { readonly id: string; readonly treatedAs: InputKind };

export interface ValidTake {
  readonly manifest: TakeManifest;
  readonly inputs: readonly TakeInput[];
}

export interface ManifestContext {
  readonly gate: OpenGate;
  /** Whether the prep was started from an interactive terminal (stdin is a TTY). */
  readonly fromTerminal: boolean;
}

/**
 * Validates a manifest against the gate. Refuses (SHD-3) a start with no terminal, more than one
 * recording, a recording over 15 minutes, any "Never" input, and anything the gate does not allow.
 */
export function validateManifest(raw: unknown, ctx: ManifestContext): Checked<ValidTake> {
  const out: Refusal[] = [];
  if (!ctx.fromTerminal) {
    out.push(refusal('no-terminal', 'the prep must be started by the person at a terminal'));
  }

  // Name "Never" kinds before the schema does, so the refusal says why.
  const rawInputs = (raw as { inputs?: unknown } | null)?.inputs;
  if (Array.isArray(rawInputs)) {
    for (const entry of rawInputs) {
      const kind = (entry as { kind?: unknown } | null)?.kind;
      if (typeof kind === 'string' && Object.hasOwn(NEVER_INPUTS, kind)) {
        out.push(refusal('never-input', NEVER_INPUTS[kind] ?? kind));
      } else if (typeof kind === 'string' && !(INPUT_KINDS as readonly string[]).includes(kind)) {
        out.push(refusal('unknown-input', `unknown input kind ${JSON.stringify(kind.slice(0, 40))}`));
      }
    }
  }
  if (out.some((r) => r.code === 'never-input' || r.code === 'unknown-input')) return { ok: false, refusals: out };

  const parsed = TakeManifestSchema.safeParse(raw);
  if (!parsed.success)
    return { ok: false, refusals: [...out, ...schemaRefusals('manifest-invalid', parsed.error.issues)] };
  const manifest = parsed.data;
  const { gate } = ctx;

  if (manifest.subjectRef !== gate.subjectRef) {
    out.push(refusal('not-started-by-subject', "the take is not the consenting person's"));
  }
  if (normaliseTask(manifest.task) !== normaliseTask(gate.consent.task)) {
    out.push(refusal('consent-task-mismatch', 'the take names a different task than the consent'));
  }
  if (gate.sheet.level === 'self-shadowing' && !manifest.onlySubjectAppears) {
    out.push(refusal('others-appear', 'at self-shadowing nobody but the person may appear in the take'));
  }

  const seen = new Set<string>();
  const inputs: TakeInput[] = [];
  let recordings = 0;
  manifest.inputs.forEach((entry, i) => {
    const id = `input-${i + 1}`;
    if (seen.has(entry.path)) out.push(refusal('duplicate-input', `${id}: listed twice`));
    seen.add(entry.path);

    let treatedAs: InputKind = entry.kind;
    switch (entry.kind) {
      case 'video':
        recordings += 1;
        if (entry.seconds > MAX_TAKE_SECONDS) out.push(refusal('take-too-long', `${id}: over 15 minutes`));
        if (!entry.narrated) out.push(refusal('not-narrated', `${id}: a video must be narrated by the person`));
        if (!entry.oneWindow) out.push(refusal('not-one-window', `${id}: a video must show one window`));
        break;
      case 'recorder-export':
        recordings += 1;
        if (entry.seconds > MAX_TAKE_SECONDS) out.push(refusal('take-too-long', `${id}: over 15 minutes`));
        // The capability rule: an export that does not mask at capture is raw video.
        if (!entry.masksAtCapture || !entry.hasFrames) treatedAs = 'video';
        if (!gate.sheet.recorderConsole) {
          out.push(
            refusal('recorder-console-unknown', `${id}: the sheet does not name who can view the recorder console`),
          );
        }
        break;
      case 'terminal-cast':
        if (entry.capturesInput) out.push(refusal('never-input', `${id}: a terminal cast must not capture input`));
        break;
      case 'document':
      case 'transcript':
      case 'typed-description':
        if (entry.author !== 'subject') {
          out.push(
            refusal('third-party-text', `${id}: text the person did not write goes by the request path, not a session`),
          );
        }
        break;
      default:
        break;
    }
    if (!gate.allowedInputs.has(entry.kind) || !gate.allowedInputs.has(treatedAs)) {
      out.push(
        refusal('input-not-allowed', `${id}: ${entry.kind} is not allowed by the sheet's level, spikes or consent`),
      );
    }
    inputs.push({ ...entry, id, treatedAs });
  });
  if (recordings > 1) out.push(refusal('more-than-one-recording', 'a take holds one recording'));

  if (out.length > 0) return { ok: false, refusals: out };
  return { ok: true, value: { manifest, inputs } };
}
