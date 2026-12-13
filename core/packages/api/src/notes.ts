// What the factory says about the notes it handed to a planning step, and about the ones it keeps:
// a commit and counts, never a path or a word of a note.
import { z } from 'zod';
import { ShaSchema } from './ids.js';

/**
 * Why a note was not handed over: hidden characters in it, a link and not a file, a file too large on
 * its own, not UTF-8 text, no room left for it, a recent note past its days, a path the app's
 * `dataBoundaries.deny` covers, or anything else (`other`: a name that is not a note's, a recent note
 * dated after today). Readers parse this strictly, so a new cause is counted as `other`, not added here.
 */
export const NOTE_LEFT_OUT_REASONS = [
  'hidden-text',
  'link',
  'too-large',
  'not-text',
  'no-room',
  'expired',
  'denied',
  'other',
] as const;
export type NoteLeftOutReason = (typeof NOTE_LEFT_OUT_REASONS)[number];

/** How many notes were left out, per reason: only the reasons that happened, and never empty. */
export const NotesLeftOutSchema = z
  .partialRecord(z.enum(NOTE_LEFT_OUT_REASONS), z.number().int().positive())
  .refine((r) => Object.keys(r).length > 0, { message: 'absent when nothing was left out' });
export type NotesLeftOut = z.infer<typeof NotesLeftOutSchema>;

const count = z.number().int().nonnegative();

/**
 * `LOG_EVENTS['notes.given']`: notes were read for a planning step at `commit` of the app's protected
 * branch. `given`: the notes that stay true; `recent`: the recent ones beside them; `characters`: both
 * together, as handed over.
 */
export const NotesGivenSchema = z
  .object({
    commit: ShaSchema,
    given: count,
    recent: count,
    characters: count,
    leftOut: NotesLeftOutSchema.optional(),
  })
  .strict();

/** The same on one item's `status`: `notes` is the event's `given`. */
export const NotesKnewSchema = z
  .object({ commit: ShaSchema, notes: count, recent: count, leftOut: NotesLeftOutSchema.optional() })
  .strict();
export type NotesKnew = z.infer<typeof NotesKnewSchema>;

/** `LOG_EVENTS['publish.notes_put_back']`: how many files a step wrote or deleted that only the service may. */
export const NotesPutBackSchema = z.object({ paths: z.number().int().positive() }).strict();

/** The same in words, as the next step of the run is told it. */
export function notesPutBackFact(paths: number): string {
  const what = paths === 1 ? '1 change' : `${paths} changes`;
  return `${what} to the factory's own notes (answers in context/decisions, and context/recent) taken back: a step may not write them.`;
}

/** The same for a person: `status`, the pull request and the run's end. */
export function notesPutBackLine(paths: number): string {
  return `${notesPutBackFact(paths)} To correct one, change it yourself in a pull request.`;
}

/**
 * What became of the sentences the owner asked to remember: the change that carries them is still
 * open, it is merged and they are kept, or it ended and they are not.
 */
export const REMEMBER_STATES = ['when-merged', 'remembered', 'not-merged'] as const;
export type RememberState = (typeof REMEMBER_STATES)[number];
export const RemembersSchema = z
  .object({ count: z.number().int().positive(), state: z.enum(REMEMBER_STATES) })
  .strict();
export type Remembers = z.infer<typeof RemembersSchema>;
