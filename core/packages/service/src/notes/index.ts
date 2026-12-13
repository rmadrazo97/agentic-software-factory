// The app's notes for a planning step: its reviewed rules and decisions (`context/`), and as hints
// what the owner answered lately (`context/recent/`), from the app's own repository at the head of its
// protected branch. They are data for one step's input: never stored, never logged (the run log gets
// a commit and counts).
//
// Two rules stand above the rest:
// - A private note never reaches a place its readers may not see. The plan's questions and title go to
//   the item's issue, so a private app's notes are read only when that issue's repository is private
//   too. Visibility is asked every time and an unreadable answer gives no notes.
// - A plan never waits for its notes. Whatever fails here (the forge, git, the redactor, time) gives no
//   notes and one warning, and the planning step goes on without them.
import {
  contextRefusal,
  isRecentNotePath,
  type NoteLeftOutReason,
  type NotesGivenSchema,
  parseRecentNotePath,
  type Repo,
  TEXT_TTL_DAYS,
  type WorkItem,
} from '@asf/api';
import type { z } from 'zod';
import type { ServiceContext } from '../context.js';
import { appTrackerRefs } from '../items/app-trackers.js';
import { appRootOf, contextReviewScopeOf, denyFor, outsideAppPaths } from '../mounts.js';
import { NOTES_END, noteLine, recentLine } from './frame.js';
import { cleanNote, NOTES_MAX, type NoteFile, RECENT_MAX, RECENT_MAX_FILES, readNotes } from './read.js';

export { neutraliseNoteFrames } from './frame.js';

/** Days a recent note is handed out, counted from the date in its name: as long as the answers themselves are kept. */
export const RECENT_NOTE_DAYS = TEXT_TTL_DAYS;
/** How long the notes may take before the step goes on without them *(ours)*: the intake does one thing at a time. */
export const NOTES_DEADLINE_MS = 60_000;
/** Commits whose notes are kept in memory, the one unused longest going first *(ours)*. */
export const NOTES_CACHE_MAX = 16;

const DAY_MS = 86_400_000;

/** The notes as they go into the step's input, and what the run log says of them. */
export interface TriageNotes {
  /** Framed notes; empty when the app has none that may be handed over. */
  text: string;
  given: z.infer<typeof NotesGivenSchema>;
}

/** Redacts one text; null when it cannot. */
export type RedactText = (text: string) => Promise<string | null>;

type Ctx = Pick<ServiceContext, 'forge' | 'factory' | 'store' | 'tracker' | 'config' | 'clock' | 'mask' | 'log'>;

/** Which part failed: the only thing a warning says. */
class NotesFailed extends Error {
  constructor(readonly why: 'visibility' | 'commit' | 'read' | 'redactor' | 'time') {
    super(`notes: ${why}`);
  }
}

async function part<T>(why: NotesFailed['why'], work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw e instanceof NotesFailed ? e : new NotesFailed(why);
  }
}

/**
 * The notes of `item`'s app for its planning step, or null: none may be given, or something failed.
 * Never throws. `redact`: the deployment's redactor, when it has one; a text it cannot redact means
 * no notes at all.
 */
export async function notesForTriage(
  ctx: Ctx,
  item: Pick<WorkItem, 'key' | 'app' | 'trackerId'>,
  redact: RedactText | null,
  deadlineMs: number = NOTES_DEADLINE_MS,
): Promise<TriageNotes | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new NotesFailed('time')), deadlineMs);
    });
    return await Promise.race([pickNotes(ctx, item, redact), late]);
  } catch (e) {
    // Never the error's own text: git and the forge name paths and repositories in it.
    ctx.log.warn('intake.triage.notes-unavailable', {
      key: item.key,
      why: e instanceof NotesFailed ? e.why : 'read',
    });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function pickNotes(
  ctx: Ctx,
  item: Pick<WorkItem, 'key' | 'app' | 'trackerId'>,
  redact: RedactText | null,
): Promise<TriageNotes | null> {
  const config = ctx.factory.current();
  const app = config && Object.hasOwn(config.apps, item.app) ? config.apps[item.app] : undefined;
  if (!config || !app) return null;
  const repo: Repo = app.repo;
  if (!(await part('visibility', () => mayGive(ctx, item, repo)))) {
    ctx.log.info('intake.triage.notes-withheld', { key: item.key });
    return null;
  }
  const { commit, gitDir } = await part('commit', async () => {
    const { sha } = await ctx.forge.defaultBranch(repo);
    return { commit: sha, gitDir: (await ctx.forge.mirrorCommit(repo, sha)).gitDir };
  });
  return part('read', async () => {
    const root = appRootOf(config, item.app);
    const files = await cachedNotes(ctx, { repo, commit, gitDir, root });
    // From here on, nothing is cached: the deny list, the app roots and the day change on their own.
    const deny = denyFor(config, repo);
    const scope = contextReviewScopeOf(config, repo);
    const notOurs = new Set(
      outsideAppPaths(
        config,
        repo,
        [item.app],
        files.map((f) => f.path),
      ),
    );
    const today = dayOf(ctx.clock.now());
    const oldest = dayOf(new Date(ctx.clock.now().getTime() - RECENT_NOTE_DAYS * DAY_MS));
    const leftOut: Partial<Record<NoteLeftOutReason, number>> = {};
    const skip = (why: NoteLeftOutReason): void => {
      leftOut[why] = (leftOut[why] ?? 0) + 1;
    };
    const given = { notes: [] as string[], recent: [] as string[] };
    const used = { notes: 0, recent: 0 };
    for (const f of files) {
      if (notOurs.has(f.path)) continue;
      const refused = refusalOf(f, { deny, scope, root, today, oldest });
      if (refused !== null) {
        skip(refused);
        continue;
      }
      if ('leftOut' in f.content) {
        skip(f.content.leftOut);
        continue;
      }
      if (f.content.text === '') continue; // blank: nothing to hand over
      const kind = f.recent ? 'recent' : 'notes';
      const max = f.recent ? RECENT_MAX : NOTES_MAX;
      const fits = (framed: string): boolean => {
        if (framed.length > max) skip('too-large');
        else if (used[kind] + framed.length > max || (f.recent && given.recent.length >= RECENT_MAX_FILES)) {
          skip('no-room');
        } else return true;
        return false;
      };
      let framed = frameOf(f.recent, f.content);
      if (!fits(framed)) continue;
      if (redact !== null) {
        const content = await redacted(f.content, redact, ctx.mask);
        if ('leftOut' in content) {
          skip(content.leftOut);
          continue;
        }
        framed = frameOf(f.recent, content);
        if (!fits(framed)) continue;
      }
      given[kind].push(framed);
      used[kind] += framed.length;
    }
    const all = [...given.notes, ...given.recent];
    const text = all.length === 0 ? '' : `${all.join('')}${NOTES_END}`;
    return {
      text,
      given: {
        commit,
        given: given.notes.length,
        recent: given.recent.length,
        characters: text.length,
        ...(Object.keys(leftOut).length > 0 ? { leftOut } : {}),
      },
    };
  });
}

const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

function frameOf(recent: boolean, c: { path: string; text: string }): string {
  return `${(recent ? recentLine : noteLine)(c.path)}\n${c.text}\n`;
}

/** Why a file's path or date keeps it out now, or null. */
function refusalOf(
  f: NoteFile,
  i: { deny: readonly string[]; scope: readonly string[]; root: string; today: string; oldest: string },
): NoteLeftOutReason | null {
  switch (contextRefusal(f.path, i.deny, i.scope)) {
    case null:
      break;
    case 'denied':
    case 'folded-denied':
    case 'forbidden':
      return 'denied';
    case 'hidden-code-point':
      return 'hidden-text';
    default:
      // Such as a folder that is never context (`agents/`, `fixtures/`, `.x/`), in the app's root too:
      // counted, so an app that loses its notes this way does not read as one that has none.
      return 'other';
  }
  if (!f.recent) return null;
  // Only a name the service itself gives: `<root>/context/recent/<date>-<key>.md`, exactly.
  const date = parseRecentNotePath(f.path, i.root)?.date;
  if (date === undefined || date > i.today) return 'other';
  return date < i.oldest ? 'expired' : null;
}

/** The note after the redactor and the mask again, its path too: a file's name can name a person. */
async function redacted(
  c: { path: string; text: string },
  redact: RedactText,
  mask: Ctx['mask'],
): Promise<NoteFile['content']> {
  const out = await part('redactor', () => redact(`${c.path}\n${c.text}`));
  const nl = out?.indexOf('\n') ?? -1;
  if (out === null || nl < 0) throw new NotesFailed('redactor');
  return cleanNote(mask(out.slice(0, nl)), mask(out.slice(nl + 1)));
}

/**
 * Whether a private note could reach a public place through this item. The app's repository is public:
 * its notes are too. Private: only when the item's issue is in a private repository, or it has no issue.
 * Anything the forge does not say plainly is a refusal, and a failure throws.
 * Each repository asked costs one request of the forge's allowance: `installation` reads the app's
 * installation too, and only its repository read is conditional.
 */
async function mayGive(ctx: Ctx, item: Pick<WorkItem, 'key' | 'trackerId'>, app: Repo): Promise<boolean> {
  const isPrivate = async (r: Repo): Promise<boolean> => {
    const answer: unknown = (await ctx.forge.installation(r)).private;
    if (typeof answer !== 'boolean') throw new NotesFailed('visibility');
    return answer;
  };
  if (!(await isPrivate(app))) return true;
  if (item.trackerId === undefined || item.trackerId === null) return true;
  // Not `trackerKeyOf`, which answers the item's own key when the store fails: here that is a guess.
  const key = (await ctx.store.itemRef(item.key))?.trackerKey ?? item.key;
  const prefix = key.slice(0, Math.max(0, key.lastIndexOf('-')));
  const base = ctx.config.deploy?.tracker?.repo;
  const own = appTrackerRefs(ctx.factory.current(), ctx.tracker.keyPrefix, base).find((r) => r.keyPrefix === prefix);
  const issues = own?.repo ?? (prefix === ctx.tracker.keyPrefix ? base : undefined);
  if (issues === undefined) throw new NotesFailed('visibility');
  return isPrivate(issues);
}

// ---- the cache: one commit's notes never change; what may be handed over does ----

const caches = new WeakMap<object, Map<string, NoteFile[]>>();

async function cachedNotes(
  ctx: Ctx,
  i: { repo: Repo; commit: string; gitDir: string; root: string },
): Promise<NoteFile[]> {
  let cache = caches.get(ctx.store);
  if (cache === undefined) {
    cache = new Map();
    caches.set(ctx.store, cache);
  }
  const key = `${i.repo.owner}/${i.repo.name}`.toLowerCase().concat('\n', i.commit, '\n', i.root);
  const hit = cache.get(key);
  // A failed read throws and is not kept, so the next planning step asks again.
  const files =
    hit ?? (await readNotes({ ...i, mask: ctx.mask, isRecent: (path) => isRecentNotePath(path, [i.root]) }));
  cache.delete(key);
  cache.set(key, files);
  for (const old of cache.keys()) {
    if (cache.size <= NOTES_CACHE_MAX) break;
    cache.delete(old);
  }
  return files;
}
