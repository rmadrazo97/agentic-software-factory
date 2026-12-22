// What the factory says about the notes it handed to a planning step, and about the ones it keeps:
// a commit and counts, never a path or a word of a note.
import { z } from 'zod';
import { AppNameSchema, ShaSchema } from './ids.js';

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
 * Why a planning step got no notes at all, though it could have: the item's issue is in a public
 * repository and the app's is private (`withheld`), the pinned pack has no place for them (`no-place`),
 * or they could not be read in time (`unreadable`: the forge, git, the redactor, the time).
 */
export const NOTES_OFF_REASONS = ['withheld', 'no-place', 'unreadable'] as const;
export type NotesOffReason = (typeof NOTES_OFF_REASONS)[number];

/**
 * Why a planning step got nothing of one linked app: its notes are private and could reach a public
 * place through this item (`withheld`), or they could not be read in time (`unreadable`).
 */
export const LINKED_NOTES_OFF_REASONS = ['withheld', 'unreadable'] as const;

/**
 * What a planning step got of one linked app (`apps.<app>.related`, either side): read at `commit` of
 * that app's protected branch, `given` notes whole and `summarised` ones as a title and first sentence
 * (its `AGENTS.md` counts as one), `characters` of them as handed over; or `off`: why it got none.
 */
export const NotesRelatedSchema = z.union([
  z
    .object({
      app: AppNameSchema,
      commit: ShaSchema,
      given: count,
      summarised: z.number().int().positive().optional(),
      characters: count,
    })
    .strict(),
  z.object({ app: AppNameSchema, off: z.enum(LINKED_NOTES_OFF_REASONS) }).strict(),
]);
export type NotesRelated = z.infer<typeof NotesRelatedSchema>;

/** Notes were read for a planning step at `commit`: see `NotesGivenSchema`. */
export const NotesReadSchema = z
  .object({
    commit: ShaSchema,
    given: count,
    recent: count,
    /** Notes left out for room that gave their title and first sentence instead. Absent: none. */
    summarised: z.number().int().positive().optional(),
    characters: count,
    leftOut: NotesLeftOutSchema.optional(),
    /** The linked apps, by name: what each gave, after the app's own notes. Absent: no linked app. */
    related: z.array(NotesRelatedSchema).min(1).optional(),
  })
  .strict();

/**
 * `LOG_EVENTS['notes.given']`: what a planning step got of the app's notes. Either notes were read at
 * `commit` of the app's protected branch (`given`: the notes that stay true, whole; `recent`: the recent
 * ones beside them; `summarised`: notes left out for room, as a title and first sentence; `characters`:
 * all of it together, as handed over, linked apps' notes too; `related`: those, per linked app), or
 * `off`: why it got none.
 */
export const NotesGivenSchema = z.union([NotesReadSchema, z.object({ off: z.enum(NOTES_OFF_REASONS) }).strict()]);
export type NotesGiven = z.infer<typeof NotesGivenSchema>;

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
 * open, it is merged and they are kept, or it ended and they are not. `waiting` (context pull
 * request split, docs/context/context-pr-split.md 3.8): the change is merged and its notes wait in
 * their own pull request, opened after it.
 */
export const REMEMBER_STATES = ['when-merged', 'remembered', 'not-merged', 'waiting'] as const;
export type RememberState = (typeof REMEMBER_STATES)[number];
export const RemembersSchema = z
  .object({ count: z.number().int().positive(), state: z.enum(REMEMBER_STATES) })
  .strict();
export type Remembers = z.infer<typeof RemembersSchema>;
