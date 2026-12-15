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
  type NotesOffReason,
  type NotesReadSchema,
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
  given: z.infer<typeof NotesReadSchema>;
}

/** No notes for the step, and why: never a path or a word of a note. */
export interface NotesOff {
  off: NotesOffReason;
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
  const r = await notesOrWhyNot(ctx, item, redact, deadlineMs);
  return 'off' in r ? null : r;
}

/** The same, or why there are none, for the run log and `status`. Never throws. */
export async function notesOrWhyNot(
  ctx: Ctx,
  item: Pick<WorkItem, 'key' | 'app' | 'trackerId'>,
  redact: RedactText | null,
  deadlineMs: number = NOTES_DEADLINE_MS,
): Promise<TriageNotes | NotesOff> {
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
    return { off: 'unreadable' };
  } finally {
    clearTimeout(timer);
  }
}

async function pickNotes(
  ctx: Ctx,
  item: Pick<WorkItem, 'key' | 'app' | 'trackerId'>,
  redact: RedactText | null,
): Promise<TriageNotes | NotesOff> {
  const config = ctx.factory.current();
  const app = config && Object.hasOwn(config.apps, item.app) ? config.apps[item.app] : undefined;
  if (!config || !app) return { off: 'unreadable' };
  const repo: Repo = app.repo;
  if (!(await part('visibility', () => mayGive(ctx, item, repo)))) {
    ctx.log.info('intake.triage.notes-withheld', { key: item.key });
    return { off: 'withheld' };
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
    let usedRecent = 0;
    // The notes that stay true, in order, each as it may be handed over: picked once all are known.
    const whole: { path: string; text: string }[] = [];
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
      if (!f.recent) {
        whole.push(f.content);
        continue;
      }
      const fits = (framed: string): boolean => {
        if (framed.length > RECENT_MAX) skip('too-large');
        else if (usedRecent + framed.length > RECENT_MAX || given.recent.length >= RECENT_MAX_FILES) skip('no-room');
        else return true;
        return false;
      };
      let framed = frameOf(true, f.content);
      if (!fits(framed)) continue;
      if (redact !== null) {
        const content = await redacted(f.content, redact, ctx.mask);
        if ('leftOut' in content) {
          skip(content.leftOut);
          continue;
        }
        framed = frameOf(true, content);
        if (!fits(framed)) continue;
      }
      given.recent.push(framed);
      usedRecent += framed.length;
    }
    const picked = await redactedPick(pickWhole(whole), whole, redact, ctx.mask, skip);
    given.notes = picked.text;
    for (let n = 0; n < picked.noRoom; n++) skip('no-room');
    const all = [...given.notes, ...given.recent];
    const text = all.length === 0 ? '' : `${all.join('')}${NOTES_END}`;
    return {
      text,
      given: {
        commit,
        given: picked.whole,
        recent: given.recent.length,
        ...(picked.summarised > 0 ? { summarised: picked.summarised } : {}),
        characters: text.length,
        ...(Object.keys(leftOut).length > 0 ? { leftOut } : {}),
      },
    };
  });
}

/** A summary's title and first sentence, at most *(ours)*: a summary is a pointer, not the note. */
const SUMMARY_TITLE_MAX = 120;
const SUMMARY_SENTENCE_MAX = 300;
/** The line under a summary's frame line, so the step knows it holds only part of the note. */
export const SUMMARY_LINE = '(Left out for room: only its title and first sentence.)';

/**
 * Appendix B: while the notes fit `NOTES_MAX`, all of them, whole, in their order. When they do not,
 * whole notes are left out from the end of the order and each gives its title and first sentence
 * instead; a note too large on its own gives only those, wherever it is. A note is never cut in the
 * middle. Summaries that still do not fit are left out from the end and counted as `no-room`.
 */
export interface Picked {
  /** Framed, in order: whole notes and summaries. */
  text: string[];
  /** Per note of the input: how it goes in, or that it does not. */
  as: ('whole' | 'summary' | 'none')[];
  whole: number;
  summarised: number;
  noRoom: number;
}

export function pickWhole(notes: readonly { path: string; text: string }[]): Picked {
  const as: Picked['as'] = [];
  const text: string[] = [];
  let used = 0;
  for (const c of notes) {
    const full = frameOf(false, c);
    const short = summaryOf(c);
    const framed = used + full.length <= NOTES_MAX ? full : used + short.length <= NOTES_MAX ? short : null;
    if (framed === null) {
      as.push('none');
      continue;
    }
    as.push(framed === full ? 'whole' : 'summary');
    text.push(framed);
    used += framed.length;
  }
  return { text, as, ...countsOf(as) };
}

function countsOf(as: Picked['as']): Pick<Picked, 'whole' | 'summarised' | 'noRoom'> {
  const n = (k: Picked['as'][number]) => as.filter((a) => a === k).length;
  return { whole: n('whole'), summarised: n('summary'), noRoom: n('none') };
}

/**
 * `pickWhole` with the redactor: the same walk, and only what could go in is sent to it, a summary as
 * its own short text, so a long note left out costs no call. A text the redactor makes longer than
 * what is left gives its summary instead, or nothing.
 */
async function redactedPick(
  plan: Picked,
  notes: readonly { path: string; text: string }[],
  redact: RedactText | null,
  mask: Ctx['mask'],
  skip: (why: NoteLeftOutReason) => void,
): Promise<Picked> {
  if (redact === null) return plan;
  const as: Picked['as'] = [];
  const text: string[] = [];
  let used = 0;
  const fits = (framed: string): boolean => used + framed.length <= NOTES_MAX;
  for (const note of notes) {
    let framed: string | null = null;
    let kind: 'whole' | 'summary' = 'whole';
    if (fits(frameOf(false, note))) {
      const c = await redacted(note, redact, mask);
      if ('leftOut' in c) {
        skip(c.leftOut);
        continue;
      }
      if (fits(frameOf(false, c))) framed = frameOf(false, c);
      // Made longer: the summary of the redacted text, with no second call.
      else if (fits(summaryOf(c))) {
        framed = summaryOf(c);
        kind = 'summary';
      } else {
        as.push('none');
        continue;
      }
    }
    if (framed === null && fits(summaryOf(note))) {
      const c = await redacted({ path: note.path, text: summaryTextOf(note) }, redact, mask);
      if ('leftOut' in c) {
        skip(c.leftOut);
        continue;
      }
      if (fits(frameOf(false, c))) {
        framed = frameOf(false, c);
        kind = 'summary';
      }
    }
    if (framed === null) {
      as.push('none');
      continue;
    }
    as.push(kind);
    text.push(framed);
    used += framed.length;
  }
  return { text, as, ...countsOf(as) };
}

/** One note as its frame line, `SUMMARY_LINE`, its title and its first sentence: from its masked, checked text. */
function summaryOf(c: { path: string; text: string }): string {
  const clean = cleanNote(c.path, summaryTextOf(c));
  return 'leftOut' in clean ? frameOf(false, { path: c.path, text: SUMMARY_LINE }) : frameOf(false, clean);
}

/** `SUMMARY_LINE`, the note's title and its first sentence, one to a line. */
function summaryTextOf(c: { path: string; text: string }): string {
  const lines = c.text
    .replace(/\r\n?/gu, '\n')
    .replace(/^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/u, '')
    .split('\n');
  let title = '';
  const prose: string[] = [];
  for (const [i, raw] of lines.entries()) {
    const l = raw.trim();
    if (l === '') {
      if (prose.length > 0) break;
      continue;
    }
    // A setext underline: the line above it was the heading.
    if (/^(?:=+|-+)$/u.test(l) && prose.length === 1 && lines[i - 1]?.trim() === prose[0]) {
      if (title === '') title = prose[0] as string;
      prose.length = 0;
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/u.exec(l);
    if (heading) {
      if (prose.length > 0) break;
      if (title === '') title = (heading[1] as string).replace(/\s+#+$/u, '').trim();
      continue;
    }
    prose.push(l.replace(/^(?:[-*+]|\d{1,3}[.)])\s+/u, ''));
  }
  const paragraph = prose.join(' ');
  const sentence = firstSentence(paragraph);
  const body = [cap(title, SUMMARY_TITLE_MAX), cap(sentence, SUMMARY_SENTENCE_MAX)].filter((t) => t !== '');
  return [SUMMARY_LINE, ...body].join('\n');
}

/** Up to the first `.`, `!` or `?` before a space or the end; not the dots of "e.g." or "i.e.". */
function firstSentence(paragraph: string): string {
  for (const m of paragraph.matchAll(/[.!?](?=\s|$)/gu)) {
    const upTo = paragraph.slice(0, (m.index as number) + 1);
    if (!/\b(?:e\.g|i\.e)\.$/iu.test(upTo)) return upTo;
  }
  return paragraph;
}

/** `text` within `max` characters, cut at a space where there is one. */
function cap(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  const cut = chars.slice(0, max - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${space > max / 2 ? cut.slice(0, space) : cut}…`;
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
