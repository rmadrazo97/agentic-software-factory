// One app's notes at one commit, from the service's own mirror: the Markdown files under
// `<app root>/context/`. Plumbing only (`ls-tree`, then one `cat-file --batch` for every file), so
// nothing in a repo can run. What is kept depends on the commit alone: each file's masked text, or
// why it has none. The deny list, the dates and the room are the caller's (`index.ts`): they can
// change while the commit does not.
import {
  CONTEXT_EXT,
  CONTEXT_FILE,
  findHiddenText,
  isUnsafeForTerminal,
  type Mask,
  type NoteLeftOutReason,
  WORK_ITEM_KEY_SOURCE,
} from '@asf/api';
import { git } from '@asf/seams';
import { neutraliseInNote } from './frame.js';

/** Characters of the notes that stay true, all of them together with their frame lines. */
export const NOTES_MAX = 8_000;
/** Recent notes handed over at most, and their characters with their frame lines. */
export const RECENT_MAX_FILES = 5;
export const RECENT_MAX = 1_500;
/** A character is at most this many bytes of UTF-8, so a larger file is never read. */
const BYTES_PER_CHARACTER = 3;
/**
 * Files read at most, per kind and in order *(ours)*: far more than there is room for. It also keeps the
 * list of objects given to git within one pipe buffer: a git that has already ended then fails the read
 * by its exit code, where a larger write would raise an error on the pipe that nothing catches.
 */
export const READ_MAX = 60;
/** Files listed at most, in order *(ours)*: a folder of thousands does not fill the cache. */
export const LIST_MAX = 1_000;

export interface NoteFile {
  /** Repo-relative. */
  path: string;
  recent: boolean;
  /** Its size in git (-1: unknown, as a link's or a folder's). For the context browser. */
  bytes: number;
  /** Masked text, ready to frame; or why the file is not handed over. */
  content: { path: string; text: string } | { leftOut: NoteLeftOutReason };
}

interface Entry {
  path: string;
  mode: string;
  type: string;
  id: string;
  size: number;
}

const DECISION = new RegExp(`^decisions/(${WORK_ITEM_KEY_SOURCE})-([1-9][0-9]*)\\.md$`);
const FIRST = ['security.md', 'product.md', 'terms.md'];

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const numberOf = (key: string): number => Number(key.slice(key.lastIndexOf('-') + 1));

/**
 * The order notes are handed over in, `rel` being the path under `context/`: security, product, terms;
 * the decisions kept from answers, newest first (the highest key number); people's own decisions,
 * the highest leading number first; then every other file by path.
 */
function orderOf(rel: string): (string | number)[] {
  const first = FIRST.indexOf(rel);
  if (first >= 0) return [0, first];
  if (!rel.startsWith('decisions/')) return [3, rel];
  const [, key, n] = DECISION.exec(rel) ?? [];
  if (key !== undefined) return [1, -numberOf(key), key, Number(n)];
  const lead = /^decisions\/(\d{1,9})/u.exec(rel)?.[1];
  return [2, lead === undefined ? 1 : -Number(lead), rel];
}

/** Recent notes, newest first: the date, then the key number. A name with neither sorts last. */
function recentOrderOf(rel: string): (string | number)[] {
  const m = /^recent\/(\d{4})-(\d{2})-(\d{2})-(.+)\.md$/u.exec(rel);
  if (!m) return [1, rel];
  return [0, -Number(`${m[1]}${m[2]}${m[3]}`), -(numberOf(m[4] as string) || 0), rel];
}

function compare(a: (string | number)[], b: (string | number)[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const [x, y] = [a[i], b[i]];
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : byText(String(x), String(y));
    if (c !== 0) return c;
  }
  return 0;
}

/** `git ls-tree` of one folder at `commit`: sizes included; a name that is not UTF-8 holds U+FFFD. */
async function listFolder(gitDir: string, commit: string, dir: string): Promise<Entry[]> {
  const r = await git(['ls-tree', '-r', '-l', '-z', '--full-tree', commit, '--', dir], { gitDir });
  const out: Entry[] = [];
  for (const rec of r.stdout.split('\0')) {
    const tab = rec.indexOf('\t');
    const [mode, type, id, size] = rec.slice(0, Math.max(0, tab)).trim().split(/\s+/);
    if (!mode || !type || !id) continue;
    out.push({
      mode,
      type,
      id,
      size: size === undefined || size === '-' ? -1 : Number(size),
      path: rec.slice(tab + 1),
    });
  }
  return out;
}

/** The blobs of `ids` in order, from one git process. Throws unless every one is there, whole. */
async function readBlobs(gitDir: string, ids: readonly string[]): Promise<Buffer[]> {
  if (ids.length === 0) return [];
  const r = await git(['cat-file', '--batch'], { gitDir, input: `${ids.join('\n')}\n` });
  const all = r.stdoutBuffer;
  let at = 0;
  return ids.map((id) => {
    const nl = all.indexOf(0x0a, at);
    const [got, type, size] = all.subarray(at, Math.max(at, nl)).toString('latin1').split(' ');
    const start = nl + 1;
    const end = start + Number(size);
    if (nl < 0 || got !== id || type !== 'blob' || !(end < all.length)) throw new Error('notes: a blob is missing');
    at = end + 1;
    return all.subarray(start, end);
  });
}

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

/** Hidden characters or comments, or a control character other than a tab or a line end: as a request's text. */
function hasHiddenText(s: string): boolean {
  if (findHiddenText(s).length > 0) return true; // a CR that ends no line too
  return [...s].some((ch) => !'\n\t\r'.includes(ch) && isUnsafeForTerminal(ch.codePointAt(0) as number));
}

/** One file's text as it may be handed over. Hidden text is looked for before masking folds it away. */
function contentOf(path: string, bytes: Buffer, mask: Mask): NoteFile['content'] {
  let raw: string;
  try {
    raw = STRICT_UTF8.decode(bytes);
  } catch {
    return { leftOut: 'not-text' };
  }
  if (hasHiddenText(raw)) return { leftOut: 'hidden-text' };
  return cleanNote(mask(path), mask(raw));
}

/** A masked note with its own frame lines taken apart, and checked again: masking folds characters. */
export function cleanNote(path: string, text: string): NoteFile['content'] {
  const clean = { path: neutraliseInNote(path.replace(/\s+/gu, ' ')), text: neutraliseInNote(text).trimEnd() };
  return hasHiddenText(clean.path) || hasHiddenText(clean.text) ? { leftOut: 'hidden-text' } : clean;
}

/**
 * The notes under `<root>/context/` at `commit`, in the order they are handed over: those that stay
 * true, then the recent ones. `AGENTS.md`, files that are not Markdown and empty ones are no notes.
 * Throws when git fails: the caller then gives none.
 */
export async function readNotes(i: {
  gitDir: string;
  commit: string;
  root: string;
  mask: Mask;
  isRecent: (path: string) => boolean;
}): Promise<NoteFile[]> {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(i.commit)) throw new Error('notes: not a commit');
  const dir = `${i.root === '' ? '' : `${i.root}/`}context/`;
  const entries = (await listFolder(i.gitDir, i.commit, dir)).filter(
    (e) =>
      e.path.startsWith(dir) && e.path.endsWith(CONTEXT_EXT) && !e.path.endsWith(`/${CONTEXT_FILE}`) && e.size !== 0,
  );
  const files: NoteFile[] = [];
  const reads: { at: number; id: string }[] = [];
  for (const recent of [false, true]) {
    const order = recent ? recentOrderOf : orderOf;
    const sorted = entries
      .filter((e) => i.isRecent(e.path) === recent)
      .map((e) => ({ e, by: order(e.path.slice(dir.length)) }))
      .sort((a, b) => compare(a.by, b.by) || byText(a.e.path, b.e.path))
      .slice(0, LIST_MAX);
    const max = (recent ? RECENT_MAX : NOTES_MAX) * BYTES_PER_CHARACTER;
    let read = 0;
    for (const { e } of sorted) {
      let leftOut: NoteLeftOutReason = 'no-room';
      // Regular files only: a link is never followed.
      if (e.type !== 'blob' || (e.mode !== '100644' && e.mode !== '100755')) leftOut = 'link';
      else if (e.path.includes('�')) leftOut = 'other';
      else if (e.size < 0 || e.size > max) leftOut = 'too-large';
      else if (read < READ_MAX) {
        read += 1;
        reads.push({ at: files.length, id: e.id });
      }
      files.push({ path: e.path, recent, bytes: e.size, content: { leftOut } });
    }
  }
  const blobs = await readBlobs(
    i.gitDir,
    reads.map((r) => r.id),
  );
  reads.forEach((r, n) => {
    const f = files[r.at] as NoteFile;
    f.content = contentOf(f.path, blobs[n] as Buffer, i.mask);
  });
  return files;
}

/** Bytes of an app's `AGENTS.md` read at most, for its first lines *(ours)*: as one note's room. */
const AGENTS_MAX_BYTES = NOTES_MAX * BYTES_PER_CHARACTER;

/**
 * The app's own `<root>/AGENTS.md` at `commit`, masked, or null when there is none. A linked app's
 * planning step gets only its title and first sentence (`index.ts`). Throws when git fails.
 */
export async function readAgentsFile(i: {
  gitDir: string;
  commit: string;
  root: string;
  mask: Mask;
}): Promise<NoteFile | null> {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(i.commit)) throw new Error('notes: not a commit');
  const path = `${i.root === '' ? '' : `${i.root}/`}${CONTEXT_FILE}`;
  const e = (await listFolder(i.gitDir, i.commit, path)).find((x) => x.path === path);
  if (e === undefined || e.size === 0) return null;
  if (e.type !== 'blob' || (e.mode !== '100644' && e.mode !== '100755')) {
    return { path, recent: false, bytes: e.size, content: { leftOut: 'link' } };
  }
  if (e.size < 0 || e.size > AGENTS_MAX_BYTES) {
    return { path, recent: false, bytes: e.size, content: { leftOut: 'too-large' } };
  }
  const [bytes] = await readBlobs(i.gitDir, [e.id]);
  return { path, recent: false, bytes: e.size, content: contentOf(path, bytes as Buffer, i.mask) };
}

/**
 * One note under `<root>/context/` at `commit`, read alone with `readNotes`' checks: for the context
 * browser, a file `readNotes` listed but left out for room (`no-room`). Null when it is not there.
 * Throws when git fails.
 */
export async function readNoteFile(i: {
  gitDir: string;
  commit: string;
  path: string;
  recent: boolean;
  mask: Mask;
}): Promise<NoteFile | null> {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(i.commit)) throw new Error('notes: not a commit');
  const e = (await listFolder(i.gitDir, i.commit, i.path)).find((x) => x.path === i.path);
  if (e === undefined || e.size === 0 || !e.path.endsWith(CONTEXT_EXT)) return null;
  const at = { path: e.path, recent: i.recent, bytes: e.size };
  if (e.type !== 'blob' || (e.mode !== '100644' && e.mode !== '100755')) return { ...at, content: { leftOut: 'link' } };
  if (e.path.includes('\uFFFD')) return { ...at, content: { leftOut: 'other' } };
  const max = (i.recent ? RECENT_MAX : NOTES_MAX) * BYTES_PER_CHARACTER;
  if (e.size < 0 || e.size > max) return { ...at, content: { leftOut: 'too-large' } };
  const [bytes] = await readBlobs(i.gitDir, [e.id]);
  return { ...at, content: contentOf(e.path, bytes as Buffer, i.mask) };
}
