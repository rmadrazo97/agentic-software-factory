// Commit message and pull-request text (§7 steps 6–7, invariant 15). Every string that came
// from a person or a model is masked; the commit subject is one line; trailers carry only the
// key and the run ID (no agent text). In the PR body, brief and agent text sit inside code
// fences, so they cannot render as links, images or @-mentions.
import {
  type BriefBody,
  type Mask,
  notesPutBackLine,
  type RunStepKind,
  STEP_LIMITS,
  type StepReport,
  TEXT_TTL_DAYS,
  TRAILER_REFS,
  TRAILER_RUN,
} from '@asf/api';

export const SUBJECT_MAX = 72;
/** The most note files the pull request names; the rest are counted. */
const NOTE_CHANGES_SHOWN = 20;
/** WP5: the most held notes a split run's pull request shows in full, and the characters shown of each. */
const HELD_NOTES_SHOWN = 6;
const HELD_NOTE_CHARS = 4000;
export const PR_TITLE_MAX = 120;

/** One line: control characters and line breaks become spaces, runs of spaces collapse. */
export function oneLine(text: string, max: number): string {
  let flat = '';
  for (const ch of text) {
    const c = ch.codePointAt(0) as number;
    flat += c < 0x20 || c === 0x7f || c === 0x2028 || c === 0x2029 ? ' ' : ch;
  }
  flat = flat.replace(/\s+/gu, ' ').trim();
  const chars = [...flat];
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join('')}…`;
}

/**
 * v0.8 (plan-v0.8 3.2, inv-73): breaks GitHub issue references in brief and agent text, so no
 * commit or pull request text can link or close a tracker item (`Fixes #12`, `owner/tracker#12`,
 * `Closes https://github.com/o/r/issues/12`). The only reference the factory writes is the
 * `Refs: <key>` trailer, and a `<prefix>-<n>` key is no GitHub reference.
 */
export function noIssueRefs(text: string): string {
  return text.replace(/#(?=[0-9])/gu, '#-').replace(/\/issues\/(?=[0-9])/giu, '/issues/-');
}

export function commitMessage(i: {
  key: string;
  runId: string;
  kind: RunStepKind;
  title: string | null;
  changed: number;
  mask: Mask;
  /**
   * The merge commits this change takes back (an undo's `take-back`). Each gets git's own
   * `This reverts commit <sha>.` line, which is what the digest's number 3 counts
   * (`digest-reverts.ts`), so a factory take-back shows in the change fail rate like a git revert.
   */
  reverts?: readonly string[];
}): string {
  const title = i.title ? oneLine(noIssueRefs(i.mask(i.title)), SUBJECT_MAX - i.key.length - 2) : `${i.kind} step`;
  const reverts = revertLines(i.reverts);
  return [
    `${i.key}: ${title}`,
    '',
    `Factory ${i.kind} step; ${i.changed} path(s) changed.`,
    '',
    ...(reverts.length > 0 ? [...reverts, ''] : []),
    `${TRAILER_REFS}: ${i.key}`,
    `${TRAILER_RUN}: ${i.runId}`,
    '',
  ].join('\n');
}

/** git's own `This reverts commit <sha>.` line for each full SHA in `reverts`; anything else is dropped. */
function revertLines(reverts: readonly string[] | undefined): string[] {
  return (reverts ?? [])
    .filter((sha) => /^([0-9a-f]{40}|[0-9a-f]{64})$/u.test(sha))
    .map((sha) => `This reverts commit ${sha}.`);
}

/**
 * The squash body of a take-back's merge: its revert lines and trailers, passed to the forge's
 * merge explicitly so they reach the default branch whatever the repo's "default squash commit
 * message" setting (PR #231 relied on GitHub's default, which carries the head commit's message).
 * Null when there is no revert line: the forge's default body is used, as for any other merge.
 */
export function takeBackMergeMessage(i: { key: string; runId: string; reverts: readonly string[] }): string | null {
  const reverts = revertLines(i.reverts);
  if (reverts.length === 0) return null;
  return [...reverts, '', `${TRAILER_REFS}: ${i.key}`, `${TRAILER_RUN}: ${i.runId}`, ''].join('\n');
}

export function prTitle(i: { key: string; title: string | null; mask: Mask }): string {
  const title = i.title ? oneLine(noIssueRefs(i.mask(i.title)), PR_TITLE_MAX - i.key.length - 2) : 'factory change';
  return `${i.key}: ${title}`;
}

/** A fenced block whose fence is longer than any backtick run inside `text`. */
export function fenced(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/gu)].map((m) => m[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}text\n${text}\n${fence}`;
}

export function prBody(i: {
  key: string;
  runId: string;
  kind: RunStepKind;
  brief: BriefBody | null;
  report: StepReport | null;
  changed: number;
  /** How many of the service's own notes this step changed, and were put back. */
  notesPutBack?: number;
  /** The notes the change holds because the owner asked to remember an answer. */
  remembers?: readonly { path: string; says: string }[];
  /** The lines the change's recent note holds of what a step learned about the app, and its path. */
  learned?: { path: string; lines: readonly string[] };
  /** Files of the app's notes (`context/`) the change adds, edits or deletes, beside the service's own. */
  noteChanges?: readonly string[];
  /** How many of the step's learned lines were left out for holding a web address. */
  learnedLeftOut?: number;
  /**
   * WP5 (3.1): a split run's notes, as they stand on their own branch: they are kept in a second pull
   * request after this one merges, and each is shown in full. Absent: the notes are in this change.
   */
  held?: { branch: string; notes: readonly { path: string; text: string }[] };
  mask: Mask;
}): string {
  const m = (t: string) => noIssueRefs(i.mask(t));
  const parts: string[] = [`Factory run for **${i.key}** (run \`${i.runId}\`).`, ''];
  if (i.brief) {
    parts.push('### Brief', '', fenced(m(i.brief.intent)), '', '### Acceptance', '');
    parts.push(fenced(i.brief.acceptance.map((a, n) => `${n + 1}. ${oneLine(m(a), 300)}`).join('\n')), '');
  }
  const learned = i.learned && i.learned.lines.length > 0 ? i.learned : null;
  if ((i.remembers && i.remembers.length > 0) || learned) parts.push('### It will remember', '');
  if (i.remembers && i.remembers.length > 0) {
    const lines = i.remembers.map((r) => `${r.path}: ${oneLine(m(r.says), STEP_LIMITS.question + STEP_LIMITS.answer)}`);
    parts.push(
      i.held
        ? 'You asked to keep this in a second pull request after this one merges:'
        : 'You asked to keep this when the change is merged:',
      '',
    );
    parts.push(fenced(lines.join('\n')), '');
  }
  if (learned) {
    parts.push(
      `What the agent learned about the app, kept as a hint for ${TEXT_TTL_DAYS} days in \`${learned.path}\`:`,
      '',
    );
    parts.push(fenced(learned.lines.map((l) => `- ${oneLine(m(l), STEP_LIMITS.learned)}`).join('\n')), '');
  }
  if (i.held && i.held.notes.length > 0 && ((i.remembers && i.remembers.length > 0) || learned)) {
    const shown = i.held.notes.slice(0, HELD_NOTES_SHOWN);
    const more = i.held.notes.length - shown.length;
    parts.push(
      `These notes wait on \`${oneLine(m(i.held.branch), 200)}\` and open as their own pull request after this one merges. Their full text:`,
      '',
    );
    for (const n of shown) {
      const text = m(n.text);
      const cut = text.length > HELD_NOTE_CHARS ? `${text.slice(0, HELD_NOTE_CHARS)}\n[cut]` : text;
      parts.push(`\`${oneLine(m(n.path), 200)}\`:`, '', fenced(cut), '');
    }
    if (more > 0) parts.push(`and ${more} more note${more === 1 ? '' : 's'} on that branch.`, '');
  }
  if (i.learnedLeftOut && i.learnedLeftOut > 0) {
    const n = i.learnedLeftOut;
    parts.push(
      `${n} learned line${n === 1 ? ' was' : 's were'} left out: ${n === 1 ? 'it' : 'each'} held a web address.`,
      '',
    );
  }
  if (i.noteChanges && i.noteChanges.length > 0) {
    const shown = i.noteChanges.slice(0, NOTE_CHANGES_SHOWN).map((p) => oneLine(m(p), 200));
    const more = i.noteChanges.length - shown.length;
    parts.push("### Changes the app's notes", '', 'Read these before you merge: later plans take them as facts.', '');
    parts.push(fenced([...shown, ...(more > 0 ? [`and ${more} more`] : [])].join('\n')), '');
  }
  parts.push(`Last step: \`${i.kind}\`, ${i.changed} path(s) changed.`, '');
  if (i.notesPutBack) parts.push(notesPutBackLine(i.notesPutBack), '');
  if (i.report) {
    parts.push("### Agent's claim (not verified)", '', fenced(m(i.report.summary)));
    if (i.report.testsRun.length > 0) {
      const tests = i.report.testsRun.map((t) => `${t.passed ? 'passed' : 'failed'}: ${oneLine(m(t.command), 200)}`);
      parts.push('', fenced(tests.join('\n')));
    } else {
      parts.push('', 'The agent reported running no tests for this change.');
    }
    parts.push('');
  }
  parts.push('Review this change before approving. The factory merges only on the owner’s approval of the head.');
  return parts.join('\n');
}
