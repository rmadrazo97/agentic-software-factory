// The context browser (console `#app/<name>/context`, CLI `factory context`): an app's context files
// in three kinds, and one file's text. Two read-only optional actions (`OPTIONAL_ACTIONS.contextFiles`,
// `contextFile`), on the `cli` and `console` doors only: short memory (a step's report) must not reach
// an agent or a chat, so neither is an MCP tool, on the session door or on Slack.
// - `long`: the app's `AGENTS.md` and `context/**/*.md` outside `context/recent/`, at the head of its
//   protected branch; and with `scope: 'shared'` the control repo's root `AGENTS.md` and `context/**`.
// - `medium`: the app's `context/recent/<date>-<key>.md`, the owner's recent answers. Still listed
//   once its 30 days are over (it is in git); `expiresAt` says until when agents are handed it.
// - `short`: a build or fix step's stored report (`StepReportText`), while its text is kept. These two
//   actions are the one place a door shows one.
// Every text and snippet is masked by the service. A file the guards keep out (`leftOut`) is listed,
// never read. Draft (in an open pull request), agent-merged and the pull request number are not
// served: nothing cheap and real backs them yet.
import { z } from 'zod';
import type { ContextRefusal } from './context-paths.js';
import { AppNameSchema, ShaSchema, TimestampSchema, UuidSchema, WorkItemKeySchema } from './ids.js';
import { NOTE_LEFT_OUT_REASONS } from './notes.js';

/** The limits of the two answers. `reports`: short-memory rows read at most. */
export const CONTEXT_FILES_LIMITS = {
  files: 1500,
  reports: 200,
  /** Code points of a search. */
  q: 200,
  /** Code points of a snippet: one masked line around the match. */
  snippet: 160,
  /** Code points of a body. */
  body: 24_000,
  path: 4096,
} as const;

/** Every `ContextRefusal`, as data (`contextRefusal`'s answers). */
export const CONTEXT_REFUSALS = [
  'unsafe-path',
  'hidden-code-point',
  'not-context',
  'not-markdown',
  'denied',
  'forbidden',
  'folded-denied',
] as const satisfies readonly ContextRefusal[];
// Both ways: a new refusal must be listed here.
type _AllRefusals = ContextRefusal extends (typeof CONTEXT_REFUSALS)[number] ? true : never;
const _allRefusals: _AllRefusals = true;
void _allRefusals;

export const CONTEXT_FILE_KINDS = ['short', 'medium', 'long'] as const;
export type ContextFileKind = (typeof CONTEXT_FILE_KINDS)[number];
export const CONTEXT_FILE_SCOPES = ['app', 'shared'] as const;
export type ContextFileScope = (typeof CONTEXT_FILE_SCOPES)[number];

const codePoints = (min: number, max: number) =>
  z.string().refine((s) => {
    const n = [...s].length;
    return n >= min && n <= max;
  }, `between ${min} and ${max} characters`);

const PathSchema = z.string().min(1).max(CONTEXT_FILES_LIMITS.path);

export const ContextFilesInputSchema = z
  .object({
    app: AppNameSchema,
    /** Case-insensitive, on the path and on the masked text; only matches are returned. */
    q: codePoints(1, CONTEXT_FILES_LIMITS.q).optional(),
  })
  .strict();
export type ContextFilesInput = z.infer<typeof ContextFilesInputSchema>;

/**
 * One listed file.
 * - `path`: long and medium, repo-relative with the app's root in it (`apps/web/AGENTS.md`), or from
 *   the control repo's root for `shared`. Short: `<KEY>/<kind>-<seq>.md`, a display name (`<KEY> (run <8 hex>)/…` for an older
 *   run of the same key).
 * - `step`, `key`: short only (`key` also on medium, from the file's name).
 * - `modifiedAt`: the newest first-parent commit that names the file (short: when the report was
 *   kept); null when none was found within the log's cap. `addedAt`: the commit that added it.
 * - `bytes`: the file's size in git (short: the stored text's length).
 * - `staleAfter`, `overdue`: long only, from the file's frontmatter; `staleAfter` null: unreadable
 *   (then `overdue` is true). Absent with no `stale_after`.
 * - `expiresAt`: short, when the text is deleted; medium, until when agents are handed the file.
 * - `leftOut`: why the file is listed but never read.
 * - `match`, `snippet`: only with `q`; `snippet` is one masked line, for a match in the text.
 */
export const ContextFileRowSchema = z
  .object({
    kind: z.enum(CONTEXT_FILE_KINDS),
    scope: z.enum(CONTEXT_FILE_SCOPES),
    path: PathSchema,
    step: UuidSchema.optional(),
    key: WorkItemKeySchema.optional(),
    modifiedAt: TimestampSchema.nullable(),
    addedAt: TimestampSchema.optional(),
    bytes: z.number().int().nonnegative(),
    staleAfter: TimestampSchema.nullable().optional(),
    overdue: z.boolean().optional(),
    expiresAt: TimestampSchema.optional(),
    leftOut: z.enum([...NOTE_LEFT_OUT_REASONS, ...CONTEXT_REFUSALS]).optional(),
    match: z.enum(['name', 'text']).optional(),
    snippet: z.string().max(CONTEXT_FILES_LIMITS.snippet).optional(),
  })
  .strict()
  .refine((r) => (r.kind === 'short') === (r.step !== undefined), { message: 'a step is short memory only' })
  .refine((r) => r.kind !== 'short' || r.scope === 'app', { message: 'short memory is the app’s' })
  .refine((r) => r.kind === 'long' || (r.staleAfter === undefined && r.overdue === undefined), {
    message: 'review dates are long memory only',
  })
  .refine((r) => r.snippet === undefined || r.match === 'text', { message: 'a snippet is a text match' });
export type ContextFileRow = z.infer<typeof ContextFileRowSchema>;

/**
 * `commits`: the commit each repo was read at; null when it could not be read (no rows from it, the
 * rest still answers). When the app's repo is the control repo at its root, its files are listed
 * once, as `app`, and `shared` is the same commit as `app`. `truncated`: a list cap was hit, or a
 * date was left null.
 */
export const ContextFilesOutputSchema = z
  .object({
    app: AppNameSchema,
    commits: z.object({ app: ShaSchema.nullable(), shared: ShaSchema.nullable() }).strict(),
    files: z.array(ContextFileRowSchema).max(CONTEXT_FILES_LIMITS.files),
    truncated: z.boolean(),
  })
  .strict();
export type ContextFilesOutput = z.infer<typeof ContextFilesOutputSchema>;

/** A git file by its listed `path`, or a short-memory report by its `step`. */
export const ContextFileInputSchema = z.union([
  z.object({ app: AppNameSchema, scope: z.enum(CONTEXT_FILE_SCOPES), path: PathSchema }).strict(),
  z.object({ app: AppNameSchema, step: UuidSchema }).strict(),
]);
export type ContextFileInput = z.infer<typeof ContextFileInputSchema>;

/**
 * One file's masked text. `commit` and `behind` (commits on the protected branch since the file's
 * `source`, or since it last changed): git files only. A path that is not a listed, readable row, a
 * step of another app and an expired report all answer `not-found`, the same as an absent one.
 * Short memory's `body` is rendered by the service from the stored report (outcome, cause, summary,
 * the test commands): no other field.
 */
export const ContextFileOutputSchema = z
  .object({
    kind: z.enum(CONTEXT_FILE_KINDS),
    scope: z.enum(CONTEXT_FILE_SCOPES),
    path: PathSchema,
    commit: ShaSchema.optional(),
    body: codePoints(0, CONTEXT_FILES_LIMITS.body),
    behind: z.number().int().nonnegative().optional(),
    staleAfter: TimestampSchema.nullable().optional(),
    overdue: z.boolean().optional(),
    expiresAt: TimestampSchema.optional(),
    modifiedAt: TimestampSchema.nullable(),
  })
  .strict()
  .refine((r) => (r.kind === 'short') === (r.commit === undefined), { message: 'a git file names its commit' });
export type ContextFileOutput = z.infer<typeof ContextFileOutputSchema>;
