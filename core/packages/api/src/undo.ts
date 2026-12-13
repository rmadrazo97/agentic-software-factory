// V1 plan, item 7: undo. Takes back one change, or goes back to a version; git works the result out
// and no agent writes code. It is a request like any other: it has an accepted brief, whose text is
// the fixed one below, a step of the kind `undo` (`RUN_STEP_KINDS`), and a pull request that a person
// approves. This module holds the brief and what `undo` answers; the action itself is `UNDO_ACTION`
// (`actions.ts`), and what the brief carries is `BriefUndoSchema` (`steps.ts`).
import { z } from 'zod';
import type { ApiErrorCode } from './errors.js';
import { AppNameSchema, Sha256HexSchema, ShaSchema, TimestampSchema, WorkItemKeySchema } from './ids.js';
import { type BriefBody, type BriefUndo, BriefUndoSchema } from './steps.js';

/** The most rows of one list, and the longest title and path, in an `undo` answer. */
export const UNDO_LIMITS = { rows: 100, title: 300, path: 4096 } as const;

const short = (sha: string) => sha.slice(0, 12);
const utcMinute = (at: string) => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const STAYS =
  'Files the factory may not change (.github, .factory, CODEOWNERS and the like) stay as they are. This is about code only: data, uploaded files and sent messages stay.';

/**
 * The fixed brief of an undo. Every word is the service's, around a key, commit IDs, a date and a
 * count that were checked: no title, path or message of the change itself, which are its author's
 * words. The same undo always gives the same brief, so the same hash: before the step acts on `undo`,
 * `briefSha256(undoBrief(body.undo))` must be the accepted hash, or the person read other words.
 */
export function undoBrief(u: BriefUndo): BriefBody {
  const undo = BriefUndoSchema.parse(u);
  const on = `Worked out from the app as it was at commit ${short(undo.head)}; no agent writes code.`;
  if (undo.kind === 'take-back') {
    return {
      route: 'direct',
      title: `Take back ${undo.key}`,
      intent: `Take back the change of ${undo.key} (commit ${short(undo.commit)}) and keep the work merged after it. ${on} ${STAYS}`,
      acceptance: [
        `What ${undo.key} changed is as it was before that change, except in files the factory may not change`,
        'Work merged after that change is kept, also in the same files',
        'Nothing else changes',
      ],
      questions: [],
      undo,
    };
  }
  const at = utcMinute(undo.at);
  const gone = undo.changes === 1 ? 'the 1 change' : `the ${undo.changes} changes`;
  return {
    route: 'direct',
    title: `Go back to the version of ${at}`,
    intent: `Go back to the version of ${at} (commit ${short(undo.commit)}) and take out ${gone} merged after it. ${on} ${STAYS}`,
    acceptance: [
      `The files are as they were in the version of ${at} (commit ${short(undo.commit)}), except files the factory may not change`,
      'Nothing else changes',
    ],
    questions: [],
    undo,
  };
}

/**
 * What the request's issue says. The factory never edits an issue, and the same request gets a new brief
 * when the app moves on before it is accepted: so no head and no count here, which the brief has.
 */
export function undoIssueText(u: BriefUndo): string {
  const what =
    u.kind === 'take-back'
      ? `Take back the change of ${u.key} (commit ${short(u.commit)}) and keep the work merged after it.`
      : `Go back to the version of ${utcMinute(u.at)} (commit ${short(u.commit)}) and take out what was merged after it.`;
  return `${what} No agent writes code. ${STAYS} The plan that waits for an accept says which version of the app it was worked out on.`;
}

// ---- the `undo` action ----

/** `key`: take back that request's change. `app` and `to`: go back to that merge commit of the app. */
export const UndoInputSchema = z.union([
  z.object({ key: WorkItemKeySchema }).strict(),
  z.object({ app: AppNameSchema, to: ShaSchema }).strict(),
]);
export type UndoInput = z.infer<typeof UndoInputSchema>;

/** A list cut to `UNDO_LIMITS.rows`, with the number there is in all. */
const listOf = <T extends z.ZodType>(row: T) =>
  z
    .object({ total: z.number().int().nonnegative(), rows: z.array(row).max(UNDO_LIMITS.rows) })
    .strict()
    .refine((l) => l.rows.length === Math.min(l.total, UNDO_LIMITS.rows), {
      message: 'a list is cut only at its limit',
    });
const path = z.string().min(1).max(UNDO_LIMITS.path);
/** Files that stay as they are, each with the code of the rule that keeps it. */
const notUndone = listOf(z.object({ path, why: z.string().regex(/^[a-z0-9-]{1,64}$/) }).strict());

/**
 * What `undo` answers.
 * - `triaged`: the request was made and its fixed brief (`undoBrief`) waits for `accept`, which names
 *   `version` and `sha256`. `commits` are the changes that go away, newest first (`title` is its
 *   author's text: masked, data, to be made safe before it is shown); `database` those of `files`
 *   that look like a database change, because an undo never takes back data.
 * - `depends`: later work builds on the change in `paths`. Nothing was made; `goBackTo` is the version
 *   before the change, for a second call.
 * - `nothing`: the app is that way already, except `notUndone`. Nothing was made.
 */
export const UndoOutputSchema = z.discriminatedUnion('state', [
  z
    .object({
      state: z.literal('triaged'),
      key: WorkItemKeySchema,
      version: z.number().int().positive(),
      sha256: Sha256HexSchema,
      commits: listOf(
        z.object({ commit: ShaSchema, at: TimestampSchema, title: z.string().max(UNDO_LIMITS.title) }).strict(),
      ),
      files: listOf(z.object({ path, change: z.enum(['added', 'changed', 'removed']) }).strict()),
      notUndone,
      database: listOf(path),
    })
    .strict(),
  z.object({ state: z.literal('depends'), app: AppNameSchema, paths: listOf(path), goBackTo: ShaSchema }).strict(),
  z.object({ state: z.literal('nothing'), notUndone }).strict(),
]);
export type UndoOutput = z.infer<typeof UndoOutputSchema>;

/**
 * Refusal rules of `undo`, each with the `ApiError` code it is thrown with. An unknown key or app is
 * `not-found`.
 * - `not-merged`: the request has no merged change.
 * - `no-merge-commit`: it was merged before the factory recorded merge commits.
 * - `not-a-version`: `to` is no merge commit of the app's branch, or the change is its very first one.
 * - `undo-private`: the change fixed a private problem; taking it out again needs a normal request.
 * - `undo-unreadable`: git could not work the result out, or it could not be published as it is.
 */
export const UNDO_ERRORS = {
  'not-merged': 'conflict',
  'no-merge-commit': 'refused',
  'not-a-version': 'refused',
  'undo-private': 'refused',
  'undo-unreadable': 'refused',
} as const satisfies Record<string, ApiErrorCode>;
export type UndoErrorRule = keyof typeof UNDO_ERRORS;
