// The notes the service writes into a run's change (beside the agent's work, never in the sandbox):
// - `context/decisions/<key>-<n>.md`: an answer the owner asked to remember, the question and one line;
// - `context/recent/<accept date>-<key>.md`: what the build or fix reported it `learned` about the app,
//   and what the owner was asked, answered and accepted as assumed. The learned lines describe the app's
//   code, so a public app gets them too; the questions, answers and assumptions only a private app.
// Both are under the app's root. A decision's bytes come from the accepted brief and its stored answers
// alone (no run, commit or clock), so a step that is redone writes the same ones. The recent note is
// written by the first publish of the run that has something for it. Its learned lines are the first
// step's that has some: a later step adds its own once to the run's note while that note has none (one
// request, at most three lines), and never changes one that has them. The names are the service's
// (`isReservedNotePath`): what an agent did to one goes back to the parent's bytes. A note that cannot be
// written is left out: it never stops the change it goes with.
import {
  type BriefBody,
  decisionNotePath,
  findHiddenText,
  type Mask,
  parseRecentNotePath,
  recentNotePath,
  STEP_LIMITS,
  type StoredAnswers,
  TEXT_TTL_DAYS,
} from '@asf/api';
import { git } from '@asf/seams';
import { maskCapped, NO_ANSWER, suggestedAnswer } from '../intake/parked.js';
import { scanContent } from '../onboard/secrets.js';
import { foldPath, isDenied } from './fold.js';
import { type BlobReader, lsTree, MODE_EXEC, MODE_FILE, MODE_LINK, type TreeEntry } from './git-objects.js';
import { blobAt } from './merge.js';
import { keptCollision, keptIndex, type ParentView } from './parent.js';
import type { WorktreeEntry } from './tar-reader.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Numbers tried for one answer before it is given up (other text stands at each name). */
const MAX_NUMBERS = 100;
/**
 * Characters of a recent note at most. The reader hands over whole files of up to `RECENT_MAX`
 * characters with their frame lines, so a longer note would be kept and never read.
 */
export const RECENT_NOTE_MAX = 1_200;
const MORE = '- More is in the pull request.';
/** The longest a learned line may be once escaped: one that grows past it (much markup) is left out. */
export const LEARNED_LINE_MAX = 300;
/**
 * The forms of a web address a learned line may not hold: a scheme or one written to dodge a filter
 * (`x:/`, `hxxp`, `//host`, `mailto:`), an IPv4 address, a punycode name, a dot written as `[.]`,
 * `(.)` or ` . `, a Markdown link, or a dotted name followed by a path (`bit.ly/x`). A bare dotted
 * name (`ASP.NET`, `java.io.File`, `socket.io`) is code, and stays.
 */
const WEB_ADDRESS: readonly RegExp[] = [
  /[a-z][a-z0-9+.-]*:\//iu,
  /hxxps?/iu,
  /(?:^|[^\w:/])\/\/[a-z0-9]/iu,
  /\bmailto:/iu,
  /\b\d{1,3}(?:\.\d{1,3}){3}\b/u,
  /xn--/iu,
  /\[\.\]|\(\.\)|\S \. \S/u,
  /\]\(/u,
  /\b[\w-]+(?:\.[\w-]+)+\/\S/u,
];

/** Whether a learned line holds a web address (`WEB_ADDRESS`): such a line is left out. */
export function holdsWebAddress(text: string): boolean {
  return WEB_ADDRESS.some((re) => re.test(text));
}

/** How many of a step's learned lines (the first `learnedMax`) are left out for a web address. */
export function learnedLeftOut(learned: readonly string[]): number {
  return learned.slice(0, STEP_LIMITS.learnedMax).filter(holdsWebAddress).length;
}
/** The prefix of a learned line in a recent note: the only lines a public app's note keeps. */
export const LEARNED_PREFIX = '- Learned: ';

// ---- the text ----

/**
 * `text` as one line of a note, with nothing in it that Markdown, HTML or an agent's `@file` reads as markup; null when it
 * says nothing, or still holds hidden text or a likely secret. It always stands behind a fixed prefix.
 */
function noteLine(text: string, mask: Mask): string | null {
  const flat = mask(text)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ')
    .trim();
  if (flat === '') return null;
  // Read before the escapes below, which would break up a key's own letters.
  if (scanContent('note.md', Buffer.from(flat, 'utf8')).length > 0) return null;
  const line = flat
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/[\\`*_[\]~|@]/gu, '\\$&');
  return findHiddenText(line).length > 0 ? null : line;
}

/** A stored question, and the answer its plan suggested (read from the question itself). */
function questionOf(question: string, mask: Mask): { text: string; suggested: string | null } {
  const s = suggestedAnswer(question);
  return s === null
    ? { text: question, suggested: null }
    : { text: question.slice(0, question.lastIndexOf('[')).trim(), suggested: mask(s) };
}

/** One answer the owner asked to remember. */
export interface Decision {
  n: number;
  /** What is kept, in one line, for the pull request: masked, and not escaped for Markdown. */
  says: string;
  /** The note; null when it cannot be written. */
  content: string | null;
}

/** The answers to remember, as notes: the question as the title, then the sentence or the answer. */
export function decisionsOf(answers: StoredAnswers, mask: Mask): Decision[] {
  return answers.flatMap((a) => {
    if (a.remember === undefined) return [];
    const { text } = questionOf(a.question, mask);
    const kept = a.remember === true ? a.answer : a.remember;
    const [title, line] = [noteLine(text, mask), noteLine(kept, mask)];
    return {
      n: a.n,
      says: a.remember === true ? `${text} ${kept}` : kept,
      content: title === null || line === null ? null : `# ${title}\n\nDecided: ${line}\n`,
    };
  });
}

/**
 * The recent note: what the step `learned` (first, so it always fits), then the plan's questions with
 * their answers and its assumptions, one line each. Null when nothing was learned, asked or assumed.
 * A learned line with a web address, or longer than `LEARNED_LINE_MAX` once escaped, is left out. The
 * lines go in order until one does not fit (`RECENT_NOTE_MAX`): it and the rest are left out whole, and
 * the note says more is in the pull request. `answers`: null when none were stored for the run.
 */
export function recentNote(
  key: string,
  brief: Pick<BriefBody, 'title' | 'questions' | 'assumptions'>,
  answers: StoredAnswers | null,
  mask: Mask,
  learned: readonly string[] = [],
): string | null {
  const asked = (answers ?? []).map((a) => ({ question: a.question, answer: a.answer as string | null }));
  // On route Spec the stored answers are to the spec's own questions: the plan's stand without one.
  const known = new Set(asked.map((a) => a.question));
  const open = brief.questions.map((q) => maskCapped(mask, q, STEP_LIMITS.question)).filter((q) => !known.has(q));
  const items: string[] = [];
  for (const l of learned.slice(0, STEP_LIMITS.learnedMax)) {
    const line = holdsWebAddress(l) ? null : noteLine(l.slice(0, STEP_LIMITS.learned), mask);
    if (line !== null && line.length <= LEARNED_LINE_MAX && !holdsWebAddress(line))
      items.push(`${LEARNED_PREFIX}${line}`);
  }
  for (const { question, answer } of [...open.map((q) => ({ question: q, answer: null })), ...asked]) {
    const { text, suggested } = questionOf(question, mask);
    const q = noteLine(text, mask);
    const a = answer === null || answer === NO_ANSWER ? 'none given' : noteLine(answer, mask);
    if (q === null || a === null) continue;
    const how = answer !== null && answer === suggested ? ' (as the plan suggested)' : '';
    items.push(`- Asked: ${q}\n  Answer${how}: ${a}`);
  }
  for (const s of brief.assumptions ?? []) {
    const line = noteLine(s, mask);
    if (line !== null) items.push(`- Assumed: ${line}`);
  }
  if (items.length === 0) return null;
  const note = (list: readonly string[]) =>
    `# ${key}: ${noteLine(brief.title, mask) ?? 'no title'}\n\n${list.join('\n')}\n`;
  if (note(items).length <= RECENT_NOTE_MAX) return note(items);
  const fit: string[] = [];
  for (const i of items) {
    if (note([...fit, i, MORE]).length > RECENT_NOTE_MAX) break;
    fit.push(i);
  }
  return note([...fit, MORE]);
}

/**
 * What of a recent note a public app may hold: its title and its learned lines, which describe the app's
 * code. The questions, answers and assumptions are the owner's and stay private. Null when no learned
 * line is left. Read from the text alone, so it is the same whichever publish asks.
 */
export function publicNote(note: string): string | null {
  const lines = note.split('\n');
  const learned = lines.filter((l) => l.startsWith(LEARNED_PREFIX));
  if (learned.length === 0 || !lines[0]?.startsWith('# ')) return null;
  return `${lines[0]}\n\n${learned.join('\n')}\n`;
}

/** A note's learned lines as plain text (the Markdown escapes taken off), for the pull request. */
export function learnedLines(note: string): string[] {
  return note
    .split('\n')
    .filter((l) => l.startsWith(LEARNED_PREFIX))
    .map((l) =>
      l
        .slice(LEARNED_PREFIX.length)
        .replace(/\\([\\`*_[\]~|@])/gu, '$1')
        .replace(/&lt;/gu, '<')
        .replace(/&gt;/gu, '>')
        .replace(/&amp;/gu, '&'),
    );
}

// ---- the names an agent may not touch ----

/**
 * `entries` with every path of `mine` as the parent has it: an agent's change, new file or deletion
 * there is taken back. `conflicted`: of a merge, the paths git could not merge, taken from `base` (the
 * protected branch) and not from the parent, whose text holds the markers; `changed` leaves those out, as
 * the merge touched them and not the agent. `blocked`: a file or link that stands where the folder of such
 * a path has to be; those cannot both go out.
 */
export async function putBackNotes(i: {
  entries: readonly WorktreeEntry[];
  parent: ParentView;
  reader: BlobReader;
  gitDir: string;
  mine: (path: string) => boolean;
  merge?: { base: string; conflicted: readonly string[] } | null;
}): Promise<{ entries: WorktreeEntry[]; changed: string[]; blocked: string[] }> {
  const now = new Map<string, WorktreeEntry>();
  for (const e of i.entries) if (e.kind !== 'directory') now.set(e.path, e);
  const conflicted = new Set((i.merge?.conflicted ?? []).filter(i.mine));
  const paths = new Set([...now.keys(), ...i.parent.exportable.keys()].filter(i.mine).concat([...conflicted]));
  const put = new Map<string, WorktreeEntry | null>();
  for (const path of paths) {
    const is = now.get(path);
    if (conflicted.has(path)) {
      const id = await blobAt(i.gitDir, i.merge?.base as string, path);
      put.set(path, id === null ? null : { kind: 'file', path, executable: false, content: await i.reader.read(id) });
      continue;
    }
    const was = i.parent.exportable.get(path);
    if (!was) {
      put.set(path, null);
    } else if (was.mode === MODE_LINK) {
      const target = was.linkTarget as string;
      if (is?.kind !== 'symlink' || is.target !== target) put.set(path, { kind: 'symlink', path, target });
    } else {
      const executable = was.mode === MODE_EXEC;
      const content = await i.reader.read(was.id);
      if (is?.kind !== 'file' || is.executable !== executable || !is.content.equals(content))
        put.set(path, { kind: 'file', path, executable, content });
    }
  }
  if (put.size === 0) return { entries: [...i.entries], changed: [], blocked: [] };
  const entries = i.entries.filter((e) => !put.has(e.path));
  const blocked = new Set<string>();
  for (const [path, e] of put) {
    if (e === null) continue;
    entries.push(e);
    for (const above of foldersOf(path)) if (now.has(above) && !put.has(above)) blocked.add(above);
  }
  return { entries, changed: [...put.keys()].filter((p) => !conflicted.has(p)).sort(), blocked: [...blocked].sort() };
}

function foldersOf(path: string): string[] {
  const segs = path.split('/');
  return segs.slice(1).map((_, n) => segs.slice(0, n + 1).join('/'));
}

// ---- where the notes go ----

/** What the notes are placed against. `start`: the run's first commit. `bases`: `mergedInto`. */
export interface NotePlace {
  gitDir: string;
  reader: BlobReader;
  parentCommit: string;
  start: string;
  bases: readonly string[];
  key: string;
  appRoot: string;
}

/** The commits merged into the branch since the run's start: the protected branch's, by a conflict fix or a person. */
export async function mergedInto(gitDir: string, start: string, parentCommit: string): Promise<string[]> {
  const range = `${start}..${parentCommit}`;
  const r = await git(['rev-list', '--first-parent', '--merges', '--parents', range], { gitDir });
  return r.stdout
    .split('\n')
    .filter((l) => l !== '')
    .flatMap((l) => l.split(' ').slice(2));
}

export interface PlacedDecision extends Decision {
  /** Its path; null when it cannot be written. */
  path: string | null;
}

/**
 * Each decision's path: the question's number, or the next one where the name is free. A name counts as
 * taken by what others put there, in any case (at the run's first commit, and in what was merged into its
 * branch), so every publish of the run finds the same path.
 */
export async function placeDecisions(decisions: readonly Decision[], p: NotePlace): Promise<PlacedDecision[]> {
  const others = decisions.length === 0 ? [] : await othersAt(p);
  const taken = new Set<string>();
  const out: PlacedDecision[] = [];
  for (const d of decisions) {
    let path: string | null = null;
    for (let n = d.n; d.content !== null && path === null && n < d.n + MAX_NUMBERS; n += 1) {
      const name = decisionNotePath(p.key, n, p.appRoot);
      if (!taken.has(name) && (await freeFor(name, d.content, others, p))) path = name;
    }
    if (path !== null) taken.add(path);
    out.push({ ...d, path });
  }
  return out;
}

/** What stands in the decisions folder at those commits. */
async function othersAt(p: NotePlace): Promise<TreeEntry[]> {
  const dir = decisionNotePath(p.key, 1, p.appRoot).replace(/[^/]+$/u, '');
  return (await Promise.all([p.start, ...p.bases].map((commit) => lsTree(p.gitDir, commit, dir)))).flat();
}

async function freeFor(path: string, content: string, others: readonly TreeEntry[], p: NotePlace): Promise<boolean> {
  const folded = foldPath(path);
  for (const e of others) {
    if (e.path === null || foldPath(e.path) !== folded) continue;
    if (e.path !== path || e.mode !== MODE_FILE) return false;
    if ((await p.reader.read(e.id)).toString('utf8') !== content) return false;
  }
  return true;
}

/** Whether a commit of the branch since the run's start touched `path`: the run's own publish, or a person. */
async function touched(path: string, p: NotePlace): Promise<boolean> {
  if (p.parentCommit === p.start) return false;
  const range = `${p.start}..${p.parentCommit}`;
  const r = await git(['--literal-pathspecs', 'log', '-1', '--full-history', '--format=%H', range, '--', path], {
    gitDir: p.gitDir,
  });
  return r.stdout.trim() !== '';
}

/** The days a recent note is kept, from the date in its name. */
const daysOld = (date: string, now: Date): number =>
  (Date.parse(now.toISOString().slice(0, 10)) - Date.parse(date)) / DAY_MS;

/**
 * `entries` with the notes that are not on the branch yet, or null when there is none to add. One the
 * run wrote before stays as it is now, whoever changed or deleted it since, but for two things: while the
 * run's recent note is still the service's own bytes without a learned line (`base`), a step that learned
 * something rewrites it once with its lines; and a public app's note is cut to its public form. The publish that writes the
 * run's recent note also takes away the recent notes past their days. `isPrivate` is asked only when a
 * recent note to write, or the run's own on the branch, holds more than its public form (`publicNote`).
 * Anything but a yes, a failed read included, counts as public: only the public form is written, and the
 * run cuts its own note on the branch down to that form (or takes it out, when nothing is left), for good.
 * That read is one request to the forge for each such publish.
 */
export async function withNotes(i: {
  place: NotePlace;
  entries: readonly WorktreeEntry[];
  parent: ParentView;
  deny: readonly string[];
  decisions: readonly PlacedDecision[];
  /**
   * `date`: the day of the accept, `YYYY-MM-DD`. `content`: the note with this step's learned lines;
   * `base`: the same note without them (null: none), as an earlier step without learned lines wrote it.
   */
  recent: { date: string; content: string; base?: string | null } | null;
  isPrivate: () => Promise<boolean>;
  /** Paths the checks refused: not written. */
  without: ReadonlySet<string>;
  now: Date;
}): Promise<{ entries: WorktreeEntry[]; added: ReadonlySet<string> } | null> {
  const { place, parent } = i;
  const kept = keptIndex(parent.kept);
  const add = new Map<string, string>();
  const remove = new Set<string>();
  const wanted = async (path: string): Promise<boolean> => {
    if (
      i.without.has(path) ||
      isDenied(path, i.deny) ||
      keptCollision(kept, path, false) ||
      (await touched(path, place))
    )
      return false;
    // A file or link where a folder has to be, or a folder where the note would be.
    const above = new Set(foldersOf(path));
    return !i.entries.some((e) =>
      e.path === path ? e.kind !== 'file' : above.has(e.path) ? e.kind !== 'directory' : e.path.startsWith(`${path}/`),
    );
  };
  for (const d of i.decisions) {
    if (d.path !== null && d.content !== null && (await wanted(d.path))) add.set(d.path, d.content);
  }
  if (i.recent !== null) {
    const path = recentNotePath(i.recent.date, place.key, place.appRoot);
    const onBranch = parent.exportable.get(path);
    if (onBranch) {
      if ((await blobAt(place.gitDir, place.start, path)) === null) {
        const text = onBranch.mode === MODE_FILE ? (await place.reader.read(onBranch.id)).toString('utf8') : null;
        // The run's own note, unchanged and without learned lines, takes this step's once.
        const own =
          text !== null && text === i.recent.base && !text.split('\n').some((l) => l.startsWith(LEARNED_PREFIX));
        const learnedNow = i.recent.content.split('\n').some((l) => l.startsWith(LEARNED_PREFIX));
        const writable = !i.without.has(path) && !isDenied(path, i.deny);
        const next = own && learnedNow && writable ? i.recent.content : text;
        const open = next === null ? null : publicNote(next);
        if (next === null) {
          if (!(await i.isPrivate())) remove.add(path);
        } else {
          const keep = next === open || (await i.isPrivate()) ? next : open;
          if (keep === null) remove.add(path);
          else if (keep !== text) add.set(path, keep);
        }
      }
    } else if (await wanted(path)) {
      const open = publicNote(i.recent.content);
      const text = open === i.recent.content || (await i.isPrivate()) ? i.recent.content : open;
      if (text !== null) {
        add.set(path, text);
        for (const [old, e] of parent.exportable) {
          const note = e.mode === MODE_FILE ? parseRecentNotePath(old, place.appRoot) : null;
          if (note && daysOld(note.date, i.now) > TEXT_TTL_DAYS) remove.add(old);
        }
      }
    }
  }
  if (add.size === 0 && remove.size === 0) return null;
  const entries = [
    ...i.entries.filter((e) => !add.has(e.path) && !remove.has(e.path)),
    ...[...add].map(([path, text]) => ({
      kind: 'file' as const,
      path,
      executable: false,
      content: Buffer.from(text, 'utf8'),
    })),
  ];
  return { entries, added: new Set(add.keys()) };
}
