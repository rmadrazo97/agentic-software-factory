// AU-17: `context/lessons.md`, written by the curator's run from fixed-field lesson data only. Every
// line is a fixed template filled with enum values, an area token (`LESSON_AREA_RE`), numbers and
// dates: no text from a review, comment, finding or file can reach it. Top-down (plan AU-14): the
// five most frequent lessons first, then the rest, at most `LESSONS_MAX_LINES` lines in all. The
// content is deterministic (no generation date), so the same lessons give the same file and the same
// proposal ID, and a proposal a person declined is known again.
import { createHash } from 'node:crypto';
import { LESSON_AREA_RE, LESSONS_MAX_LINES, LESSONS_TOP, type LessonAggregate, type LessonCategory } from '@asf/api';

const HEADER = [
  '# Lessons',
  '',
  'What reviews of this app taught the factory, most frequent first. Written by the factory from',
  'fixed-field counts only (category, area, severity, dates); never review or comment text.',
  '',
];

const CATEGORY_WORDS: Readonly<Record<LessonCategory, string>> = {
  correctness: 'correctness',
  tests: 'tests',
  security: 'security',
  performance: 'performance',
  style: 'style',
  docs: 'documentation',
  dependencies: 'dependencies',
  'check-weakening': 'weakened checks',
  scope: 'scope',
  other: 'other issues',
  'change-request': 'change requests',
  'declined-pr': 'declined pull requests',
  'follow-up': 'follow-ups',
};

function areaWords(area: string): string {
  if (area === 'root') return 'top-level files';
  if (area === 'any') return 'any area';
  return `the ${LESSON_AREA_RE.test(area) ? area : 'other'} area`;
}

const day = (d: Date): string => d.toISOString().slice(0, 10);
const times = (n: number): string => (n === 1 ? 'once' : `${n} times`);

/** One lesson as one line (no list marker). */
export function lessonLine(a: LessonAggregate): string {
  const last = day(a.last);
  const route = a.route ?? 'any';
  switch (a.source) {
    case 'review-finding':
      return `Check ${CATEGORY_WORDS[a.category]} in ${areaWords(a.area)}: the review agent flagged it ${times(a.count)} (${a.severity ?? 'unrated'}), last on ${last}.`;
    case 'change-request':
      return `Changes in ${areaWords(a.area)} drew a change request from the owner ${times(a.count)} on ${route}-route work, last on ${last}.`;
    case 'declined':
      return `A factory pull request in ${areaWords(a.area)} was closed unmerged ${times(a.count)} on ${route}-route work, last on ${last}.`;
    case 'follow-up':
      return `The owner asked for a follow-up after a pull request ${times(a.count)} on ${route}-route work, last on ${last}.`;
  }
}

function keyOf(a: LessonAggregate): string {
  return [a.source, a.category, a.area, a.severity ?? '', a.route ?? ''].join('|');
}

/** Most frequent first; then the most recent; then a fixed order (deterministic). */
export function rankLessons(list: readonly LessonAggregate[]): LessonAggregate[] {
  return [...list].sort(
    (a, b) =>
      b.count - a.count ||
      b.last.getTime() - a.last.getTime() ||
      (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0),
  );
}

/** The file, or null when there is no lesson. At most `LESSONS_MAX_LINES` lines, ending in a newline. */
export function renderLessonsFile(list: readonly LessonAggregate[]): string | null {
  const ranked = rankLessons(list);
  if (ranked.length === 0) return null;
  const top = ranked.slice(0, LESSONS_TOP);
  const rest = ranked.slice(LESSONS_TOP);
  const lines = [...HEADER, '## Most frequent', '', ...top.map((a, i) => `${i + 1}. ${lessonLine(a)}`)];
  const room = LESSONS_MAX_LINES - lines.length - 3;
  if (rest.length > 0 && room > 0) {
    lines.push('', '## Also seen', '', ...rest.slice(0, room).map((a) => `- ${lessonLine(a)}`));
  }
  return `${lines.slice(0, LESSONS_MAX_LINES).join('\n')}\n`;
}

/** Where the file goes: `context/lessons.md` at the app's root (the repo root without MAP). */
export function lessonsPath(appRoot: string): string {
  return appRoot === '' ? 'context/lessons.md' : `${appRoot}/context/lessons.md`;
}

/** The proposal's ID, keyed by content: the repo, the path and the file's text. */
export function lessonsProposalId(repo: string, path: string, content: string): string {
  const h = createHash('sha256')
    .update(JSON.stringify(['au17-lessons', repo.toLowerCase(), path, content]))
    .digest('hex');
  return `les-${h.slice(0, 16)}`;
}
