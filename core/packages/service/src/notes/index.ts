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
//
// An app may have linked apps (`apps.<app>.related`, on either side). Its planning step then also gets
// their notes that stay true, and each one's `AGENTS.md` title and first sentence, after its own and in
// the same room: its own come first, and a linked app's are the first to be summarised or left out.
// They are read the same way as the app's own, and a linked app that cannot be read is skipped alone.
import {
  contextRefusal,
  isRecentNotePath,
  type NoteLeftOutReason,
  type NotesOffReason,
  type NotesReadSchema,
  type NotesRelated,
  parseRecentNotePath,
  type Repo,
  relatedApps,
  TEXT_TTL_DAYS,
  type WorkItem,
} from '@asf/api';
import type { z } from 'zod';
import type { ServiceContext } from '../context.js';
import { appTrackerRefs } from '../items/app-trackers.js';
import { appRootOf, contextReviewScopeOf, denyFor, outsideAppPaths } from '../mounts.js';
import { NOTES_END, noteLine, recentLine } from './frame.js';
import {
  cleanNote,
  NOTES_MAX,
  type NoteFile,
  RECENT_MAX,
  RECENT_MAX_FILES,
  readAgentsFile,
  readNotes,
} from './read.js';

export { neutraliseNoteFrames } from './frame.js';

/** Days a recent note is handed out, counted from the date in its name: as long as the answers themselves are kept. */
export const RECENT_NOTE_DAYS = TEXT_TTL_DAYS;
/** How long the notes may take before the step goes on without them *(ours)*: the intake does one thing at a time. */
export const NOTES_DEADLINE_MS = 60_000;
/** Commits whose notes are kept in memory, the one unused longest going first *(ours)*. */
export const NOTES_CACHE_MAX = 16;
/**
 * How long the linked apps' notes may take, all together, at most *(ours)*: and never more than half
 * the time left, so a slow linked app costs only its own notes and never the app's.
 */
export const LINKED_NOTES_DEADLINE_MS = 20_000;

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

export type NotesCtx = Pick<
  ServiceContext,
  'forge' | 'factory' | 'store' | 'tracker' | 'config' | 'clock' | 'mask' | 'log'
>;
type Ctx = NotesCtx;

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
    const until = Date.now() + deadlineMs;
    return await Promise.race([pickNotes(ctx, item, redact, until), late]);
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
  until: number,
): Promise<TriageNotes | NotesOff> {
  const config = ctx.factory.current();
  const app = config && Object.hasOwn(config.apps, item.app) ? config.apps[item.app] : undefined;
  if (!config || !app) return { off: 'unreadable' };
  const repo: Repo = app.repo;
  // Each repository's visibility is asked once for this step, its linked apps' too.
  const known: Known = new Map();
  if (!(await part('visibility', () => mayGive(ctx, item, repo, known)))) {
    ctx.log.info('intake.triage.notes-withheld', { key: item.key });
    return { off: 'withheld' };
  }
  const { commit, gitDir } = await part('commit', async () => {
    const { sha } = await ctx.forge.defaultBranch(repo);
    return { commit: sha, gitDir: (await ctx.forge.mirrorCommit(repo, sha)).gitDir };
  });
  const own = await part('read', async () => {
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
    return { picked, recent: given.recent, leftOut, root };
  });
  const linked = await linkedNotes(ctx, item, { repo, root: own.root }, redact, own.picked.used, until, known);
  // All of the app's own first, its recent answers too; then the linked apps'.
  const all = [...own.picked.text, ...own.recent, ...linked.text];
  const text = all.length === 0 ? '' : `${all.join('')}${NOTES_END}`;
  return {
    text,
    given: {
      commit,
      given: own.picked.whole,
      recent: own.recent.length,
      ...(own.picked.summarised > 0 ? { summarised: own.picked.summarised } : {}),
      characters: text.length,
      ...(Object.keys(own.leftOut).length > 0 ? { leftOut: own.leftOut } : {}),
      ...(linked.related.length > 0 ? { related: linked.related } : {}),
    },
  };
}

// ---- linked apps ----

/** A linked app's notes as read, before the room is shared out; or why it gives none. */
type LinkedRead = { app: string; commit: string; notes: { path: string; text: string }[] } | NotesRelated;

/**
 * The notes of `item`'s linked apps, framed, in the room `used` leaves: app by app in name order, each
 * after all of the app's own. Never throws: a linked app that fails, or is not done by the deadline,
 * gives nothing and one warning, and the others and the app's own notes go on without it.
 */
async function linkedNotes(
  ctx: Ctx,
  item: Pick<WorkItem, 'key' | 'app' | 'trackerId'>,
  own: { repo: Repo; root: string },
  redact: RedactText | null,
  used: number,
  until: number,
  known: Known,
): Promise<{ text: string[]; related: NotesRelated[] }> {
  const text: string[] = [];
  const related: NotesRelated[] = [];
  let names: string[];
  try {
    const config = ctx.factory.current();
    names = !config
      ? []
      : relatedApps(config.apps, item.app).filter((name) => {
          const a = Object.hasOwn(config.apps, name) ? config.apps[name] : undefined;
          // An app at the same root of the same repository has the same notes: they are given once.
          return a !== undefined && !(sameRepo(a.repo, own.repo) && appRootOf(config, name) === own.root);
        });
  } catch (e) {
    linkedSkipped(ctx, item, null, e);
    return { text, related };
  }
  if (names.length === 0) return { text, related };
  const stop = Date.now() + Math.max(0, Math.min(LINKED_NOTES_DEADLINE_MS, (until - Date.now()) / 2));
  const reads = await Promise.all(
    names.map(async (name): Promise<LinkedRead> => {
      try {
        return await inTime(readLinked(ctx, item, own.repo, name, known), stop);
      } catch (e) {
        linkedSkipped(ctx, item, name, e);
        return { app: name, off: 'unreadable' };
      }
    }),
  );
  let room = used;
  for (const r of reads) {
    if (!('notes' in r)) {
      related.push(r);
      continue;
    }
    let picked: Picked;
    try {
      // Left out here is not counted: `leftOut` is the app's own notes.
      const plan = pickWhole(r.notes, room);
      picked = await inTime(
        redactedPick(plan, r.notes, redact, ctx.mask, () => {}, room),
        stop,
      );
    } catch (e) {
      linkedSkipped(ctx, item, r.app, e);
      related.push({ app: r.app, off: 'unreadable' });
      continue;
    }
    text.push(...picked.text);
    related.push({
      app: r.app,
      commit: r.commit,
      given: picked.whole,
      ...(picked.summarised > 0 ? { summarised: picked.summarised } : {}),
      characters: picked.used - room,
    });
    room = picked.used;
  }
  return { text, related };
}

/** `work`, or `NotesFailed('time')` once `stop` (a `Date.now()`) has passed. */
async function inTime<T>(work: Promise<T>, stop: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new NotesFailed('time')), Math.max(0, stop - Date.now()));
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** One linked app's notes that stay true, its `AGENTS.md` lines first, each path labelled with the app. */
async function readLinked(
  ctx: Ctx,
  item: Pick<WorkItem, 'key' | 'app' | 'trackerId'>,
  ownRepo: Repo,
  name: string,
  known: Known,
): Promise<LinkedRead> {
  const config = ctx.factory.current();
  const app = config && Object.hasOwn(config.apps, name) ? config.apps[name] : undefined;
  if (!config || !app) throw new NotesFailed('read');
  const repo: Repo = app.repo;
  if (!(await part('visibility', () => mayGiveLinked(ctx, item, ownRepo, repo, known)))) {
    ctx.log.info('intake.triage.notes-linked-withheld', { key: item.key, app: name });
    return { app: name, off: 'withheld' };
  }
  const { commit, gitDir } = await part('commit', async () => {
    const { sha } = await ctx.forge.defaultBranch(repo);
    return { commit: sha, gitDir: (await ctx.forge.mirrorCommit(repo, sha)).gitDir };
  });
  return await part('read', async () => {
    const root = appRootOf(config, name);
    const files = await cachedNotes(ctx, { repo, commit, gitDir, root });
    const agents = await cachedAgents(ctx, { repo, commit, gitDir, root });
    const deny = denyFor(config, repo);
    const scope = contextReviewScopeOf(config, repo);
    const notOurs = new Set(
      outsideAppPaths(
        config,
        repo,
        [name],
        files.map((f) => f.path),
      ),
    );
    const today = dayOf(ctx.clock.now());
    const notes: { path: string; text: string }[] = [];
    // Data context stays with the app that owns the data and its own runs (docs/context, "Data context").
    const data = `${root === '' ? '' : `${root}/`}context/data/`;
    for (const f of [...(agents === null ? [] : [agents]), ...files]) {
      if (f.recent || notOurs.has(f.path) || f.path.startsWith(data)) continue;
      if (refusalOf(f, { deny, scope, root, today, oldest: today }) !== null) continue;
      if ('leftOut' in f.content || f.content.text === '') continue;
      const content = f === agents ? agentsLinesOf(f.content) : f.content;
      if (content === null) continue;
      notes.push({ path: linkedPath(name, content.path), text: content.text });
    }
    return { app: name, commit, notes };
  });
}

/** The path in a linked app's frame line: the app's name before it, so two apps' notes never read as one. */
export const linkedPath = (app: string, path: string): string => `[linked app ${app}] ${path}`;

/** An `AGENTS.md` as its title and first sentence, or null when it has neither. */
function agentsLinesOf(c: { path: string; text: string }): { path: string; text: string } | null {
  const body = titleAndSentenceOf(c);
  if (body.length === 0) return null;
  const clean = cleanNote(c.path, body.join('\n'));
  return 'leftOut' in clean ? null : clean;
}

/** Why a linked app gave nothing, as a warning: which part, never the error's own text. */
function linkedSkipped(ctx: Ctx, item: Pick<WorkItem, 'key'>, app: string | null, e: unknown): void {
  ctx.log.warn('intake.triage.notes-linked-skipped', {
    key: item.key,
    ...(app === null ? {} : { app }),
    why: e instanceof NotesFailed ? e.why : 'read',
  });
}

const sameRepo = (a: Repo, b: Repo): boolean =>
  a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();

// ---- end linked apps ----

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
  /** The room used once these are in: `from` and their characters. */
  used: number;
}

/** `from`: the room already used by notes before these (a linked app's come after the app's own). */
export function pickWhole(notes: readonly { path: string; text: string }[], from = 0): Picked {
  const as: Picked['as'] = [];
  const text: string[] = [];
  let used = from;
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
  return { text, as, ...countsOf(as), used };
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
  from = 0,
): Promise<Picked> {
  if (redact === null) return plan;
  const as: Picked['as'] = [];
  const text: string[] = [];
  let used = from;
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
  return { text, as, ...countsOf(as), used };
}

/** One note as its frame line, `SUMMARY_LINE`, its title and its first sentence: from its masked, checked text. */
function summaryOf(c: { path: string; text: string }): string {
  const clean = cleanNote(c.path, summaryTextOf(c));
  return 'leftOut' in clean ? frameOf(false, { path: c.path, text: SUMMARY_LINE }) : frameOf(false, clean);
}

/** `SUMMARY_LINE`, the note's title and its first sentence, one to a line. */
function summaryTextOf(c: { path: string; text: string }): string {
  return [SUMMARY_LINE, ...titleAndSentenceOf(c)].join('\n');
}

/** The note's title and its first sentence, those it has. */
function titleAndSentenceOf(c: { path: string; text: string }): string[] {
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
  return [cap(title, SUMMARY_TITLE_MAX), cap(sentence, SUMMARY_SENTENCE_MAX)].filter((t) => t !== '');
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
async function mayGive(ctx: Ctx, item: Pick<WorkItem, 'key' | 'trackerId'>, app: Repo, known: Known): Promise<boolean> {
  if (!(await isPrivate(ctx, app, known))) return true;
  if (item.trackerId === undefined || item.trackerId === null) return true;
  // Not `trackerKeyOf`, which answers the item's own key when the store fails: here that is a guess.
  const key = (await ctx.store.itemRef(item.key))?.trackerKey ?? item.key;
  const prefix = key.slice(0, Math.max(0, key.lastIndexOf('-')));
  const base = ctx.config.deploy?.tracker?.repo;
  const own = appTrackerRefs(ctx.factory.current(), ctx.tracker.keyPrefix, base).find((r) => r.keyPrefix === prefix);
  const issues = own?.repo ?? (prefix === ctx.tracker.keyPrefix ? base : undefined);
  if (issues === undefined) throw new NotesFailed('visibility');
  return isPrivate(ctx, issues, known);
}

/**
 * The same for a linked app's notes. They may also reach the app's own repository (its plan, its pull
 * request), so a private linked app gives them only when that repository is private too.
 */
async function mayGiveLinked(
  ctx: Ctx,
  item: Pick<WorkItem, 'key' | 'trackerId'>,
  own: Repo,
  linked: Repo,
  known: Known,
): Promise<boolean> {
  if (!(await isPrivate(ctx, linked, known))) return true;
  if (!(await isPrivate(ctx, own, known))) return false;
  return mayGive(ctx, item, linked, known);
}

/** Each repository's visibility, as asked once for one planning step: never kept past it. */
type Known = Map<string, Promise<boolean>>;

/** Whether `r` is private, as the forge says it plainly; anything else throws. */
function isPrivate(ctx: Ctx, r: Repo, known: Known): Promise<boolean> {
  const key = `${r.owner}/${r.name}`.toLowerCase();
  let answer = known.get(key);
  if (answer === undefined) {
    answer = ctx.forge.installation(r).then(({ private: p }: { private?: unknown }) => {
      if (typeof p !== 'boolean') throw new NotesFailed('visibility');
      return p;
    });
    known.set(key, answer);
  }
  return answer;
}

// ---- the cache: one commit's notes never change; what may be handed over does ----

const caches = new WeakMap<object, Map<string, NoteFile[] | NoteFile | null>>();

type At = { repo: Repo; commit: string; gitDir: string; root: string };

async function cached<T extends NoteFile[] | NoteFile | null>(
  ctx: Ctx,
  what: 'notes' | 'agents',
  i: At,
  read: () => Promise<T>,
): Promise<T> {
  let cache = caches.get(ctx.store);
  if (cache === undefined) {
    cache = new Map();
    caches.set(ctx.store, cache);
  }
  const key = `${i.repo.owner}/${i.repo.name}`.toLowerCase().concat('\n', i.commit, '\n', i.root, '\n', what);
  // A failed read throws and is not kept, so the next planning step asks again.
  const value = cache.has(key) ? (cache.get(key) as T) : await read();
  cache.delete(key);
  cache.set(key, value);
  for (const old of cache.keys()) {
    if (cache.size <= NOTES_CACHE_MAX) break;
    cache.delete(old);
  }
  return value;
}

/** One commit's notes, kept in the 16-commit cache (the context browser reads them too). */
export const cachedNotes = (ctx: Ctx, i: At): Promise<NoteFile[]> =>
  cached(ctx, 'notes', i, () =>
    readNotes({ ...i, mask: ctx.mask, isRecent: (path) => isRecentNotePath(path, [i.root]) }),
  );

/** A linked app's `AGENTS.md`, kept as its notes are. */
export const cachedAgents = (ctx: Ctx, i: At): Promise<NoteFile | null> =>
  cached(ctx, 'agents', i, () => readAgentsFile({ ...i, mask: ctx.mask }));
