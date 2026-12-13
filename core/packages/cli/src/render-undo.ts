// V1 plan, item 7: what `undo` answered, as plain text. Titles and paths come from the app's repo, so each
// is cleaned and kept on one line. What goes away is never cut silently: each list says how many more.
import type { UndoInput, UndoOutput } from '@asf/api';
import { line, utcMinute } from './render.js';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

const CHANGE_WORDS = { added: 'added back', changed: 'changed back', removed: 'removed' } as const;

/**
 * Why a file stays, for the codes the service gives: the publisher's path classes (`FORBIDDEN_PATHS`,
 * its deny list, what it never exports) and its checks.
 */
const WHY_WORDS = new Map([
  ['denied', 'your policy keeps the factory out of it'],
  ['harness-config', 'agent settings'],
  ['factory-config', 'factory settings'],
  ['forge-config', 'GitHub settings'],
  ['codeowners', 'says who must review what'],
  ['submodules', 'another repo linked into this one'],
  ['submodule', 'another repo linked into this one'],
  ['nested-git', 'a file of git itself'],
  ['other-app', 'belongs to another app'],
  ['unexportable', 'the factory cannot publish this kind of file'],
  ['bad-tar', 'the factory cannot publish this kind of file'],
  ['forbidden-path', 'would touch a protected file'],
  ['hidden-text', 'has hidden text in it'],
  ['too-large', 'too large to publish'],
]);

/** The codes of files that the factory may change, but cannot publish as they were. */
const CANNOT_PUBLISH = new Set(['unexportable', 'bad-tar', 'hidden-text', 'too-large']);

type Kept = Extract<UndoOutput, { state: 'nothing' }>['notUndone'];
/** Whether every file that stays does so because the factory may not change it; not known of a cut list. */
const mayNotChange = (list: Kept) =>
  list.total === list.rows.length && !list.rows.some((n) => CANNOT_PUBLISH.has(n.why));

/** The command that shows an undo and asks for its typed key; asked again, it answers the request that waits. */
export const undoCommandOf = (i: UndoInput): string =>
  'key' in i ? `factory undo ${i.key}` : `factory undo --app ${line(i.app)} --to ${i.to}`;

/** A heading with its rows under it; nothing for an empty list. */
function block<T>(title: string, list: { total: number; rows: readonly T[] }, row: (r: T) => string): string[] {
  if (list.total === 0) return [];
  const more = list.total - list.rows.length;
  return ['', title, ...list.rows.map((r) => `  ${row(r)}`), ...(more > 0 ? [`  and ${more} more`] : [])];
}

const notUndone = (list: Kept) =>
  block(
    `Not undone, stays as it is now: ${count(list.total, 'file')}${mayNotChange(list) ? ' the factory may not change' : ''}`,
    list,
    (n) => `${line(n.path)} (${WHY_WORDS.get(n.why) ?? `protected: ${line(n.why)}`})`,
  );

export function renderUndo(r: UndoOutput): string {
  if (r.state === 'nothing') {
    const which = mayNotChange(r.notUndone) ? 'files the factory may not change' : 'the files below';
    const except = r.notUndone.total > 0 ? `, except ${which}` : '';
    return [
      `Nothing to undo: the app is that way already${except}. No request was made.`,
      ...notUndone(r.notUndone),
    ].join('\n');
  }
  if (r.state === 'depends') {
    return [
      `Not possible: later work builds on this change, in ${count(r.paths.total, 'file')}. No request was made.`,
      ...block('Changed again since', r.paths, line),
      '',
      'You can go back to the version before it. That also takes out everything merged after it:',
      `  ${undoCommandOf({ app: r.app, to: r.goBackTo })}`,
    ].join('\n');
  }
  return [
    `${r.key}: this undo is worked out and waits for your accept. Nothing has changed yet.`,
    ...block(
      `What goes away: ${count(r.commits.total, 'change')}`,
      r.commits,
      (c) => `${utcMinute(c.at)}  ${c.commit.slice(0, 12)}  ${line(c.title)}`,
    ),
    ...block(`In ${count(r.files.total, 'file')}`, r.files, (f) => `${CHANGE_WORDS[f.change]}: ${line(f.path)}`),
    ...notUndone(r.notUndone),
    ...block(
      `Careful, ${count(r.database.total, 'file')} may change the database. An undo takes back code, never data`,
      r.database,
      line,
    ),
  ].join('\n');
}
